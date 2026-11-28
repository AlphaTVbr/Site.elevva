/**
 * Linhas de venda (equivalente à visão v_sales_lines da v1): base de relatórios, caixa e metas.
 * Regras: só pedidos PAGOS, pela DATA DO PAGAMENTO (São Paulo); receita já com o desconto do ADM; frete nunca entra.
 * Inclui as vendas das ações no grupo (arremates), pela data da ação.
 */
import { ConvexError } from 'convex/values'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { avisar } from './base'
import { brl, diaSP, estaPago, somarDias } from './regras'

type Ctx = QueryCtx | MutationCtx
export type Linha = {
  order_id: Id<'orders'> | null; seller_id: Id<'profiles'> | null; pago_em: string; dia: string; pago_forma: string | null
  pago_valor: number | null; product_id: Id<'products'> | null; nome: string; qtd: number; receita: number; custo: number
  origem: 'pedido' | 'acao'; canal: string | null; pedido?: Doc<'orders'>
}
const r2 = (n: number) => Math.round(n * 100) / 100

/** Tetos de leitura de um relatório (ver linhasVenda). 3000 pedidos x ~3 itens + o resto cabem folgados no limite do Convex. */
export const LIMITE_PEDIDOS_RELATORIO = 3000
export const LIMITE_ACOES_RELATORIO = 6000

/** Início (inclusive) e fim (exclusive) em ISO de um intervalo de dias de São Paulo. */
export const limitesISO = (de: string, ate: string) => [de + 'T03:00:00.000Z', somarDias(ate, 1) + 'T03:00:00.000Z'] as const

export async function linhasVenda(ctx: Ctx, de: string, ate: string, vendedor?: Id<'profiles'> | null): Promise<Linha[]> {
  const [ini, fim] = limitesISO(de, ate)
  const out: Linha[] = []
  // Cada pedido pago custa 1 leitura + as dos itens, e o Convex lê no máximo 16.384 documentos por consulta. Em vez de estourar
  // (ou de cortar o relatório em silêncio e mostrar números errados), recusa com uma mensagem clara.
  const pedidos = await ctx.db.query('orders').withIndex('por_pago_em', (q) => q.gte('pago_em', ini).lt('pago_em', fim)).take(LIMITE_PEDIDOS_RELATORIO + 1)
  if (pedidos.length > LIMITE_PEDIDOS_RELATORIO) throw new ConvexError(`Período grande demais para este relatório (mais de ${LIMITE_PEDIDOS_RELATORIO} pedidos pagos). Escolha um intervalo menor.`)
  for (const o of pedidos) {
    if (!estaPago(o.status) || !o.pago_em) continue
    if (vendedor && o.seller_id !== vendedor) continue
    const itens = await ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', o._id)).collect()
    for (const it of itens) {
      out.push({
        order_id: o._id, seller_id: o.seller_id ?? null, pago_em: o.pago_em, dia: diaSP(Date.parse(o.pago_em)), pago_forma: o.pago_forma ?? null,
        pago_valor: o.pago_valor ?? null, product_id: it.product_id ?? null, nome: it.nome, qtd: it.qtd,
        receita: r2((it.preco_total ?? it.preco_unit * it.qtd) * (1 - o.desconto_pct / 100)), custo: r2((it.custo_unit ?? 0) * it.qtd),
        origem: 'pedido', canal: o.canal, pedido: o,
      })
    }
  }
  const acoes = await ctx.db.query('arremate_vendas').withIndex('por_data', (q) => q.gte('data', de).lte('data', ate)).take(LIMITE_ACOES_RELATORIO + 1)
  if (acoes.length > LIMITE_ACOES_RELATORIO) throw new ConvexError(`Período grande demais para este relatório (mais de ${LIMITE_ACOES_RELATORIO} vendas de ações). Escolha um intervalo menor.`)
  const custos = new Map<string, number>()
  for (const v of acoes) {
    if (vendedor && v.criado_por !== vendedor) continue
    let custo = 0
    if (v.product_id) {
      if (!custos.has(v.product_id)) {
        custos.set(v.product_id, (await ctx.db.query('product_costs').withIndex('por_produto', (q) => q.eq('product_id', v.product_id!)).first())?.custo ?? 0)
      }
      custo = custos.get(v.product_id)!
    }
    out.push({
      order_id: null, seller_id: v.criado_por ?? null, pago_em: v.created_at, dia: v.data, pago_forma: null, pago_valor: v.valor,
      product_id: v.product_id ?? null, nome: v.produto_nome?.trim() || 'Ação (sem produto)', qtd: v.qtd, receita: r2(v.valor),
      custo: r2(custo * v.qtd), origem: 'acao', canal: null,
    })
  }
  return out
}

// ───────────── metas ─────────────

export function fimMeta(g: Pick<Doc<'sales_goals'>, 'periodo' | 'inicio'>) {
  if (g.periodo === 'dia') return g.inicio
  if (g.periodo === 'semana') return somarDias(g.inicio, 6)
  const [a, m] = g.inicio.split('-').map(Number)
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)   // último dia do mês
}

export async function realizadoMeta(ctx: Ctx, g: Doc<'sales_goals'>) {
  const linhas = await linhasVenda(ctx, g.inicio, fimMeta(g), g.seller_id ?? null)
  return r2(linhas.reduce((s, l) => s + (g.metrica === 'quantidade' ? l.qtd : l.receita), 0))
}

/** "Meta batida" (uma vez por meta): roda depois de cada pagamento confirmado / venda de ação. */
export async function verificarMetas(ctx: MutationCtx) {
  const hoje = diaSP(Date.now())
  for (const g of await ctx.db.query('sales_goals').take(500)) {
    if (!g.ativo || g.notificada_em || hoje < g.inicio || hoje > fimMeta(g)) continue
    let v: number
    // uma meta cujo período ficou grande demais para calcular não pode impedir as outras de serem verificadas
    try { v = await realizadoMeta(ctx, g) } catch (e) { console.error('metas: não consegui calcular a meta', g._id, e); continue }
    if (v < g.valor_meta) continue
    await ctx.db.patch(g._id, { notificada_em: new Date().toISOString() })
    const quem = g.seller_id ? (await ctx.db.get(g.seller_id))?.nome ?? 'Vendedor' : 'Loja'
    const fmt = (x: number) => (g.metrica === 'quantidade' ? `${Math.round(x)} itens` : brl(x))
    await avisar(ctx, { tipo: 'meta_batida', titulo: '🏆 Meta batida!', corpo: `${quem} · meta ${g.periodo} de ${fmt(g.valor_meta)} · realizado ${fmt(v)}`,
      url: '/painel/metas', payload: { goal_id: g._id } })
  }
}
