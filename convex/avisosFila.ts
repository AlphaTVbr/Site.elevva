/** Fila de avisos push: reserva atômica do lote (nada sai duplicado), erros e limpeza de inscrições mortas. */
import { v } from 'convex/values'
import { internalMutation } from './_generated/server'
import type { Doc } from './_generated/dataModel'

/** Marca até 50 avisos pendentes como enviados (reserva) e devolve o necessário para enviar. */
export const reservarLote = internalMutation({
  args: {},
  handler: async (ctx) => {
    const agora = new Date().toISOString()
    // percorre todos os pendentes (mais antigos primeiro): avisos agendados para depois não podem travar os que já venceram
    const pendentes: Doc<'notifications_outbox'>[] = []
    for await (const n of ctx.db.query('notifications_outbox').withIndex('por_pendente', (q) => q.eq('enviado_em', null))) {
      if (!n.enviar_apos || n.enviar_apos <= agora) pendentes.push(n)
      if (pendentes.length >= 50) break
    }
    for (const n of pendentes) await ctx.db.patch(n._id, { enviado_em: agora })
    if (!pendentes.length) return { lote: [], admins: [], inscricoes: [] }
    const admins = (await ctx.db.query('profiles').collect()).filter((p) => p.role === 'admin' && p.ativo && !p.removido_em)
    const inscricoes = (await ctx.db.query('push_subscriptions').collect())
    return {
      lote: pendentes.map((n) => ({ id: n._id as string, tipo: n.tipo, titulo: n.titulo, corpo: n.corpo, url: n.url ?? null, urgente: n.urgente,
        destinatario_id: (n.destinatario_id ?? null) as string | null, excluir_id: (n.excluir_id ?? null) as string | null })),
      admins: admins.map((p) => ({ id: p._id as string, ausente: p.ausente })),
      inscricoes: inscricoes.map((s) => ({ id: s._id as string, user_id: s.user_id as string, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth })),
    }
  },
})

export const registrarErro = internalMutation({
  args: { id: v.string(), erro: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('notifications_outbox', a.id)
    if (id) await ctx.db.patch(id, { erro: a.erro })
  },
})

export const removerInscricao = internalMutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('push_subscriptions', a.id)
    if (id && (await ctx.db.get(id))) await ctx.db.delete(id)
  },
})
