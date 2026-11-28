/**
 * Relatórios, caixa do dia e metas (report_summary/products/sellers/cash, goals_progress da v1).
 * Datas 'AAAA-MM-DD' no fuso de São Paulo. Só pedidos pagos, pela data do pagamento; frete nunca entra.
 * Vendedora: sempre só os próprios números e nunca custo/lucro. ADM: pode filtrar por vendedor.
 */
import { ConvexError, v } from 'convex/values'
import { mutation, query, type QueryCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { agora, exigirAdmin, exigirEquipe } from './lib/acesso'
import { saida } from './lib/doc'
import { diaSP, estaPago, somarDias } from './lib/regras'
import { fimMeta, limitesISO, linhasVenda, realizadoMeta } from './lib/vendas'
import { momento, vAgora } from './loja'

const r2 = (n: number) => Math.round(n * 100) / 100
const soma = <T>(xs: T[], f: (x: T) => number) => r2(xs.reduce((s, x) => s + f(x), 0))

async function escopo(ctx: QueryCtx, vendedor: string | null | undefined) {
  const eu = await exigirEquipe(ctx)
  const adm = eu.role === 'admin'
  const alvo: Id<'profiles'> | null = adm ? (vendedor ? ctx.db.normalizeId('profiles', vendedor) : null) : eu._id
  return { adm, alvo }
}

export const resumo = query({
  args: { de: v.string(), ate: v.string(), vendedor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const { adm, alvo } = await escopo(ctx, a.vendedor)
    const ls = await linhasVenda(ctx, a.de, a.ate, alvo)
    const serie = []
    for (let d = a.de; d <= a.ate && serie.length < 400; d = somarDias(d, 1)) {
      const doDia = ls.filter((l) => l.dia === d)
      serie.push({ dia: d, faturamento: soma(doDia, (l) => l.receita), lucro: adm ? soma(doDia, (l) => l.receita - l.custo) : null })
    }
    return {
      pedidos: new Set(ls.filter((l) => l.order_id).map((l) => l.order_id)).size,
      itens: soma(ls, (l) => l.qtd), faturamento: soma(ls, (l) => l.receita),
      custo: adm ? soma(ls, (l) => l.custo) : null, lucro: adm ? soma(ls, (l) => l.receita - l.custo) : null, serie,
    }
  },
})

export const produtos = query({
  args: { de: v.string(), ate: v.string(), vendedor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const { adm, alvo } = await escopo(ctx, a.vendedor)
    const grupos = new Map<string, Awaited<ReturnType<typeof linhasVenda>>>()
    for (const l of await linhasVenda(ctx, a.de, a.ate, alvo)) {
      const k = l.product_id ?? 'sem:' + l.nome.trim().toLowerCase()
      grupos.set(k, [...(grupos.get(k) ?? []), l])
    }
    return [...grupos.values()].map((ls) => ({
      product_id: ls[0].product_id as string | null, nome: ls.map((l) => l.nome).sort().at(-1)!, qtd: soma(ls, (l) => l.qtd),
      faturamento: soma(ls, (l) => l.receita), custo: adm ? soma(ls, (l) => l.custo) : null, lucro: adm ? soma(ls, (l) => l.receita - l.custo) : null,
    })).sort((x, y) => y.qtd - x.qtd || y.faturamento - x.faturamento)
  },
})

export const vendedores = query({
  args: { de: v.string(), ate: v.string() },
  handler: async (ctx, a) => {
    const { adm, alvo } = await escopo(ctx, null)
    const grupos = new Map<string, Awaited<ReturnType<typeof linhasVenda>>>()
    for (const l of await linhasVenda(ctx, a.de, a.ate, alvo)) grupos.set(l.seller_id ?? '', [...(grupos.get(l.seller_id ?? '') ?? []), l])
    const out = []
    for (const [sid, ls] of grupos) {
      const p = sid ? await ctx.db.get(sid as Id<'profiles'>) : null
      const site = ls.filter((l) => l.canal === 'site'), outros = ls.filter((l) => l.canal !== 'site')
      const pedidos = (xs: typeof ls) => new Set(xs.filter((l) => l.order_id).map((l) => l.order_id)).size
      out.push({ seller_id: sid || null, nome: p?.nome ?? 'Sem vendedor', pedidos: pedidos(ls), itens: soma(ls, (l) => l.qtd),
        faturamento: soma(ls, (l) => l.receita), lucro: adm ? soma(ls, (l) => l.receita - l.custo) : null,
        pedidos_site: pedidos(site), faturamento_site: soma(site, (l) => l.receita), pedidos_outros: pedidos(outros), faturamento_outros: soma(outros, (l) => l.receita) })
    }
    return out.sort((x, y) => y.faturamento - x.faturamento)
  },
})

/** Caixa do dia (ADM): pagamentos confirmados por vendedor e forma, com quem deu o ok; ações no grupo à parte. */
export const caixa = query({
  args: { dia: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const [ini, fim] = limitesISO(a.dia, a.dia)
    const nomes = new Map<string, string>()
    const nome = async (id: Id<'profiles'> | null | undefined) => {
      if (!id) return null
      if (!nomes.has(id)) nomes.set(id, (await ctx.db.get(id))?.nome ?? '')
      return nomes.get(id) || null
    }
    const grupos = new Map<string, { seller_id: Id<'profiles'> | null; forma: Doc<'orders'>['pago_forma'] | null; pedidos: Doc<'orders'>[] }>()
    // caixa de UM dia: teto de segurança bem acima de qualquer dia real (o limite do Convex é 16.384 leituras por consulta)
    for (const o of await ctx.db.query('orders').withIndex('por_pago_em', (q) => q.gte('pago_em', ini).lt('pago_em', fim)).take(5000)) {
      if (!estaPago(o.status)) continue
      const k = `${o.seller_id ?? ''}|${o.pago_forma ?? ''}`
      const g = grupos.get(k) ?? { seller_id: o.seller_id ?? null, forma: o.pago_forma ?? null, pedidos: [] }
      g.pedidos.push(o); grupos.set(k, g)
    }
    const out = []
    for (const g of grupos.values()) {
      const conf = [...new Set((await Promise.all(g.pedidos.map((o) => nome(o.pago_por)))).filter(Boolean))].sort()
      out.push({ seller_id: g.seller_id, vendedor: (await nome(g.seller_id)) ?? 'Sem vendedor', forma: g.forma, pagamentos: g.pedidos.length,
        valor_recebido: soma(g.pedidos, (o) => o.pago_produtos ?? o.pago_valor ?? 0), frete_repasse: soma(g.pedidos, (o) => o.pago_frete ?? 0),
        confirmado_por: conf.join(', ') || null })
    }
    // Rifinha: números pagos no dia (pago_em), pelo valor que tinham no momento do pagamento; entra como Pix
    const rifa = (await ctx.db.query('rifinha_numeros').collect()).filter((r) => r.pago && r.pago_em && r.pago_em >= ini && r.pago_em < fim)
    if (rifa.length) {
      const quem = [...new Set((await Promise.all(rifa.map((r) => nome(r.pago_por)))).filter(Boolean))].sort()
      out.push({ seller_id: null, vendedor: 'Rifinha', forma: 'pix', pagamentos: rifa.length,
        valor_recebido: Math.round(rifa.reduce((s, r) => s + (r.pago_valor ?? 0), 0) * 100) / 100, frete_repasse: 0,
        confirmado_por: quem.join(', ') || null })
    }
    const acoes = new Map<string, Doc<'arremate_vendas'>[]>()
    for (const x of await ctx.db.query('arremate_vendas').withIndex('por_data', (q) => q.eq('data', a.dia)).take(5000)) {
      acoes.set(x.criado_por ?? '', [...(acoes.get(x.criado_por ?? '') ?? []), x])
    }
    for (const [quem, xs] of acoes) {
      out.push({ seller_id: (quem || null) as Id<'profiles'> | null, vendedor: 'Ações no grupo', forma: null, pagamentos: xs.length,
        valor_recebido: soma(xs, (x) => x.valor), frete_repasse: 0, confirmado_por: (await nome(quem as Id<'profiles'>)) })
    }
    return out.sort((x, y) => x.vendedor.localeCompare(y.vendedor) || String(x.forma ?? '~').localeCompare(String(y.forma ?? '~')))
  },
})

// ───────────── metas ─────────────

export const progressoMetas = query({
  args: { soAtuais: v.optional(v.boolean()), agora: vAgora },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const hoje = diaSP(momento(a.agora))
    const metas = (await ctx.db.query('sales_goals').take(500)).filter((g) => g.ativo
      && (eu.role === 'admin' || !g.seller_id || g.seller_id === eu._id)
      && (a.soAtuais === false || (hoje >= g.inicio && hoje <= fimMeta(g))))
    const out = []
    for (const g of metas) {
      const realizado = await realizadoMeta(ctx, g)
      out.push({ ...saida(g), vendedor: g.seller_id ? (await ctx.db.get(g.seller_id))?.nome ?? 'Vendedor' : 'Loja (geral)', fim: fimMeta(g),
        realizado, pct: g.valor_meta ? Math.round(1000 * realizado / g.valor_meta) / 10 : 0 })
    }
    return out.sort((x, y) => y.inicio.localeCompare(x.inicio) || (x.seller_id ? 1 : 0) - (y.seller_id ? 1 : 0))
  },
})

export const salvarMeta = mutation({
  args: { id: v.optional(v.string()), seller_id: v.union(v.string(), v.null()), periodo: v.string(), metrica: v.string(), inicio: v.string(),
    valor_meta: v.number(), ativo: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    if (!['dia', 'semana', 'mes'].includes(a.periodo) || !['faturamento', 'quantidade'].includes(a.metrica)) throw new ConvexError('Meta inválida')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.inicio) || !(a.valor_meta > 0)) throw new ConvexError('Informe o início e o valor da meta')
    const campos = { seller_id: a.seller_id ? ctx.db.normalizeId('profiles', a.seller_id) : null, periodo: a.periodo, metrica: a.metrica,
      inicio: a.inicio, valor_meta: a.valor_meta, ativo: a.ativo ?? true, notificada_em: null }
    const gid = a.id ? ctx.db.normalizeId('sales_goals', a.id) : null
    if (gid) await ctx.db.patch(gid, campos)
    else await ctx.db.insert('sales_goals', { ...campos, created_at: agora() })
  },
})

export const excluirMeta = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const gid = ctx.db.normalizeId('sales_goals', a.id)
    if (gid) await ctx.db.patch(gid, { ativo: false })
  },
})
