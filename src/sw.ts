/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { clientsClaim } from 'workbox-core'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: any }

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// SPA: /login e /painel/* abrem painel.html (app "Elevva Painel"); o resto abre index.html (loja).
// Rede primeiro: com internet o cliente sempre recebe a versão mais nova do site. Antes a página guardada no
// aparelho abria primeiro, e quem tinha uma versão antiga (sem /rifinha, por exemplo) caía na loja.
// Sem internet (ou rede muito lenta), usa a página guardada: o site continua abrindo offline.
const PANEL = [/^\/login(\/|$)/, /^\/painel(\/|$)/]
const redePrimeiro = (pagina: string) => async ({ request }: { request: Request }) => {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 4000)
    const r = await fetch(request, { signal: ctrl.signal })
    clearTimeout(t)
    if (r.ok) return r
  } catch { /* sem rede: usa a página guardada */ }
  return (await matchPrecache(pagina)) ?? Response.error()
}
registerRoute(new NavigationRoute(redePrimeiro('painel.html'), { allowlist: PANEL }))
registerRoute(new NavigationRoute(redePrimeiro('index.html'), { denylist: PANEL }))

// ---------- Push (somente ADM com o PWA instalado) ----------
self.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; url?: string; tag?: string; urgente?: boolean } = {}
  try { data = event.data?.json() ?? {} } catch { data = { body: event.data?.text() } }
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Elevva', {
      body: data.body ?? '',
      icon: '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      tag: data.tag,
      // urgente (pedido sem responsável): fica na tela até alguém tocar
      requireInteraction: !!data.urgente,
      ...(data.urgente ? { vibrate: [300, 120, 300, 120, 600] } : {}),
      data: { url: data.url ?? '/painel/dashboard' },
    } as NotificationOptions),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // só abre páginas do próprio site (um push com link externo cai no painel)
  let url = '/painel/dashboard'
  try {
    const u = new URL(String(event.notification.data?.url ?? ''), self.location.origin)
    if (u.origin === self.location.origin) url = u.pathname + u.search + u.hash
  } catch { /* mantém o padrão */ }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) { (w as WindowClient).navigate(url); return (w as WindowClient).focus() }
      }
      return self.clients.openWindow(url)
    }),
  )
})
