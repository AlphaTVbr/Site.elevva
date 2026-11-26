/**
 * Ações no grupo (arremates): só ADM. Nada vira venda antes de `confirmar` (com o preço do item da dinâmica).
 * A foto da folha fica no storage do Convex; `foto_path` guarda o id do arquivo (as telas tratam como texto).
 */
import { ConvexError, v } from 'convex/values'
import { internalMutation, internalQuery, mutation, query } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { agora, exigirAdmin, registrar } from './lib/acesso'
import { saida } from './lib/doc'
import { exigirImagem } from './lib/imagens'
import { internal } from './_generated/api'

const n2 = (x: number) => Math.round(x * 100) / 100
const folhaSaida = (f: Doc<'arremate_folhas'>) => {
  const { foto_storage, ...r } = saida(f)
  void foto_storage
  return r
}

// ───────────── resumo (dashboard) ─────────────

export const resumo = query({
  args: { de: v.string(), ate: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const vs = await ctx.db.query('arremate_vendas').withIndex('por_data', (q) => q.gte('data', a.de).lte('data', a.ate)).collect()
    const soma = (xs: Doc<'arremate_vendas'>[], f: (x: Doc<'arremate_vendas'>) => number) => n2(xs.reduce((s, x) => s + f(x), 0))
    const agrupar = <K>(chave: (x: Doc<'arremate_vendas'>) => K) => {
      const m = new Map<K, Doc<'arremate_vendas'>[]>()
      for (const x of vs) m.set(chave(x), [...(m.get(chave(x)) ?? []), x])
      return [...m]
    }
    const cli = (x: Doc<'arremate_vendas'>) => x.cliente.trim().toLowerCase()
    const dinamicas = new Map<string, Doc<'arremate_dinamicas'>>()
    for (const id of new Set(vs.map((x) => x.dinamica_id))) { const d = await ctx.db.get(id); if (d) dinamicas.set(id, d) }
    return {
      total: soma(vs, (x) => x.valor), itens: soma(vs, (x) => x.qtd), linhas: vs.length,
      clientes: new Set(vs.map(cli)).size, dinamicas: dinamicas.size,
      por_dia: agrupar((x) => x.data).map(([dia, l]) => ({ dia, total: soma(l, (x) => x.valor) })).sort((x, y) => x.dia.localeCompare(y.dia)),
      por_produto: agrupar((x) => x.produto_nome).map(([produto, l]) => ({ produto, un: soma(l, (x) => x.qtd), total: soma(l, (x) => x.valor) }))
        .sort((x, y) => y.total - x.total),
      por_grupo: agrupar((x) => x.grupo?.trim() || 'Sem lista').map(([grupo, l]) => ({ grupo, total: soma(l, (x) => x.valor), itens: soma(l, (x) => x.qtd),
        clientes: new Set(l.map(cli)).size })).sort((x, y) => y.total - x.total),
      top_clientes: agrupar(cli).map(([, l]) => ({ cliente: l.map((x) => x.cliente).sort()[0], total: soma(l, (x) => x.valor), itens: soma(l, (x) => x.qtd) }))
        .sort((x, y) => y.total - x.total).slice(0, 8),
      por_dinamica: agrupar((x) => x.dinamica_id).filter(([id]) => dinamicas.has(id))
        .map(([id, l]) => ({ nome: dinamicas.get(id)!.nome, data: dinamicas.get(id)!.data, total: soma(l, (x) => x.valor), itens: soma(l, (x) => x.qtd) }))
        .sort((x, y) => y.data.localeCompare(x.data)),
    }
  },
})

// ───────────── padrões, dinâmicas, itens ─────────────

export const padroes = query({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    return (await ctx.db.query('arremate_padroes').collect()).filter((p) => p.ativo).sort((x, y) => x.ordem - y.ordem)
      .map((p) => ({ id: p._id as string, nome: p.nome, descricao: p.descricao, ativo: p.ativo, ordem: p.ordem }))
  },
})

export const dinamicas = query({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    const ds = (await ctx.db.query('arremate_dinamicas').collect())
      .sort((x, y) => y.data.localeCompare(x.data) || y.created_at.localeCompare(x.created_at))
    return await Promise.all(ds.map(async (d) => {
      const vs = await ctx.db.query('arremate_vendas').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).collect()
      return { ...saida(d), linhas: vs.length, total: n2(vs.reduce((s, x) => s + x.valor, 0)) }
    }))
  },
})

async function dinamicaDe(ctx: { db: any }, id: string): Promise<Doc<'arremate_dinamicas'>> {
  const did = ctx.db.normalizeId('arremate_dinamicas', id)
  const d = did && (await ctx.db.get(did))
  if (!d) throw new ConvexError('Dinâmica não encontrada')
  return d
}

export const detalhe = query({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const d = await dinamicaDe(ctx, a.id)
    const itens = (await ctx.db.query('arremate_itens').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).collect())
      .sort((x, y) => x.ordem - y.ordem || x.created_at.localeCompare(y.created_at))
    const folhas = (await ctx.db.query('arremate_folhas').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).collect())
      .sort((x, y) => y.created_at.localeCompare(x.created_at))
    const vendas = (await ctx.db.query('arremate_vendas').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).collect())
      .sort((x, y) => x.created_at.localeCompare(y.created_at))
    return { dinamica: saida(d), itens: itens.map(saida), folhas: folhas.map(folhaSaida), vendas: vendas.map(saida) }
  },
})

export const salvarDinamica = mutation({
  args: { id: v.optional(v.string()), nome: v.string(), data: v.string(), status: v.optional(v.string()), padrao_id: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const campos: Partial<Doc<'arremate_dinamicas'>> = { nome: a.nome.trim(), data: a.data, status: a.status ?? 'aberta' }
    if (a.padrao_id !== undefined) campos.padrao_id = a.padrao_id ? ctx.db.normalizeId('arremate_padroes', a.padrao_id) : null
    if (a.id) {
      const d = await dinamicaDe(ctx, a.id)
      await ctx.db.patch(d._id, campos)
      return d._id as string
    }
    return (await ctx.db.insert('arremate_dinamicas', { padrao_id: null, ...campos, criado_por: eu._id, created_at: agora() } as any)) as string
  },
})

export const excluirDinamica = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const d = await dinamicaDe(ctx, a.id)
    if (await ctx.db.query('arremate_vendas').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).first()) {
      throw new ConvexError('Esta dinâmica tem vendas confirmadas. Exclua as vendas antes.')
    }
    for (const i of await ctx.db.query('arremate_itens').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).collect()) await ctx.db.delete(i._id)
    for (const f of await ctx.db.query('arremate_folhas').withIndex('por_dinamica', (q) => q.eq('dinamica_id', d._id)).collect()) {
      if (f.foto_storage) await ctx.storage.delete(f.foto_storage)
      await ctx.db.delete(f._id)
    }
    await ctx.db.delete(d._id)
  },
})

export const salvarItem = mutation({
  args: { id: v.optional(v.string()), dinamica_id: v.string(), product_id: v.optional(v.union(v.string(), v.null())), nome: v.string(),
    apelidos: v.optional(v.array(v.string())), qtd_disponivel: v.number(), preco: v.number(), ordem: v.optional(v.number()) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const d = await dinamicaDe(ctx, a.dinamica_id)
    const campos = { dinamica_id: d._id, product_id: a.product_id ? ctx.db.normalizeId('products', a.product_id) : null, nome: a.nome.trim(),
      apelidos: (a.apelidos ?? []).map((x) => x.trim()).filter(Boolean), qtd_disponivel: Math.max(0, Math.floor(a.qtd_disponivel)),
      preco: n2(a.preco), ordem: a.ordem ?? 0 }
    const iid = a.id ? ctx.db.normalizeId('arremate_itens', a.id) : null
    if (iid) await ctx.db.patch(iid, campos)
    else await ctx.db.insert('arremate_itens', { ...campos, created_at: agora() })
  },
})

export const excluirItem = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const iid = ctx.db.normalizeId('arremate_itens', a.id)
    if (!iid) return
    const usado = (await ctx.db.query('arremate_vendas').collect()).some((x) => x.item_id === iid)
    if (usado) throw new ConvexError('Este item já tem vendas confirmadas e não pode ser excluído.')
    await ctx.db.delete(iid)
  },
})

// ───────────── folhas ─────────────

export const urlEnvio = mutation({
  args: {},
  handler: async (ctx) => { await exigirAdmin(ctx); return await ctx.storage.generateUploadUrl() },
})

export const fotoJaEnviada = query({
  args: { hash: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    return !!(await ctx.db.query('arremate_folhas').withIndex('por_hash', (q) => q.eq('foto_hash', a.hash)).first())
  },
})

/** Registra a folha da foto já enviada. Recusa a mesma foto (mesmo hash) duas vezes. */
export const registrarFoto = mutation({
  args: { dinamicaId: v.string(), storageId: v.id('_storage'), hash: v.string(), tipo: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    await exigirImagem(ctx, a.storageId)
    const d = await dinamicaDe(ctx, a.dinamicaId)
    if (await ctx.db.query('arremate_folhas').withIndex('por_hash', (q) => q.eq('foto_hash', a.hash)).first()) {
      await ctx.storage.delete(a.storageId)
      throw new ConvexError('Esta foto já foi enviada antes. A mesma folha não pode ser registrada duas vezes.')
    }
    const id = await ctx.db.insert('arremate_folhas', { dinamica_id: d._id, origem: 'foto', foto_path: a.storageId, foto_storage: a.storageId,
      foto_tipo: a.tipo, foto_hash: a.hash, status: 'enviada', leitura: null, erro: null, modelo: null, confirmada_em: null, confirmada_por: null,
      criado_por: eu._id, created_at: agora() })
    return folhaSaida((await ctx.db.get(id))!)
  },
})

export const criarFolhaManual = mutation({
  args: { dinamicaId: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const d = await dinamicaDe(ctx, a.dinamicaId)
    const id = await ctx.db.insert('arremate_folhas', { dinamica_id: d._id, origem: 'manual', foto_path: null, status: 'lida', leitura: null,
      erro: null, modelo: null, confirmada_em: null, confirmada_por: null, criado_por: eu._id, created_at: agora() })
    return folhaSaida((await ctx.db.get(id))!)
  },
})

export const urlFoto = query({
  args: { path: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const sid = ctx.db.system.normalizeId('_storage', a.path)
    return sid ? await ctx.storage.getUrl(sid) : null
  },
})

export const descartarFolha = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const fid = ctx.db.normalizeId('arremate_folhas', a.id)
    const f = fid && (await ctx.db.get(fid))
    if (!f) return
    if (f.status === 'confirmada') throw new ConvexError('Folha confirmada não pode ser descartada.')
    if (f.foto_storage) await ctx.storage.delete(f.foto_storage)
    await ctx.db.delete(f._id)
  },
})

const vLinha = v.object({ ref: v.string(), item_id: v.union(v.string(), v.null()), cliente: v.string(), qtd: v.number(),
  grupo: v.optional(v.string()), obs: v.optional(v.string()), valor: v.optional(v.union(v.number(), v.null())), produto_lido: v.optional(v.string()) })

/** Grava as vendas da folha (tudo ou nada). O preço vem do item da dinâmica; linha "sem produto" usa o valor digitado. */
export const confirmar = mutation({
  args: { folhaId: v.string(), linhas: v.array(vLinha) },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const fid = ctx.db.normalizeId('arremate_folhas', a.folhaId)
    const f = fid && (await ctx.db.get(fid))
    if (!f) throw new ConvexError('Folha não encontrada')
    if (f.status === 'confirmada') throw new ConvexError('Esta folha já foi confirmada. As vendas dela já estão salvas.')
    const d = (await ctx.db.get(f.dinamica_id))!
    if (!a.linhas.length) throw new ConvexError('Nenhuma linha para salvar')
    const refs = new Set<string>()
    let n = 0, total = 0
    for (const l of a.linhas) {
      const ref = l.ref.trim()
      const cliente = l.cliente.replace(/\s+/g, ' ').trim()
      const qtd = Math.floor(l.qtd)
      if (!ref) throw new ConvexError('Linha sem identificador')
      if (refs.has(ref)) throw new ConvexError('Esta linha já foi salva antes (duplicidade). Nada foi gravado.')
      refs.add(ref)
      if (!cliente) throw new ConvexError('Informe o nome do cliente em todas as linhas')
      if (!(qtd >= 1)) throw new ConvexError(`Quantidade inválida para ${cliente}`)
      const base = { dinamica_id: d._id, folha_id: f._id, cliente, qtd, linha_ref: `${f._id}:${ref}`, data: d.data, criado_por: eu._id,
        grupo: (l.grupo ?? '').slice(0, 40).trim() || null, obs: (l.obs ?? '').slice(0, 200).trim() || null, created_at: agora() }
      let valor: number
      if (l.item_id) {
        const iid = ctx.db.normalizeId('arremate_itens', l.item_id)
        const it = iid && (await ctx.db.get(iid))
        if (!it || it.dinamica_id !== d._id) throw new ConvexError(`Produto de outra dinâmica na linha de ${cliente}`)
        valor = n2(it.preco * qtd)
        await ctx.db.insert('arremate_vendas', { ...base, item_id: it._id, product_id: it.product_id ?? null, produto_nome: it.nome, preco_unit: it.preco, valor })
      } else {
        valor = n2(Number(l.valor))
        if (!(valor > 0)) throw new ConvexError(`Informe o valor da linha de ${cliente} (sem produto)`)
        if (valor > 1_000_000) throw new ConvexError(`Valor alto demais na linha de ${cliente}`)
        await ctx.db.insert('arremate_vendas', { ...base, item_id: null, product_id: null, produto_nome: (l.produto_lido ?? '').slice(0, 60).trim() || 'Sem produto',
          preco_unit: n2(valor / qtd), valor })
      }
      n++; total += valor
    }
    total = n2(total)
    await ctx.db.patch(f._id, { status: 'confirmada', confirmada_em: agora(), confirmada_por: eu._id })
    await registrar(ctx, eu, 'arremate_confirmado', 'arremate', d._id, null, { dinamica: d.nome, linhas: n, total })
    await ctx.scheduler.runAfter(0, internal.pedidos.verificarMetasAgendada, {})   // fora da transação (recalcula todas as metas)
    return { linhas: n, total }
  },
})

export const excluirVenda = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const vid = ctx.db.normalizeId('arremate_vendas', a.id)
    const x = vid && (await ctx.db.get(vid))
    if (!x) throw new ConvexError('Venda não encontrada')
    await ctx.db.delete(x._id)
    await registrar(ctx, eu, 'arremate_venda_excluida', 'arremate', x.dinamica_id, { cliente: x.cliente, produto: x.produto_nome, qtd: x.qtd, valor: x.valor, data: x.data }, null)
  },
})

// ───────────── leitura da folha (usadas pela action em convex/leitura.ts) ─────────────

export const dadosLeitura = internalQuery({
  args: { folhaId: v.string() },
  handler: async (ctx, a) => {
    const fid = ctx.db.normalizeId('arremate_folhas', a.folhaId)
    const f = fid && (await ctx.db.get(fid))
    if (!f) return null
    const itens = (await ctx.db.query('arremate_itens').withIndex('por_dinamica', (q) => q.eq('dinamica_id', f.dinamica_id)).collect())
      .sort((x, y) => x.ordem - y.ordem)
    const d = await ctx.db.get(f.dinamica_id)
    const p = d?.padrao_id ? await ctx.db.get(d.padrao_id) : null
    return { id: f._id as Id<'arremate_folhas'>, status: f.status, itens: itens.map((i) => ({ id: i._id as string, nome: i.nome, apelidos: i.apelidos })),
      padrao: p ? { nome: p.nome, instrucoes: p.instrucoes } : null }
  },
})

export const gravarLeitura = internalMutation({
  args: { id: v.id('arremate_folhas'), status: v.string(), leitura: v.optional(v.any()), erro: v.union(v.string(), v.null()), modelo: v.string() },
  handler: async (ctx, a) => {
    await ctx.db.patch(a.id, { status: a.status, erro: a.erro?.slice(0, 500) ?? null, modelo: a.modelo, ...(a.leitura !== undefined ? { leitura: a.leitura } : {}) })
  },
})
