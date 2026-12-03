import { Link } from 'react-router-dom'
import { useCart, useCatalog } from '../../lib/store'
import { Empty, Spinner } from '../../components/ui'
import { CheckoutForm } from './CheckoutForm'
import { useAoCriarPedido } from './ultimoPedido'
import { lerCepCotado } from '../../lib/cepCotado'

export function CheckoutPage() {
  const { lines, clear } = useCart()
  const { loaded } = useCatalog()
  const aoCriar = useAoCriarPedido()
  if (!loaded) return <Spinner />
  if (!lines.length) return <Empty title="Carrinho vazio"><Link to="/" className="text-cyan-300 underline">Ver produtos</Link></Empty>

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-4 font-display text-2xl">Finalizar pedido</h1>
      <CheckoutForm
        lines={lines}
        mode="site"
        cep={lerCepCotado()}
        onCreated={(r) => { clear(); aoCriar(r) }}
      />
    </div>
  )
}
