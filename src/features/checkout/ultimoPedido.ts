import { useNavigate } from 'react-router-dom'
import { useCatalog } from '../../lib/store'
import type { CheckoutResult, ThankYouSummary } from './CheckoutForm'

const CHAVE = 'nexus-last-order'

/** Resumo do pedido que acabou de ser feito, para a tela de agradecimento (só nesta aba). */
export function lerUltimoPedido(codigo: string | undefined): ThankYouSummary | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(CHAVE) ?? 'null') as ThankYouSummary | null
    return r?.codigo === codigo ? r : null
  } catch { return null }
}

/** Depois de criar o pedido (site ou link do vendedor): guarda o resumo, atualiza o estoque e abre o agradecimento. */
export function useAoCriarPedido() {
  const { load } = useCatalog()
  const nav = useNavigate()
  return (r: CheckoutResult) => {
    sessionStorage.setItem(CHAVE, JSON.stringify(r.resumo))
    load()
    nav(`/pedido/${r.order.codigo}`, { replace: true })
  }
}
