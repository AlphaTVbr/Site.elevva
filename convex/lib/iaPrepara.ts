/**
 * PK Assistente: consultas e preparação das propostas (ferramentas de leitura e de escrita).
 * Nada aqui grava no banco: as escritas só montam a prévia. A gravação é feita em convex/ia.ts (confirmar).
 */
import { ConvexError } from 'convex/values'
import { api } from '../_generated/api'
import type { Id } from '../_generated/dataModel'
import { brl, filtrar, novoPreco, type CampoPreco, type Operacao, type Pendente, type ProdutoResumo, type Turno } from './ia'
import { prepararPagamento, prepararPedido } from './iaPedidos'
import { ESCRITAS_PAINEL, LEITURAS_PAINEL, lerPainel, prepararPainel } from './iaPainel'
import { ICONES_CATEGORIA, slugDe, type CampoProduto } from './regras'

export const MAX_ITENS = 300

export async function produtosResumo(ctx: any): Promise<ProdutoResumo[]> {
  const lista: any[] = await ctx.runQuery(api.loja.produtos, { incluirInativos: true })
  return lista.map((p) => ({
    id: p.id, nome: p.nome, category_id: p.category_id ?? null, preco_venda: p.preco_venda, preco_atacado: p.preco_atacado ?? null,
    qtd_atacado: p.qtd_atacado ?? null, estoque: p.estoque, ativo: p.ativo,
  }))
}

export async function ferramenta(ctx: any, nome: string, args: any, turno: Turno): Promise<unknown> {
  const { pend } = turno
  switch (nome) {
    case 'buscar_produtos': {
      const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
      const lista = filtrar(await produtosResumo(ctx), { busca: args.busca, categoria_id: args.categoria_id })
      return { total: lista.length, produtos: lista.slice(0, 80).map((p) => ({ ...p, categoria: cats.find((c) => c.id === p.category_id)?.nome ?? null })) }
    }
    case 'listar_categorias': {
      const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
      return cats.map((c) => ({ id: c.id, nome: c.nome, ativa: c.ativo }))
    }
    case 'buscar_pedidos': {
      const todos: any[] = await ctx.runQuery(api.pedidos.listar, {})
      const b = String(args.busca ?? '').toLowerCase().trim()
      const dig = b.replace(/\D/g, '')
      const lista = todos.filter((o) => (!args.status || o.status === args.status)
        && (!b || String(o.codigo).toLowerCase().includes(b) || String(o.cliente_nome ?? '').toLowerCase().includes(b) || (dig.length >= 4 && String(o.cliente_telefone ?? '').includes(dig))))
      return { total: lista.length, pedidos: lista.slice(0, 25).map((o) => ({
        id: o.id, codigo: o.codigo, status: o.status, cliente: o.cliente_nome, telefone: o.cliente_telefone, total: o.total,
        pagamento: o.forma_pagamento, entrega: o.entrega, criado_em: o.created_at,
      })) }
    }
    case 'ver_pedido': {
      const todos: any[] = await ctx.runQuery(api.pedidos.listar, {})
      const c = String(args.codigo ?? '').trim().toLowerCase()
      const o = todos.find((x) => x.id === args.codigo || String(x.codigo).toLowerCase() === c)
      if (!o) return { erro: 'Pedido não encontrado' }
      return {
        id: o.id, codigo: o.codigo, status: o.status, cliente: o.cliente_nome, telefone: o.cliente_telefone, endereco: o.endereco,
        itens: (o.order_items ?? []).map((i: any) => ({ nome: i.nome, qtd: i.qtd, preco_unit: i.preco_unit })),
        subtotal: o.subtotal, desconto: o.desconto_valor, frete: o.frete_valor, total: o.total, pagamento: o.forma_pagamento,
        pago_valor: o.pago_valor, pago_em: o.pago_em, entrega: o.entrega, rastreio: o.rastreio, observacao: o.observacao, criado_em: o.created_at,
      }
    }
    case 'calcular_frete': {
      const itens = (args.itens ?? []).map((i: any) => ({ product_id: String(i.produto_id), qtd: Number(i.qtd) || 1 }))
      const r: any = await ctx.runAction(api.frete.opcoes, { cep: String(args.cep ?? ''), items: itens, pacote: itens.length ? undefined : 'padrao', salvar: false })
      if (r?.erro) return { erro: r.mensagem ?? r.erro }
      return {
        opcoes: (r.opcoes ?? []).map((o: any) => ({ servico: o.servico, centro: o.centro?.nome, valor: o.valor, prazo_dias: o.prazo_dias })),
        motoboy: r.motoboy ? { centro: r.motoboy.centro?.nome, distancia_km: r.motoboy.distancia_km } : null,
        erros: r.erros, pacote_padrao: !itens.length,
      }
    }
    case 'resumo_vendas': {
      const r: any = await ctx.runQuery(api.relatorios.resumo, { de: String(args.de), ate: String(args.ate) })
      return { pedidos: r.pedidos, itens: r.itens, faturamento: r.faturamento, custo: r.custo, lucro: r.lucro }
    }
    case 'alterar_precos': return prepararPrecos(ctx, args, pend)
    case 'editar_produto': return prepararEdicao(ctx, args, pend)
    case 'criar_produto': return prepararNovoProduto(ctx, args, turno)
    case 'adicionar_fotos': return prepararFotos(ctx, args, turno)
    case 'salvar_categoria': return prepararCategoria(ctx, args, pend)
    case 'registrar_pedido_pago': return prepararPedido(ctx, args, pend)
    case 'confirmar_pagamento': return prepararPagamento(ctx, args, pend)
    case 'listar_equipe': {
      const eq: any[] = await ctx.runQuery(api.equipe.listar, {})
      return eq.map((p) => ({ id: p.id, nome: p.nome, papel: p.role, ativo: p.ativo }))
    }
    default:
      if (LEITURAS_PAINEL.has(nome)) return lerPainel(ctx, nome, args)
      if (ESCRITAS_PAINEL.has(nome)) return prepararPainel(ctx, nome, args, pend)
      return { erro: 'Ferramenta desconhecida' }
  }
}

async function prepararPrecos(ctx: any, a: any, pend: Pendente[]) {
  const op = a.operacao as Operacao
  if (!['percentual', 'somar', 'definir'].includes(op)) return { erro: 'Operação inválida' }
  const valor = Number(a.valor)
  if (!Number.isFinite(valor)) return { erro: 'Valor inválido' }
  if (!a.produto_ids?.length && !a.categoria_id && !a.busca) return { erro: 'Informe produto_ids, categoria_id ou busca' }
  const campos: CampoPreco[] = a.campo === 'ambos' ? ['preco_venda', 'preco_atacado'] : a.campo === 'preco_atacado' ? ['preco_atacado'] : ['preco_venda']
  const terminar = a.terminar_em == null ? null : Number(a.terminar_em)
  const alvo = filtrar(await produtosResumo(ctx), { produto_ids: a.produto_ids, categoria_id: a.categoria_id, busca: a.busca })
  if (!alvo.length) return { erro: 'Nenhum produto encontrado com esse filtro' }
  if (alvo.length > MAX_ITENS) return { erro: `Filtro pega ${alvo.length} produtos; o limite por vez é ${MAX_ITENS}` }
  const itens: Pendente['itens'] = []
  const ignorados: string[] = []
  for (const p of alvo) {
    const novo: Record<string, number> = {}
    const esperado: Record<string, number | null> = {}
    for (const c of campos) {
      const atual = p[c]
      if (atual == null) continue   // sem preço de atacado: não cria do nada
      const n = novoPreco(atual, op, valor, terminar)
      if (n == null) { ignorados.push(`${p.nome} (resultado inválido)`); continue }
      if (n !== atual) { novo[c] = n; esperado[c] = atual }
    }
    if (!Object.keys(novo).length) continue
    const fmt = (o: Record<string, number | null>) => Object.entries(o).map(([k, val]) => (campos.length > 1 ? (k === 'preco_venda' ? 'varejo ' : 'atacado ') : '') + brl(val)).join(' · ')
    itens.push({ rotulo: p.nome, antes: fmt(esperado), depois: fmt(novo), acao: { tipo: 'salvar_produto', args: { produto: { id: p.id, ...novo } } }, esperado: { produto_id: p.id, valores: esperado } })
  }
  if (!itens.length) return { erro: 'Nenhum preço mudaria com essa regra', ignorados }
  const desc = op === 'percentual' ? `${valor > 0 ? '+' : ''}${valor}%` : op === 'somar' ? `${valor > 0 ? '+' : ''}${brl(valor)}` : `= ${brl(valor)}`
  pend.push({ titulo: `Alterar preços (${desc}) de ${itens.length} produto${itens.length > 1 ? 's' : ''}`, itens })
  return { prévia_criada: true, produtos: itens.length, ignorados, exemplo: itens.slice(0, 5).map((i) => `${i.rotulo}: ${i.antes} → ${i.depois}`) }
}

const CAMPOS_EDICAO: Record<string, string> = {
  nome: 'Nome', descricao: 'Descrição', apresentacao: 'Apresentação', preco_venda: 'Preço', preco_atacado: 'Preço atacado', qtd_atacado: 'Qtd. atacado',
  estoque: 'Estoque', estoque_minimo: 'Estoque mínimo', ativo: 'Ativo', destaque: 'Destaque', category_id: 'Categoria',
  peso_g: 'Peso (g)', altura_cm: 'Altura (cm)', largura_cm: 'Largura (cm)', comprimento_cm: 'Comprimento (cm)',
} satisfies Partial<Record<CampoProduto, string>>

async function prepararEdicao(ctx: any, a: any, pend: Pendente[]) {
  const lista: any[] = await ctx.runQuery(api.loja.produtos, { incluirInativos: true })
  const p = lista.find((x) => x.id === a.produto_id)
  if (!p) return { erro: 'Produto não encontrado; use buscar_produtos para achar o id' }
  const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
  const entrada: Record<string, unknown> = { ...a }
  if (entrada.categoria_id !== undefined) entrada.category_id = entrada.categoria_id
  const mud: Record<string, unknown> = {}
  const esperado: Record<string, unknown> = {}
  const linhas: string[][] = []
  const mostra = (k: string, val: unknown) => val == null || val === '' ? '—'
    : k === 'category_id' ? (cats.find((c) => c.id === val)?.nome ?? '?')
    : typeof val === 'boolean' ? (val ? 'sim' : 'não')
    : ['preco_venda', 'preco_atacado'].includes(k) ? brl(val as number)
    : String(val).length > 80 ? String(val).slice(0, 77) + '…' : String(val)
  for (const k of Object.keys(CAMPOS_EDICAO)) {
    if (entrada[k] === undefined) continue
    if (k === 'category_id' && entrada[k] && !cats.some((c) => c.id === entrada[k])) return { erro: 'Categoria não encontrada' }
    if (JSON.stringify(entrada[k]) === JSON.stringify(p[k] ?? null)) continue
    mud[k] = entrada[k]; esperado[k] = p[k] ?? null
    linhas.push([CAMPOS_EDICAO[k], mostra(k, p[k]), mostra(k, entrada[k])])
  }
  if (!linhas.length) return { erro: 'Nada mudaria: os valores já são esses' }
  pend.push({
    titulo: `Editar "${p.nome}"`,
    itens: linhas.map(([campo, antes, depois], i) => ({
      rotulo: campo, antes, depois,
      // a ação inteira vai no 1º item; os outros só mostram a prévia (a edição é um único salvamento)
      acao: i === 0 ? { tipo: 'salvar_produto', args: { produto: { id: p.id, ...mud } } } : { tipo: 'nada' },
      ...(i === 0 ? { esperado: { produto_id: p.id, valores: Object.fromEntries(Object.entries(esperado).filter(([k]) => k in { preco_venda: 1, preco_atacado: 1, qtd_atacado: 1, estoque: 1, ativo: 1, nome: 1, category_id: 1 })) } } : {}),
    })),
  })
  return { prévia_criada: true, mudancas: linhas.map(([c, x, y]) => `${c}: ${x} → ${y}`) }
}

/** Imagens da última mensagem escolhidas pelos números 1, 2… (sem repetir). */
function fotosEscolhidas(turno: Turno, numeros: unknown): Id<'_storage'>[] | string {
  const ns = Array.isArray(numeros) ? numeros.map(Number) : []
  const out: Id<'_storage'>[] = []
  for (const n of ns) {
    const id = turno.anexos[n - 1]
    if (!Number.isInteger(n) || !id) return `Não há imagem ${n} nesta mensagem (anexadas: ${turno.anexos.length})`
    if (!out.includes(id)) out.push(id)
  }
  return out
}
async function urls(ctx: any, ids: Id<'_storage'>[]) {
  return (await Promise.all(ids.map((id) => ctx.storage.getUrl(id)))).filter(Boolean) as string[]
}

const CAMPOS_NOVO: Record<string, string> = {
  nome: 'Nome', category_id: 'Categoria', preco_venda: 'Preço', preco_atacado: 'Preço atacado', qtd_atacado: 'Qtd. atacado', custo: 'Custo',
  estoque: 'Estoque', estoque_minimo: 'Estoque mínimo', apresentacao: 'Apresentação', descricao: 'Descrição', ativo: 'Ativo', destaque: 'Destaque',
  peso_g: 'Peso (g)', altura_cm: 'Altura (cm)', largura_cm: 'Largura (cm)', comprimento_cm: 'Comprimento (cm)',
} satisfies Partial<Record<CampoProduto | 'custo', string>>

async function prepararNovoProduto(ctx: any, a: any, turno: Turno) {
  const nome = String(a.nome ?? '').trim()
  if (!nome) return { erro: 'Informe o nome do produto' }
  const preco = Number(a.preco_venda)
  if (!(preco > 0)) return { erro: 'Informe o preço de venda' }
  const produtos = await produtosResumo(ctx)
  const igual = produtos.find((p) => slugDe(p.nome) === slugDe(nome))
  if (igual) return { erro: `Já existe um produto com esse nome: "${igual.nome}" (id ${igual.id}). Para mudar ele, use editar_produto.` }
  const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
  let categoriaNova: string | null = null
  const produto: Record<string, unknown> = { nome, preco_venda: preco, ativo: a.ativo ?? true }
  if (a.categoria_id) {
    if (!cats.some((c) => c.id === a.categoria_id)) return { erro: 'Categoria não encontrada; use listar_categorias' }
    produto.category_id = a.categoria_id
  } else if (a.categoria_nova) {
    const nova = String(a.categoria_nova).trim()
    const existente = cats.find((c) => slugDe(c.nome) === slugDe(nova))
    if (existente) produto.category_id = existente.id
    else if (turno.pend.some((p) => p.categoria && p.itens[0]?.acao?.args?.categoria?.nome && slugDe(p.itens[0].acao.args.categoria.nome) === slugDe(nova))) categoriaNova = nova
    else return { erro: `A categoria "${nova}" não existe. Prepare antes a criação dela com salvar_categoria.` }
  }
  for (const k of ['descricao', 'apresentacao', 'preco_atacado', 'qtd_atacado', 'custo', 'estoque', 'estoque_minimo', 'destaque', 'peso_g', 'altura_cm', 'largura_cm', 'comprimento_cm']) {
    if (a[k] !== undefined && a[k] !== null && a[k] !== '') produto[k] = a[k]
  }
  const fotos = fotosEscolhidas(turno, a.fotos)
  if (typeof fotos === 'string') return { erro: fotos }
  const mostra = (k: string, val: unknown) => k === 'category_id' ? (cats.find((c) => c.id === val)?.nome ?? '?')
    : typeof val === 'boolean' ? (val ? 'sim' : 'não')
    : ['preco_venda', 'preco_atacado', 'custo'].includes(k) ? brl(Number(val))
    : String(val).length > 120 ? String(val).slice(0, 117) + '…' : String(val)
  const linhas: { rotulo: string; antes: string; depois: string; imagens?: string[] }[] = Object.keys(CAMPOS_NOVO)
    .filter((k) => produto[k] !== undefined)
    .map((k) => ({ rotulo: CAMPOS_NOVO[k], antes: '—', depois: mostra(k, produto[k]) }))
  if (categoriaNova) linhas.splice(1, 0, { rotulo: 'Categoria', antes: '—', depois: `${categoriaNova} (nova)` })
  if (fotos.length) linhas.push({ rotulo: 'Fotos', antes: '—', depois: `${fotos.length} foto${fotos.length > 1 ? 's' : ''}`, imagens: await urls(ctx, fotos) })
  turno.pend.push({
    titulo: `Cadastrar produto "${nome}"`,
    itens: linhas.map((l, i) => ({
      ...l,
      acao: i === 0 ? { tipo: 'criar_produto', args: { produto, fotos, ...(categoriaNova ? { categoria_nova: categoriaNova } : {}) } } : { tipo: 'nada' },
    })),
  })
  return { prévia_criada: true, campos: linhas.map((l) => `${l.rotulo}: ${l.depois}`) }
}

async function prepararFotos(ctx: any, a: any, turno: Turno) {
  const p = (await produtosResumo(ctx)).find((x) => x.id === a.produto_id)
  if (!p) return { erro: 'Produto não encontrado; use buscar_produtos para achar o id' }
  const fotos = fotosEscolhidas(turno, a.fotos)
  if (typeof fotos === 'string') return { erro: fotos }
  if (!fotos.length) return { erro: 'Nenhuma imagem anexada para adicionar' }
  turno.pend.push({
    titulo: `Adicionar ${fotos.length} foto${fotos.length > 1 ? 's' : ''} em "${p.nome}"`,
    itens: [{ rotulo: p.nome, antes: '—', depois: `+${fotos.length} foto${fotos.length > 1 ? 's' : ''}`, imagens: await urls(ctx, fotos),
      acao: { tipo: 'adicionar_fotos', args: { produto_id: p.id, fotos } } }],
  })
  return { prévia_criada: true }
}

async function prepararCategoria(ctx: any, a: any, pend: Pendente[]) {
  const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
  if (a.icone !== undefined && !(ICONES_CATEGORIA as readonly string[]).includes(a.icone)) return { erro: 'Ícone inválido' }
  const nome = a.nome === undefined ? undefined : String(a.nome).trim()
  if (a.categoria_id) {
    const c = cats.find((x) => x.id === a.categoria_id)
    if (!c) return { erro: 'Categoria não encontrada' }
    if (nome && cats.some((x) => x.id !== c.id && slugDe(x.nome) === slugDe(nome))) return { erro: 'Já existe outra categoria com esse nome' }
    const mud: Record<string, unknown> = {}
    const linhas: [string, string, string][] = []
    const sn = (b: boolean) => (b ? 'sim' : 'não')
    if (nome && nome !== c.nome) { mud.nome = nome; linhas.push(['Nome', c.nome, nome]) }
    if (a.ativo !== undefined && a.ativo !== c.ativo) { mud.ativo = !!a.ativo; linhas.push(['Ativa', sn(c.ativo), sn(!!a.ativo)]) }
    if (a.ordem !== undefined && Number(a.ordem) !== c.ordem) { mud.ordem = Number(a.ordem); linhas.push(['Ordem', String(c.ordem), String(a.ordem)]) }
    if (a.icone !== undefined && a.icone !== c.icone) { mud.icone = a.icone; linhas.push(['Ícone', c.icone, a.icone]) }
    if (!linhas.length) return { erro: 'Nada mudaria' }
    pend.push({ titulo: `Editar categoria "${c.nome}"`, categoria: true, itens: linhas.map(([rotulo, antes, depois], i) => ({
      rotulo, antes, depois, acao: i === 0 ? { tipo: 'salvar_categoria', args: { categoria: { id: c.id, ...mud } } } : { tipo: 'nada' } })) })
    return { prévia_criada: true }
  }
  if (!nome) return { erro: 'Informe o nome da nova categoria' }
  const igual = cats.find((x) => slugDe(x.nome) === slugDe(nome))
  if (igual) return { erro: `Já existe a categoria "${igual.nome}" (id ${igual.id})` }
  const categoria = { nome, icone: a.icone ?? 'package', ativo: a.ativo ?? true, ordem: a.ordem ?? (Math.max(0, ...cats.map((c) => c.ordem ?? 0)) + 1) }
  pend.push({ titulo: `Criar categoria "${nome}"`, categoria: true, itens: [{ rotulo: 'Nova categoria', antes: '—', depois: nome, acao: { tipo: 'salvar_categoria', args: { categoria } } }] })
  return { prévia_criada: true }
}

export const mensagem = (e: unknown) => {
  if (e instanceof ConvexError) return typeof e.data === 'string' ? e.data : 'Erro'
  const m = (e as Error)?.message ?? String(e)
  return m.replace(/^\[.*?\]\s*/, '').replace(/^Uncaught ConvexError:\s*/, '').split('\n')[0].slice(0, 200)
}
