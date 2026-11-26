/**
 * Rotinas automáticas (substituem expire_reservations, daily_summary_tick e housekeeping do pg_cron da v1).
 */
import { internalMutation } from './_generated/server'
import { agora } from './lib/acesso'
import { avisar, config, devolverEstoque, expediente } from './lib/base'
import { brl, diaSP, horaSP, minutosUteisEntre, primeiroNome, STATUS_ABERTOS } from './lib/regras'
import { linhasVenda } from './lib/vendas'

/** A cada minuto: lembrete de pedido sem dono, aviso de reserva vencendo e expiração das reservas (estoque volta). */
export const reservas = internalMutation({
  args: {},
  handler: async (ctx) => {
    const s = await config(ctx)
    const exp = await expediente(ctx, s)
    const ms = Date.now(), iso = new Date(ms).toISOString(), em30 = new Date(ms + 30 * 60_000).toISOString()
    const minLembrete = s.lembrete_assumir_min ?? 15

    // 1) pedido do site que ninguém assumiu
    for (const o of await ctx.db.query('orders').withIndex('por_status', (q) => q.eq('status', 'aguardando_atendimento')).collect()) {
      if (o.responsavel_id || o.lembrete_assumir_em) continue
      if (minutosUteisEntre(exp, Date.parse(o.created_at), ms) < minLembrete) continue
      await ctx.db.patch(o._id, { lembrete_assumir_em: iso })
      await avisar(ctx, { tipo: 'lembrete_assumir', titulo: `⏰ Pedido de ${primeiroNome(o.cliente_nome)} aguardando há ${minLembrete} min`,
        corpo: `Site · ${brl(o.total)} · toque para assumir`, url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id } })
    }

    let expiradas = 0
    for (const st of STATUS_ABERTOS) {
      for (const o of await ctx.db.query('orders').withIndex('por_status', (q) => q.eq('status', st)).collect()) {
        if (!o.reservado_ate) continue
        // 2) reserva vence em até 30 min (avisa uma vez)
        if (!o.aviso_expiracao_em && o.reservado_ate >= iso && o.reservado_ate <= em30) {
          await ctx.db.patch(o._id, { aviso_expiracao_em: iso })
          const resp = o.responsavel_id ? await ctx.db.get(o.responsavel_id) : null
          const vence = horaSP(Date.parse(o.reservado_ate))
          await avisar(ctx, { tipo: 'reserva_expirando', titulo: `⏳ Reserva expirando · ${primeiroNome(o.cliente_nome)}`,
            corpo: `${o.cliente_nome} · ${brl(o.total)} · vence às ${vence}${resp ? ' · responsável: ' + resp.nome : ''}`,
            url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id } })
          if (resp && resp.role !== 'admin') {
            await avisar(ctx, { tipo: 'reserva_expirando', titulo: `⏳ Reserva vence em 30 min · ${primeiroNome(o.cliente_nome)}`,
              corpo: `${o.cliente_nome} · ${brl(o.total)} · vence às ${vence}`, url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id },
              destinatario_id: resp._id })
          }
        }
        // 3) reserva vencida: devolve o estoque e marca "reserva expirada"
        if (o.reservado_ate < iso) {
          await devolverEstoque(ctx, o._id, null)
          await ctx.db.patch(o._id, { status: 'reserva_expirada', updated_at: agora() })
          await ctx.db.insert('order_status_history', { order_id: o._id, de: o.status, para: 'reserva_expirada', user_id: null,
            nota: 'expirou automaticamente', created_at: agora() })
          expiradas++
        }
      }
    }
    return expiradas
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
    // em lotes por rodada (a rotina roda todo dia; uma mutation não pode apagar milhares de uma vez)
    for (const n of await ctx.db.query('notifications_outbox').withIndex('por_criacao', (x) => x.lt('created_at', dias(30))).take(500)) {
      if (n.enviado_em || n.erro) await ctx.db.delete(n._id)
    }
    for (const e of await ctx.db.query('shipping_errors').withIndex('por_criacao', (x) => x.lt('created_at', dias(90))).collect()) await ctx.db.delete(e._id)
    const limite = Math.floor(ms / 1000) - 2 * 86400
    for (const r of await ctx.db.query('rate_limits').withIndex('por_janela', (x) => x.lt('janela', limite)).take(1000)) await ctx.db.delete(r._id)
  },
})
