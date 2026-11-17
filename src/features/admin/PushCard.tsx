import { Bell, BellOff, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, isDemo } from '../../lib/api'
import { Button, Card, toast } from '../../components/ui'

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

function b64ToBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as any).standalone === true

/** Push só para ADM e só no PWA instalado na tela inicial. */
export function PushCard({ compact }: { compact?: boolean }) {
  const [state, setState] = useState<
    'checking' | 'on' | 'off' | 'unsupported' | 'not-installed' | 'denied'
  >('checking')

  useEffect(() => {
    ;(async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        return setState(isStandalone() ? 'unsupported' : 'not-installed')
      }
      if (!isStandalone()) return setState('not-installed')
      if (Notification.permission === 'denied') return setState('denied')

      const reg = await navigator.serviceWorker.ready
      setState((await reg.pushManager.getSubscription()) ? 'on' : 'off')
    })()
  }, [])

  async function enable() {
    try {
      if (isDemo) {
        throw new Error('Push precisa do Supabase configurado (não funciona no modo demonstração)')
      }
      if (!VAPID) throw new Error('Falta VITE_VAPID_PUBLIC_KEY no .env')

      const perm = await Notification.requestPermission()
      if (perm !== 'granted') {
        setState('denied')
        return
      }

      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToBytes(VAPID),
      })
      await api.savePushSubscription(sub.toJSON())
      setState('on')
      toast.ok('Notificações ativadas neste aparelho')
    } catch (error) {
      toast.err(error)
    }
  }

  if (state === 'checking' || (compact && state === 'on')) return null

  return (
    <Card className="flex items-center gap-3">
      {state === 'on' ? (
        <Bell className="size-6 text-emerald-300" />
      ) : state === 'not-installed' ? (
        <Smartphone className="size-6 text-cyan-300" />
      ) : (
        <BellOff className="size-6 text-amber-300" />
      )}

      <div className="flex-1 text-sm">
        {state === 'on' && 'Notificações ativas neste aparelho.'}
        {state === 'off' && 'Ative as notificações de vendas neste aparelho.'}
        {state === 'denied' && 'Notificações bloqueadas. Libere nas configurações do aparelho.'}
        {state === 'unsupported' && 'Este navegador não suporta push.'}
        {state === 'not-installed' && (
          <>
            Para receber notificações, <b>instale o app na tela inicial</b>: no iPhone,
            Safari › Compartilhar › “Adicionar à Tela de Início”. No Android, menu ›
            “Instalar app”. Depois abra pelo ícone.
          </>
        )}
      </div>

      {state === 'off' && (
        <Button size="sm" onClick={enable}>
          Ativar
        </Button>
      )}
    </Card>
  )
}
