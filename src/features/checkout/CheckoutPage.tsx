import { Link, useNavigate } from 'react-router-dom'
import { useCart, useCatalog } from '../../lib/store'
import { Empty, Spinner } from '../../components/ui'
import { CheckoutForm, type CheckoutResult } from './CheckoutForm'
import { lerCepCotado } from '../../lib/cepCotado'

export const LAST_ORDER_KEY = 'nexus-last-order'

/** Guarda o resumo para a tela de agradecimento (o site não abre mais o WhatsApp). */
export function saveLastOrder(r: CheckoutResult) {
  sessionStorage.setItem(LAST_ORDER_KEY, JSON.stringify(r.resumo))
}

export function CheckoutPage() {
  const { lines, clear } = useCart()
  const { loaded, load } = useCatalog()
  const nav = useNavigate()
  if (!loaded) return <Spinner />
  if (!lines.length) return <Empty title="Carrinho vazio"><Link to="/" className="text-cyan-300 underline">Ver produtos</Link></Empty>

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-4 font-display text-2xl">Finalizar pedido</h1>
      <CheckoutForm
        lines={lines}
        mode="site"
        cep={lerCepCotado()}
        onCreated={(r) => {
          saveLastOrder(r)
          clear()
          load()
          nav(`/pedido/${r.order.codigo}`, { replace: true })
        }}
      />
    </div>
  )
}
