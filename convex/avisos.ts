'use node'
/**
 * Envia os avisos push da fila (notifications_outbox) — substitui a Edge Function notify-admins.
 *  • destinatario_id → só essa pessoa; senão → todas as ADMs ativas, menos excluir_id
 *  • ADM "ausente" não recebe os avisos de rotina; urgente vai para todas; se ninguém estiver disponível, vai para todas
 *  • enviar_apos → só a partir desse horário
 * Disparo: logo que o aviso entra na fila (scheduler) e, como reserva, a cada minuto (crons.ts).
 * Variáveis de ambiente no Convex: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (ex.: mailto:contato@seudominio)
 */
import * as webpush from 'web-push'
import { internalAction } from './_generated/server'
import { internal } from './_generated/api'

type Lote = {
  lote: { id: string; tipo: string; titulo: string; corpo: string; url: string | null; urgente: boolean; destinatario_id: string | null; excluir_id: string | null }[]
  admins: { id: string; ausente: boolean }[]
  inscricoes: { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }[]
}

export const enviar = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY
    if (!pub || !priv) return 'chaves VAPID ausentes'
    webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? 'mailto:contato@elevvapharma.shop', pub, priv)

    const { lote, admins, inscricoes }: Lote = await ctx.runMutation(internal.avisosFila.reservarLote, {})
    if (!lote.length) return 'vazio'
    const adminIds = new Set(admins.map((x) => x.id))
    const ausentes = new Set(admins.filter((x) => x.ausente).map((x) => x.id))
    for (const n of lote) {
      const todas = inscricoes.filter((s) => adminIds.has(s.user_id) && s.user_id !== n.excluir_id)
      const disponiveis = todas.filter((s) => !ausentes.has(s.user_id))
      const alvo = n.destinatario_id ? inscricoes.filter((s) => s.user_id === n.destinatario_id) : n.urgente || !disponiveis.length ? todas : disponiveis
      let erro: string | null = alvo.length ? null : n.destinatario_id ? 'destinatário sem push ativo' : 'nenhum ADM com push ativo'
      let entregues = 0, passageira = false
      for (const s of alvo) {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: n.titulo, body: n.corpo, url: n.url, tag: `${n.tipo}-${n.id}`, urgente: n.urgente }),
            { urgency: n.urgente ? 'high' : 'normal', TTL: 60 * 60 * 24 },
          )
          entregues++
        } catch (e: any) {
          if (e?.statusCode === 404 || e?.statusCode === 410) await ctx.runMutation(internal.avisosFila.removerInscricao, { id: s.id })
          else { erro = String(e?.body ?? e).slice(0, 500); passageira = true }
        }
      }
      // falha passageira (rede, serviço de push fora) sem nenhuma entrega: volta para a fila em vez de se perder
      if (erro) await ctx.runMutation(internal.avisosFila.registrarErro, { id: n.id, erro, reenfileirar: passageira && entregues === 0 })
    }
    return `enviadas ${lote.length}`
  },
})
