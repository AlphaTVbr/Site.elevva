/** Fila de avisos push: reserva atômica do lote (nada sai duplicado), erros e limpeza de inscrições mortas. */
import { v } from 'convex/values'
import { internalMutation } from './_generated/server'
import type { Doc } from './_generated/dataModel'
import { perfilAtivo } from './lib/acesso'

/** Prazo da reserva de um aviso "em envio": passou disso sem concluir (a execução caiu), outra execução assume. */
const PRAZO_RESERVA_MS = 5 * 60_000

/**
 * RESERVA até 50 avisos pendentes (reservado_em) e devolve o necessário para enviar. O aviso só vira "enviado" depois da
 * tentativa (concluirAviso); se a execução cair no meio, a reserva vence e o aviso volta a ser enviado, em vez de se perder.
 */
export const reservarLote = internalMutation({
  args: {},
  handler: async (ctx) => {
    const agora = new Date().toISOString()
    const vencida = new Date(Date.now() - PRAZO_RESERVA_MS).toISOString()
    // percorre todos os pendentes (mais antigos primeiro): avisos agendados para depois não podem travar os que já venceram
    const pendentes: Doc<'notifications_outbox'>[] = []
    for await (const n of ctx.db.query('notifications_outbox').withIndex('por_pendente', (q) => q.eq('enviado_em', null))) {
      if (n.enviar_apos && n.enviar_apos > agora) continue
      if (n.reservado_em && n.reservado_em > vencida) continue   // outra execução está enviando este
      pendentes.push(n)
      if (pendentes.length >= 50) break
    }
    for (const n of pendentes) await ctx.db.patch(n._id, { reservado_em: agora })
    if (!pendentes.length) return { lote: [], admins: [], inscricoes: [] }
    const admins = (await ctx.db.query('profiles').collect()).filter((p) => p.role === 'admin' && perfilAtivo(p))
    const inscricoes = (await ctx.db.query('push_subscriptions').collect())
    return {
      lote: pendentes.map((n) => ({ id: n._id as string, tipo: n.tipo, titulo: n.titulo, corpo: n.corpo, url: n.url ?? null, urgente: n.urgente,
        destinatario_id: (n.destinatario_id ?? null) as string | null, excluir_id: (n.excluir_id ?? null) as string | null })),
      admins: admins.map((p) => ({ id: p._id as string, ausente: p.ausente })),
      inscricoes: inscricoes.map((s) => ({ id: s._id as string, user_id: s.user_id as string, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth })),
    }
  },
})

/** Conclui o aviso (enviado ou com erro definitivo). `erro` fica registrado para o painel e para a limpeza. */
export const concluirAviso = internalMutation({
  args: { id: v.string(), erro: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('notifications_outbox', a.id)
    if (!id || !(await ctx.db.get(id))) return
    await ctx.db.patch(id, { enviado_em: new Date().toISOString(), erro: a.erro ?? null })
  },
})

/** Falha PASSAGEIRA (rede, serviço de push fora) sem nenhuma entrega: devolve o aviso à fila, até 3 tentativas; depois encerra com o erro. */
export const registrarErro = internalMutation({
  args: { id: v.string(), erro: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('notifications_outbox', a.id)
    if (!id) return
    const n = await ctx.db.get(id)
    if (!n) return
    const tentativas = (n.tentativas ?? 0) + 1
    if (tentativas < 3) await ctx.db.patch(id, { reservado_em: null, tentativas, erro: a.erro })
    else await ctx.db.patch(id, { enviado_em: new Date().toISOString(), tentativas, erro: a.erro })
  },
})

export const removerInscricao = internalMutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('push_subscriptions', a.id)
    if (id && (await ctx.db.get(id))) await ctx.db.delete(id)
  },
})
