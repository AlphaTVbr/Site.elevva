// Envia Web Push da fila notifications_outbox. Chamada pelo pg_cron a cada minuto.
//  • destinatario_id preenchido → só para essa pessoa (ex.: "Novo pedido para você")
//  • senão → todas as ADMs ativas, menos excluir_id (quem já recebeu a versão "para você")
//  • urgente → a notificação fica na tela até ser tocada
//  • enviar_apos → só envia a partir desse horário (silêncio fora do horário comercial)
// Chaves (VAPID e cron_secret) no Vault, lidas via public.push_config() com a service role.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: vault } = await db.rpc('push_config')
  const cfg = (vault ?? {}) as Record<string, string>
  const secret = Deno.env.get('CRON_SECRET') ?? cfg.cron_secret
  if (!secret || req.headers.get('x-cron-secret') !== secret) return new Response('forbidden', { status: 403 })

  const pub = Deno.env.get('VAPID_PUBLIC_KEY') ?? cfg.vapid_public_key
  const priv = Deno.env.get('VAPID_PRIVATE_KEY') ?? cfg.vapid_private_key
  const subject = Deno.env.get('VAPID_SUBJECT') ?? cfg.vapid_subject ?? 'https://elevvapharma.shop'
  if (!pub || !priv) return new Response('chaves VAPID ausentes', { status: 500 })
  webpush.setVapidDetails(subject, pub, priv)

  const agora = new Date().toISOString()
  const { data: queue } = await db.from('notifications_outbox').select('*').is('enviado_em', null)
    .or(`enviar_apos.is.null,enviar_apos.lte.${agora}`).order('id').limit(50)
  if (!queue?.length) return new Response('vazio')

  const { data: admins } = await db.from('profiles').select('id, ausente').eq('role', 'admin').eq('ativo', true).is('removido_em', null)
  const adminIds = (admins ?? []).map((a) => a.id)
  const offIds = new Set((admins ?? []).filter((a) => a.ausente).map((a) => a.id))
  const extra = queue.map((n) => n.destinatario_id).filter(Boolean)
  const { data: subs } = await db.from('push_subscriptions').select('*').in('user_id', [...new Set([...adminIds, ...extra])])

  for (const n of queue) {
    // Para todas as ADMs: quem está "Off" não recebe os avisos de rotina. Urgente vai para todas.
    // Se todas estiverem Off (ou sem push), manda para todas: nenhum pedido fica sem aviso.
    const todas = (subs ?? []).filter((s) => adminIds.includes(s.user_id) && s.user_id !== n.excluir_id)
    const online = todas.filter((s) => !offIds.has(s.user_id))
    const alvo = n.destinatario_id
      ? (subs ?? []).filter((s) => s.user_id === n.destinatario_id)
      : (n.urgente || !online.length ? todas : online)
    let erro: string | null = alvo.length ? null : (n.destinatario_id ? 'destinatário sem push ativo' : 'nenhum ADM com push ativo')
    for (const s of alvo) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: n.titulo, body: n.corpo, url: n.url, tag: `${n.tipo}-${n.id}`, urgente: !!n.urgente }),
          { urgency: n.urgente ? 'high' : 'normal', TTL: 60 * 60 * 24 },
        )
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subscriptions').delete().eq('id', s.id)
        else erro = String(e?.body ?? e)
      }
    }
    await db.from('notifications_outbox').update({ enviado_em: new Date().toISOString(), erro }).eq('id', n.id)
  }
  return new Response(`enviadas ${queue.length}`)
})
