/**
 * Rotinas automáticas (substituem expire_reservations, daily_summary_tick e housekeeping do pg_cron da v1).
 */
import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc } from './_generated/dataModel'
import { internalAction, internalMutation } from './_generated/server'
import { agora } from './lib/acesso'
import { avisar, config, dentroDoLimite, devolverEstoque, expediente, historico } from './lib/base'
import { brl, diaSP, horaSP, minutosUteisEntre, primeiroNome } from './lib/regras'
import { estaAberto, STATUS_ABERTOS } from './lib/pedido'
import { linhasVenda } from './lib/vendas'

/** O que precisa ser feito com um pedido neste momento (idempotente: recalculado dentro da transação do pedido). */
function acoesDe(o: Doc<'orders'>, exp: Awaited<ReturnType<typeof expediente>>, minLembrete: number, ms: number) {
  const iso = new Date(ms).toISOString(), em30 = new Date(ms + 30 * 60_000).toISOString()
  // 1) pedido do site que ninguém assumiu
  const lembrete = o.status === 'aguardando_atendimento' && !o.responsavel_id && !o.lembrete_assumir_em
    && minutosUteisEntre(exp, Date.parse(o.created_at), ms) >= minLembrete
  const aberto = estaAberto(o.status) && !!o.reservado_ate
  // 2) reserva vence em até 30 min (avisa uma vez)
  const aviso = aberto && !o.aviso_expiracao_em && o.reservado_ate! >= iso && o.reservado_ate! <= em30
  // 3) reserva vencida: devolve o estoque e marca "reserva expirada"
  const expirar = aberto && o.reservado_ate! < iso
  return { lembrete, aviso, expirar, iso }
}

/**
 * A cada minuto: acha os pedidos que precisam de lembrete, aviso de reserva vencendo ou expiração (estoque volta) e agenda UM
 * processamento por pedido. Cada pedido roda na sua própria transação: um pedido com dado ruim falha sozinho, sem impedir
 * que os outros expirem e liberem estoque (antes, uma linha ruim desfazia a rodada inteira, todo minuto).
 */
export const reservas = internalMutation({
  args: {},
  handler: async (ctx) => {
    const s = await config(ctx)
    const exp = await expediente(ctx, s)
    const ms = Date.now(), minLembrete = s.lembrete_assumir_min ?? 15
    const ids: Doc<'orders'>['_id'][] = []
    // pedidos abertos são poucos; o teto por status só evita uma varredura sem fim se algo sair do normal
    for (const st of STATUS_ABERTOS) {
      for (const o of await ctx.db.query('orders').withIndex('por_status', (q) => q.eq('status', st)).take(500)) {
        const a = acoesDe(o, exp, minLembrete, ms)
        if (a.lembrete || a.aviso || a.expirar) ids.push(o._id)
      }
    }
    for (const id of ids.slice(0, 200)) await ctx.scheduler.runAfter(0, internal.rotinas.processarPedido, { id })
    return ids.length
  },
})

/** Processa um pedido (lembrete / aviso / expiração). Se falhar, registra o erro e avisa o ADM (no máximo 1 vez por hora por pedido). */
export const processarPedido = internalAction({
  args: { id: v.id('orders') },
  handler: async (ctx, a): Promise<void> => {
    try {
      await ctx.runMutation(internal.rotinas.aplicarPedido, { id: a.id })
    } catch (e) {
      console.error('rotina de reservas: falha ao processar o pedido', a.id, e)
      await ctx.runMutation(internal.rotinas.registrarFalhaPedido, { id: a.id, erro: String((e as Error)?.message ?? e).slice(0, 300) })
    }
  },
})

export const aplicarPedido = internalMutation({
  args: { id: v.id('orders') },
  handler: async (ctx, args) => {
    const o = await ctx.db.get(args.id)
    if (!o) return
    const s = await config(ctx)
    const exp = await expediente(ctx, s)
    const a = acoesDe(o, exp, s.lembrete_assumir_min ?? 15, Date.now())
    if (a.lembrete) {
      await ctx.db.patch(o._id, { lembrete_assumir_em: a.iso })
      await avisar(ctx, { tipo: 'lembrete_assumir', titulo: `⏰ Pedido de ${primeiroNome(o.cliente_nome)} aguardando há ${s.lembrete_assumir_min ?? 15} min`,
        corpo: `Site · ${brl(o.total)} · toque para assumir`, url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id } })
    }
    if (a.aviso) {
      await ctx.db.patch(o._id, { aviso_expiracao_em: a.iso })
      const resp = o.responsavel_id ? await ctx.db.get(o.responsavel_id) : null
      const vence = horaSP(Date.parse(o.reservado_ate!))
      await avisar(ctx, { tipo: 'reserva_expirando', titulo: `⏳ Reserva expirando · ${primeiroNome(o.cliente_nome)}`,
        corpo: `${o.cliente_nome} · ${brl(o.total)} · vence às ${vence}${resp ? ' · responsável: ' + resp.nome : ''}`,
        url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id } })
      if (resp && resp.role !== 'admin') {
        await avisar(ctx, { tipo: 'reserva_expirando', titulo: `⏳ Reserva vence em 30 min · ${primeiroNome(o.cliente_nome)}`,
          corpo: `${o.cliente_nome} · ${brl(o.total)} · vence às ${vence}`, url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id },
          destinatario_id: resp._id })
      }
    }
    if (a.expirar) {
      await devolverEstoque(ctx, o._id, null)
      await ctx.db.patch(o._id, { status: 'reserva_expirada', updated_at: agora() })
      await historico(ctx, o._id, o.status, 'reserva_expirada', null, 'expirou automaticamente')
    }
  },
})

export const registrarFalhaPedido = internalMutation({
  args: { id: v.id('orders'), erro: v.string() },
  handler: async (ctx, a) => {
    const o = await ctx.db.get(a.id)
    // o cron roda todo minuto e tentaria de novo: o alerta sai no máximo 1 vez por hora por pedido
    if (!(await dentroDoLimite(ctx, 'falha-reserva:' + a.id, 1, 3600))) return
    await avisar(ctx, { tipo: 'alerta_rotina', titulo: '⚠️ Falha ao processar um pedido', urgente: true,
      corpo: `Pedido ${o?.codigo ?? ''}: ${a.erro}`, url: `/painel/pedidos?id=${a.id}`, payload: { order_id: a.id } })
  },
})

/** De hora em hora: a partir do horário configurado (padrão 21h), manda o resumo do dia uma vez. */
export const resumoDiario = internalMutation({
  args: {},
  handler: async (ctx) => {
    const s = await config(ctx)
    const hoje = diaSP(Date.now())
    if (Number(horaSP(Date.now()).slice(0, 2)) < s.resumo_diario_hora || s.resumo_enviado_em === hoje || !s._id) return
    const ls = await linhasVenda(ctx, hoje, hoje)
    const fat = ls.reduce((x, l) => x + l.receita, 0), lucro = ls.reduce((x, l) => x + l.receita - l.custo, 0)
    const pedidos = new Set(ls.filter((l) => l.order_id).map((l) => l.order_id)).size
    await avisar(ctx, { tipo: 'total_dia', titulo: '📊 Resumo de hoje', corpo: `${pedidos} pedido(s) pago(s) · ${brl(fat)} · lucro ${brl(lucro)}`, url: '/painel/relatorios' })
    await ctx.db.patch(s._id, { resumo_enviado_em: hoje })
  },
})

/** Uma vez por dia: apaga cotações, avisos, erros de frete e limites antigos. */
export const limpeza = internalMutation({
  args: {},
  handler: async (ctx) => {
    const ms = Date.now(), dias = (n: number) => new Date(ms - n * 86400_000).toISOString()
    for (const q of await ctx.db.query('shipping_quotes').withIndex('por_expira', (x) => x.lt('expira_em', dias(30))).collect()) {
      if ((q.valido_ate ?? q.expira_em) < dias(30)) await ctx.db.delete(q._id)
    }
    for (const u of await ctx.db.query('uber_cache').withIndex('por_expira', (x) => x.lt('expira_em', dias(1))).take(1000)) await ctx.db.delete(u._id)
    // em lotes por rodada (a rotina roda todo dia; uma mutation não pode apagar milhares de uma vez)
    for (const n of await ctx.db.query('notifications_outbox').withIndex('por_criacao', (x) => x.lt('created_at', dias(30))).take(500)) {
      if (n.enviado_em || n.erro) await ctx.db.delete(n._id)
    }
    for (const e of await ctx.db.query('shipping_errors').withIndex('por_criacao', (x) => x.lt('created_at', dias(90))).collect()) await ctx.db.delete(e._id)
    const limite = Math.floor(ms / 1000) - 2 * 86400
    for (const r of await ctx.db.query('rate_limits').withIndex('por_janela', (x) => x.lt('janela', limite)).take(1000)) await ctx.db.delete(r._id)
  },
})
