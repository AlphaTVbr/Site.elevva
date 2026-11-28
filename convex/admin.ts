/**
 * Painel ADM: produtos, fotos, categorias, configurações, centros de envio, feriados, erros de frete, histórico,
 * imagens do site e assinaturas de push. Os registros automáticos (gatilhos da v1: audit_product_change,
 * audit_wholesale_change, audit_cost_change, audit_settings_change, settings_log_horario, business_closures_log,
 * shipping_centers_check) são feitos aqui, junto com cada alteração.
 */
import { ConvexError, v } from 'convex/values'
import { mutation, query, type MutationCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { agora, exigirAdmin, exigirEquipe, registrar } from './lib/acesso'
import { config, moverEstoque } from './lib/base'
import { saida } from './lib/doc'
import { exigirImagem } from './lib/imagens'
import { digitos } from './lib/regras'

type Perfil = Doc<'profiles'>
/** Serviços de push dos navegadores (Chrome/Edge/Android, Firefox, Safari/iOS, Windows). */
const HOSTS_PUSH = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.services\.mozilla\.com$/]
export function enderecoPushValido(endpoint: string) {
  if (endpoint.length > 1000) return false
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.username && !u.password && HOSTS_PUSH.some((re) => re.test(u.hostname))
  } catch { return false }
}
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const escolher = <T extends Record<string, unknown>>(obj: T, campos: readonly string[]) =>
  Object.fromEntries(Object.entries(obj).filter(([k, val]) => campos.includes(k) && val !== undefined)) as Partial<T>

// ───────────── produtos ─────────────

const CAMPOS_PRODUTO = ['category_id', 'nome', 'slug', 'descricao', 'preco_venda', 'estoque', 'ativo', 'destaque', 'ordem', 'cor',
  'peso_g', 'altura_cm', 'largura_cm', 'comprimento_cm', 'estoque_minimo', 'qtd_atacado', 'preco_atacado', 'apresentacao',
  'oferta_progressiva'] as const

/**
 * Oferta progressiva do produto: exatamente 3 opções (quantidade e preço TOTAL do pacote). null/vazio desliga.
 * Regras: quantidades inteiras e diferentes; cada opção sai por unidade mais barata que a anterior.
 */
function ofertaValida(valor: unknown): { qtd: number; preco_total: number }[] | null {
  if (valor === null || valor === undefined) return null
  if (!Array.isArray(valor) || valor.length !== 3) throw new ConvexError('A oferta precisa ter exatamente 3 opções')
  const ops = valor.map((o: any) => ({ qtd: Number(o?.qtd), preco_total: Math.round(Number(o?.preco_total) * 100) / 100 }))
  for (const o of ops) {
    if (!Number.isInteger(o.qtd) || o.qtd < 1 || o.qtd > 99) throw new ConvexError('Quantidade da oferta inválida (número inteiro de 1 a 99)')
    if (!Number.isFinite(o.preco_total) || o.preco_total <= 0 || o.preco_total > 1_000_000) throw new ConvexError('Preço total da oferta inválido (entre R$ 0,01 e R$ 1.000.000)')
  }
  ops.sort((a, b) => a.qtd - b.qtd)
  for (let i = 1; i < ops.length; i++) {
    if (ops[i].qtd === ops[i - 1].qtd) throw new ConvexError('As quantidades da oferta não podem repetir')
    if (ops[i].preco_total / ops[i].qtd >= ops[i - 1].preco_total / ops[i - 1].qtd) {
      throw new ConvexError(`Na oferta, ${ops[i].qtd} unidades precisam sair por menos que ${ops[i - 1].qtd} (preço por unidade cada vez menor)`)
    }
  }
  return ops
}

const slugDe = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'produto'

/** Número digitado no painel: aceita vírgula decimal ("12,50"); vazio → null; inválido/negativo → erro claro (nunca NaN). */
function numero(valor: unknown, campo: string): number | null {
  if (valor === null || valor === undefined || valor === '') return null
  const n = typeof valor === 'number' ? valor : Number(String(valor).trim().replace(/\./g, (m, i, s) => (s.includes(',') ? '' : m)).replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) throw new ConvexError(`Valor inválido em "${campo}"`)
  return n
}

/** Latitude/longitude digitadas: vazio → null; texto ou fora do intervalo → erro (NaN quebraria o cálculo de frete em silêncio). */
function coordenada(valor: unknown, campo: string, limite: number): number | null {
  if (valor === null || valor === undefined || valor === '') return null
  const n = typeof valor === 'number' ? valor : Number(String(valor).trim().replace(',', '.'))
  if (!Number.isFinite(n) || Math.abs(n) > limite) throw new ConvexError(`Valor inválido em "${campo}"`)
  return n
}
/** Texto digitado: aparado, no máximo `max` caracteres; `obrigatorio` recusa vazio com a mensagem dada. Outros tipos (número, objeto) são recusados. */
function textoValido(valor: unknown, campo: string, max: number, obrigatorio?: string): string {
  if (valor !== undefined && valor !== null && typeof valor !== 'string') throw new ConvexError(`Valor inválido em "${campo}"`)
  const t = (valor ?? '').toString().trim()
  if (obrigatorio && !t) throw new ConvexError(obrigatorio)
  if (t.length > max) throw new ConvexError(`"${campo}" passa de ${max} caracteres`)
  return t
}
function booleano(valor: unknown, campo: string): boolean {
  if (typeof valor !== 'boolean') throw new ConvexError(`Valor inválido em "${campo}"`)
  return valor
}

async function slugLivre(ctx: MutationCtx, tabela: 'products' | 'categories', slug: string, proprio?: string) {
  const outro = await ctx.db.query(tabela).withIndex('por_slug', (q) => q.eq('slug', slug)).first()
  if (outro && outro._id !== proprio) throw new ConvexError('Já existe um item com esse nome')
}

export const salvarProduto = mutation({
  args: { produto: v.any() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const p = a.produto ?? {}
    const dados: Record<string, any> = escolher(p, CAMPOS_PRODUTO)
    if ('category_id' in dados) {
      // id de categoria que não existe é erro (antes virava "sem categoria" em silêncio)
      const cid = dados.category_id ? ctx.db.normalizeId('categories', dados.category_id) : null
      if (dados.category_id && (!cid || !(await ctx.db.get(cid)))) throw new ConvexError('Categoria não encontrada')
      dados.category_id = cid
    }
    if ('nome' in dados) dados.nome = textoValido(dados.nome, 'nome', 200, 'Informe o nome do produto')   // também ao editar: não deixa esvaziar
    for (const k of ['descricao', 'apresentacao', 'cor']) if (k in dados && dados[k] != null) dados[k] = textoValido(dados[k], k, k === 'descricao' ? 5000 : 200)
    for (const k of ['ativo', 'destaque']) if (k in dados) dados[k] = booleano(dados[k], k)
    if ('oferta_progressiva' in dados) dados.oferta_progressiva = ofertaValida(dados.oferta_progressiva)
    for (const k of ['preco_venda', 'estoque', 'ordem', 'estoque_minimo']) if (k in dados) dados[k] = numero(dados[k], k) ?? 0
    for (const k of ['peso_g', 'altura_cm', 'largura_cm', 'comprimento_cm', 'qtd_atacado', 'preco_atacado']) {
      if (k in dados) dados[k] = numero(dados[k], k)
    }
    if (dados.slug !== undefined) dados.slug = slugDe(String(dados.slug || dados.nome || ''))

    let id: Id<'products'>
    const pid = p.id ? ctx.db.normalizeId('products', p.id) : null
    if (pid) {
      const antes = await ctx.db.get(pid)
      if (!antes) throw new ConvexError('Produto não encontrado')
      if (dados.slug) await slugLivre(ctx, 'products', dados.slug, pid)
      const { estoque, ...resto } = dados
      await ctx.db.patch(pid, { ...resto, updated_at: agora() })
      if (resto.preco_venda !== undefined && resto.preco_venda !== antes.preco_venda) {
        await registrar(ctx, eu, 'alterar_preco', 'produto', pid, { nome: antes.nome, preco_venda: antes.preco_venda }, { nome: resto.nome ?? antes.nome, preco_venda: resto.preco_venda })
      }
      if ((resto.qtd_atacado !== undefined && resto.qtd_atacado !== antes.qtd_atacado) || (resto.preco_atacado !== undefined && resto.preco_atacado !== antes.preco_atacado)) {
        await registrar(ctx, eu, 'alterar_preco', 'produto', pid,
          { nome: antes.nome, preco_venda: antes.preco_venda, qtd_atacado: antes.qtd_atacado ?? null, preco_atacado: antes.preco_atacado ?? null },
          { nome: resto.nome ?? antes.nome, preco_venda: resto.preco_venda ?? antes.preco_venda, qtd_atacado: resto.qtd_atacado ?? antes.qtd_atacado ?? null, preco_atacado: resto.preco_atacado ?? antes.preco_atacado ?? null })
      }
      if (resto.oferta_progressiva !== undefined && JSON.stringify(resto.oferta_progressiva ?? null) !== JSON.stringify(antes.oferta_progressiva ?? null)) {
        await registrar(ctx, eu, 'alterar_preco', 'produto', pid,
          { nome: antes.nome, oferta_progressiva: antes.oferta_progressiva ?? null },
          { nome: resto.nome ?? antes.nome, oferta_progressiva: resto.oferta_progressiva ?? null })
      }
      if (estoque !== undefined && estoque !== antes.estoque) {
        const atual = (await ctx.db.get(pid))!
        const custo = (await ctx.db.query('product_costs').withIndex('por_produto', (q) => q.eq('product_id', pid)).first())?.custo ?? null
        await moverEstoque(ctx, atual, estoque - antes.estoque, { motivo: estoque > antes.estoque ? 'entrada' : 'ajuste', custo_unitario: custo, user_id: eu._id })
        await registrar(ctx, eu, 'alterar_estoque', 'produto', pid, { nome: antes.nome, estoque: antes.estoque }, { nome: atual.nome, estoque })
      }
      id = pid
    } else {
      const nome = String(dados.nome ?? '').trim()
      if (!nome) throw new ConvexError('Informe o nome do produto')
      const slug = dados.slug || slugDe(nome)
      await slugLivre(ctx, 'products', slug)
      const ultimo = await ctx.db.query('products').withIndex('por_ordem').order('desc').first()
      id = await ctx.db.insert('products', {
        category_id: null, descricao: '', preco_venda: 0, estoque: 0, ativo: true, destaque: false, ordem: (ultimo?.ordem ?? 0) + 1, cor: '#7c3aed',
        peso_g: null, altura_cm: null, largura_cm: null, comprimento_cm: null, estoque_minimo: 0, qtd_atacado: null, preco_atacado: null, apresentacao: null, oferta_progressiva: null,
        ...dados, nome, slug, created_at: agora(), updated_at: agora(),
      } as any)
    }
    if (p.custo !== undefined && p.custo !== null && p.custo !== '') {
      const custo = numero(p.custo, 'custo')!
      const c = await ctx.db.query('product_costs').withIndex('por_produto', (q) => q.eq('product_id', id)).first()
      if (c) {
        if (c.custo !== custo) {
          await ctx.db.patch(c._id, { custo, updated_at: agora() })
          await registrar(ctx, eu, 'alterar_custo', 'produto', id, { custo: c.custo }, { custo })
        }
      } else await ctx.db.insert('product_costs', { product_id: id, custo, updated_at: agora() })
    }
    return id as string
  },
})

/** Exclui; se o produto já tem vendas ou movimentos, só desativa (preserva o histórico). */
export const excluirProduto = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const pid = ctx.db.normalizeId('products', a.id)
    const p = pid && (await ctx.db.get(pid))
    if (!p) return
    const usado = (await ctx.db.query('order_items').withIndex('por_produto', (q) => q.eq('product_id', p._id)).first())
      || (await ctx.db.query('stock_movements').withIndex('por_produto', (q) => q.eq('product_id', p._id)).first())
    if (usado) {
      await ctx.db.patch(p._id, { ativo: false, updated_at: agora() })
      return
    }
    for (const f of await ctx.db.query('product_images').withIndex('por_produto', (q) => q.eq('product_id', p._id)).collect()) {
      if (f.storage_id) await ctx.storage.delete(f.storage_id)
      await ctx.db.delete(f._id)
    }
    for (const c of await ctx.db.query('product_costs').withIndex('por_produto', (q) => q.eq('product_id', p._id)).collect()) await ctx.db.delete(c._id)
    await ctx.db.delete(p._id)
    await registrar(ctx, eu, 'excluir_produto', 'produto', p._id, { nome: p.nome }, null)
  },
})

export const ordenarProdutos = mutation({
  args: { itens: v.array(v.object({ id: v.string(), ordem: v.number() })) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    for (const i of a.itens) {
      const pid = ctx.db.normalizeId('products', i.id)
      if (pid) await ctx.db.patch(pid, { ordem: i.ordem, updated_at: agora() })
    }
  },
})

export const urlEnvio = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    return await ctx.storage.generateUploadUrl()
  },
})

export const adicionarFotoProduto = mutation({
  args: { produtoId: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const pid = ctx.db.normalizeId('products', a.produtoId)
    if (!pid || !(await ctx.db.get(pid))) throw new ConvexError('Produto não encontrado')
    await exigirImagem(ctx, a.storageId)
    const url = await ctx.storage.getUrl(a.storageId)
    if (!url) throw new ConvexError('Imagem inválida')
    const fotos = await ctx.db.query('product_images').withIndex('por_produto', (q) => q.eq('product_id', pid)).collect()
    await ctx.db.insert('product_images', { product_id: pid, url, storage_id: a.storageId, storage_path: null, ordem: fotos.length })
  },
})

export const excluirFotoProduto = mutation({
  args: { fotoId: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const fid = ctx.db.normalizeId('product_images', a.fotoId)
    const f = fid && (await ctx.db.get(fid))
    if (!f) return
    if (f.storage_id) await ctx.storage.delete(f.storage_id)
    await ctx.db.delete(f._id)
  },
})

/** Imagem do site (banner etc.): devolve a URL pública. */
export const urlImagemSite = mutation({
  args: { storageId: v.id('_storage') },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    await exigirImagem(ctx, a.storageId)
    const url = await ctx.storage.getUrl(a.storageId)
    if (!url) throw new ConvexError('Imagem inválida')
    return url
  },
})

// ───────────── categorias ─────────────

export const salvarCategoria = mutation({
  args: { categoria: v.any() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const c = a.categoria ?? {}
    const dados: Record<string, any> = escolher(c, ['nome', 'slug', 'icone', 'ordem', 'ativo'])
    if ('nome' in dados) dados.nome = textoValido(dados.nome, 'nome', 100, 'Informe o nome da categoria')
    if ('icone' in dados && dados.icone != null) dados.icone = textoValido(dados.icone, 'icone', 40)
    if ('ordem' in dados) dados.ordem = numero(dados.ordem, 'ordem') ?? 0
    if ('ativo' in dados) dados.ativo = booleano(dados.ativo, 'ativo')
    if (dados.slug !== undefined || dados.nome !== undefined) dados.slug = slugDe(String(dados.slug || dados.nome || ''))
    const cid = c.id ? ctx.db.normalizeId('categories', c.id) : null
    if (!cid && !String(dados.nome ?? '').trim()) throw new ConvexError('Informe o nome da categoria')
    if (dados.slug) await slugLivre(ctx, 'categories', dados.slug, cid ?? undefined)
    if (cid) await ctx.db.patch(cid, dados)
    else await ctx.db.insert('categories', { nome: '', icone: 'tag', ordem: 0, ativo: true, ...dados, slug: dados.slug ?? slugDe(dados.nome ?? ''), created_at: agora() } as any)
  },
})

export const excluirCategoria = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const cid = ctx.db.normalizeId('categories', a.id)
    if (!cid) return
    const emUso = !!(await ctx.db.query('products').withIndex('por_categoria', (q) => q.eq('category_id', cid)).first())
    if (emUso) throw new ConvexError('Não é possível excluir: este item está em uso')
    await ctx.db.delete(cid)
  },
})

// ───────────── configurações ─────────────

const CAMPOS_CONFIG = ['nome_loja', 'whatsapp_loja', 'origem_cep', 'origem_cidade', 'origem_uf', 'origem_lat', 'origem_lng', 'raio_motoboy_km',
  'reserva_horas', 'max_parcelas', 'conteudo', 'resumo_diario_hora', 'fator_rota', 'cotacao_cache_min', 'frete_provedor', 'frete_simular_falha',
  'frete_preco_teste', 'horario_comercial', 'centro_padrao_id', 'push_fora_horario', 'mensagem_contato', 'lembrete_assumir_min',
  'pacote_peso_g', 'pacote_altura_cm', 'pacote_largura_cm', 'pacote_comprimento_cm'] as const

export const salvarConfiguracoes = mutation({
  args: { config: v.any() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const antes = await config(ctx)
    const dados: Record<string, any> = escolher(a.config ?? {}, CAMPOS_CONFIG)
    if ('centro_padrao_id' in dados) dados.centro_padrao_id = dados.centro_padrao_id ? ctx.db.normalizeId('shipping_centers', dados.centro_padrao_id) : null
    for (const k of ['raio_motoboy_km', 'reserva_horas', 'max_parcelas', 'resumo_diario_hora', 'fator_rota', 'cotacao_cache_min', 'lembrete_assumir_min',
      'pacote_peso_g', 'pacote_altura_cm', 'pacote_largura_cm', 'pacote_comprimento_cm']) {
      if (!(k in dados)) continue
      const n = numero(dados[k], k)
      if (n === null) delete dados[k]   // campo apagado: mantém o valor atual (esses campos são obrigatórios)
      else dados[k] = n
    }
    for (const k of ['origem_lat', 'origem_lng']) if (k in dados) dados[k] = dados[k] === '' || dados[k] == null ? null : Number(String(dados[k]).replace(',', '.'))
    for (const k of ['origem_lat', 'origem_lng']) if (k in dados && dados[k] !== null && !Number.isFinite(dados[k])) throw new ConvexError(`Valor inválido em "${k}"`)
    if (antes._id) await ctx.db.patch(antes._id, { ...dados, updated_at: agora() })
    else {
      const { _id, _creationTime, ...base } = antes
      void _id; void _creationTime
      await ctx.db.insert('settings', { ...base, ...dados, updated_at: agora() })
    }
    const depois = await config(ctx)
    if (!igual(antes.conteudo, depois.conteudo)) await registrar(ctx, eu, 'alterar_conteudo', 'site', 'conteudo', null, null)
    const chave = (s: Doc<'settings'>) => ({ whatsapp_loja: s.whatsapp_loja, origem_cep: s.origem_cep, raio: s.raio_motoboy_km, reserva_horas: s.reserva_horas, max_parcelas: s.max_parcelas })
    if (!igual(chave(antes), chave(depois))) await registrar(ctx, eu, 'alterar_configuracoes', 'site', 'settings', chave(antes), chave(depois))
    if (!igual(antes.horario_comercial, depois.horario_comercial)) {
      await registrar(ctx, eu, 'alterar_horario_comercial', 'configuracoes', 'horario', antes.horario_comercial ?? null, depois.horario_comercial ?? null)
    }
  },
})

// ───────────── feriados / fechamentos ─────────────

export const fechamentos = query({
  args: {},
  handler: async (ctx) => (await ctx.db.query('business_closures').withIndex('por_dia').collect()).map((f) => ({ dia: f.dia, descricao: f.descricao })),
})
export const salvarFechamento = mutation({
  args: { dia: v.string(), descricao: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.dia)) throw new ConvexError('Data inválida')
    const f = await ctx.db.query('business_closures').withIndex('por_dia', (q) => q.eq('dia', a.dia)).first()
    if (f) await ctx.db.patch(f._id, { descricao: a.descricao })
    else await ctx.db.insert('business_closures', { dia: a.dia, descricao: a.descricao, created_at: agora() })
    await registrar(ctx, eu, 'alterar_horario_comercial', 'feriado', a.dia, null, { dia: a.dia, descricao: a.descricao })
  },
})
export const excluirFechamento = mutation({
  args: { dia: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const f = await ctx.db.query('business_closures').withIndex('por_dia', (q) => q.eq('dia', a.dia)).first()
    if (!f) return
    await ctx.db.delete(f._id)
    await registrar(ctx, eu, 'alterar_horario_comercial', 'feriado', a.dia, { dia: f.dia, descricao: f.descricao }, null)
  },
})

// ───────────── centros de envio ─────────────

export const centros = query({
  args: {},
  handler: async (ctx) => {
    await exigirEquipe(ctx)
    return (await ctx.db.query('shipping_centers').collect())
      .sort((x, y) => x.ordem - y.ordem || x.nome.localeCompare(y.nome)).map(saida)
  },
})

async function exigirAdmPerfil(ctx: MutationCtx, id: Id<'profiles'> | null, papel: string) {
  if (!id) return null
  const p = await ctx.db.get(id)
  if (!p || p.role !== 'admin') throw new ConvexError(`A ${papel} do centro precisa ser uma ADM`)
  return p
}

export const salvarCentro = mutation({
  args: { centro: v.any() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const c = a.centro ?? {}
    const dados: Record<string, any> = escolher(c, ['nome', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'lat', 'lng',
      'ativo', 'ordem', 'responsavel_id', 'substituta_id', 'raio_motoboy_km', 'jadlog_painel'])
    if ('cep' in dados) dados.cep = digitos(dados.cep)
    if ('nome' in dados) dados.nome = textoValido(dados.nome, 'nome', 120, 'Informe o nome do centro')
    for (const k of ['logradouro', 'numero', 'complemento', 'bairro', 'cidade']) if (k in dados && dados[k] != null) dados[k] = textoValido(dados[k], k, 200)
    if ('uf' in dados && dados.uf != null) dados.uf = textoValido(dados.uf, 'uf', 2).toUpperCase()
    // lat/lng com letras ou fora do intervalo viravam NaN e quebravam o cálculo de distância do frete sem aviso
    if ('lat' in dados) dados.lat = coordenada(dados.lat, 'lat', 90)
    if ('lng' in dados) dados.lng = coordenada(dados.lng, 'lng', 180)
    for (const k of ['ordem', 'raio_motoboy_km']) {
      if (!(k in dados)) continue
      const n = numero(dados[k], k)
      if (n === null) delete dados[k]; else dados[k] = n
    }
    for (const k of ['ativo', 'jadlog_painel']) if (k in dados) dados[k] = booleano(dados[k], k)
    for (const k of ['responsavel_id', 'substituta_id']) {
      if (!(k in dados)) continue
      // id inválido virava "sem responsável" em silêncio; agora é erro
      const id = dados[k] ? ctx.db.normalizeId('profiles', dados[k]) : null
      if (dados[k] && !id) throw new ConvexError(k === 'responsavel_id' ? 'Responsável inválido' : 'Substituta inválida')
      dados[k] = id
    }
    const cid = c.id ? ctx.db.normalizeId('shipping_centers', c.id) : null
    const antes = cid ? await ctx.db.get(cid) : null
    const resp = 'responsavel_id' in dados ? dados.responsavel_id : antes?.responsavel_id ?? null
    const subs = 'substituta_id' in dados ? dados.substituta_id : antes?.substituta_id ?? null
    const pr = await exigirAdmPerfil(ctx, resp, 'responsável')
    const ps = await exigirAdmPerfil(ctx, subs, 'substituta')
    if (subs && subs === resp) throw new ConvexError('A substituta precisa ser outra pessoa')
    let id: Id<'shipping_centers'>
    if (antes) {
      await ctx.db.patch(antes._id, { ...dados, updated_at: agora() })
      id = antes._id
      if (resp !== (antes.responsavel_id ?? null) || subs !== (antes.substituta_id ?? null)) {
        const nome = async (x: Id<'profiles'> | null | undefined) => (x ? (await ctx.db.get(x))?.nome ?? null : null)
        await registrar(ctx, eu, 'alterar_responsavel_centro', 'centro', (dados.nome ?? antes.nome),
          { responsavel: await nome(antes.responsavel_id), substituta: await nome(antes.substituta_id) }, { responsavel: pr?.nome ?? null, substituta: ps?.nome ?? null })
      }
    } else {
      if (!String(dados.nome ?? '').trim()) throw new ConvexError('Informe o nome do centro')
      id = await ctx.db.insert('shipping_centers', {
        nome: '', cep: '', logradouro: null, numero: null, complemento: null, bairro: null, cidade: null, uf: null, lat: null, lng: null,
        geocodificado_em: null, geocode_fonte: null, ativo: true, ordem: 0, responsavel_id: null, substituta_id: null, raio_motoboy_km: 40,
        jadlog_painel: false, ...dados, created_at: agora(), updated_at: agora(),
      } as any)
    }
    return id as string
  },
})

/** Exclui; se já tem pedidos, só desativa. */
export const excluirCentro = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const cid = ctx.db.normalizeId('shipping_centers', a.id)
    if (!cid) return
    const usado = (await ctx.db.query('orders').collect()).some((o) => o.envio_centro_id === cid)
    if (usado) await ctx.db.patch(cid, { ativo: false, updated_at: agora() })
    else await ctx.db.delete(cid)
  },
})

// ───────────── erros de frete, histórico ─────────────

export const errosFrete = query({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    return (await ctx.db.query('shipping_errors').withIndex('por_criacao').order('desc').take(300)).map(saida)
  },
})
export const limparErrosFrete = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    for (const e of await ctx.db.query('shipping_errors').collect()) await ctx.db.delete(e._id)
  },
})

export const historico = query({
  args: { limite: v.optional(v.number()) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const limite = Math.min(Math.max(Math.floor(a.limite ?? 300), 1), 3000)   // o painel pede mais registros em lotes de 300
    return (await ctx.db.query('audit_log').withIndex('por_criacao').order('desc').take(limite)).map(saida)
  },
})

// ───────────── push ─────────────

export const salvarInscricaoPush = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string(), userAgent: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const eu: Perfil = await exigirEquipe(ctx)
    // o servidor envia o aviso para este endereço: só aceita os serviços de push dos navegadores (evita SSRF cego) e limita tamanhos
    if (!enderecoPushValido(a.endpoint) || a.p256dh.length > 200 || a.auth.length > 100 || (a.userAgent?.length ?? 0) > 500) {
      throw new ConvexError('Inscrição de notificações inválida')
    }
    const minhas = await ctx.db.query('push_subscriptions').withIndex('por_usuario', (q) => q.eq('user_id', eu._id)).collect()
    if (minhas.length >= 20 && !minhas.some((s) => s.endpoint === a.endpoint)) throw new ConvexError('Muitos aparelhos com notificação neste usuário')
    const existente = await ctx.db.query('push_subscriptions').withIndex('por_endpoint', (q) => q.eq('endpoint', a.endpoint)).first()
    const dados = { user_id: eu._id, endpoint: a.endpoint, p256dh: a.p256dh, auth: a.auth, user_agent: a.userAgent ?? null }
    if (existente) await ctx.db.patch(existente._id, dados)
    else await ctx.db.insert('push_subscriptions', { ...dados, created_at: agora() })
    // cada reinstalação do app cria uma assinatura nova: apaga as antigas deste aparelho (evita notificação repetida)
    for (const s of await ctx.db.query('push_subscriptions').withIndex('por_usuario', (q) => q.eq('user_id', eu._id)).collect()) {
      if (s.user_agent === (a.userAgent ?? null) && s.endpoint !== a.endpoint) await ctx.db.delete(s._id)
    }
  },
})
