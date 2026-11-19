import { Truck } from 'lucide-react'
import { CalcularFrete } from './CalcularFrete'

/** "Calcular frete" do produto (página e janela rápida): cota a quantidade escolhida deste produto, sem montar pedido. */
export function FreteProduto({ productId, qtd }: { productId: string; qtd: number }) {
  const n = Math.max(1, qtd)
  return (
    <section aria-label="Calcular frete" className="rounded-2xl bg-white/[.03] p-3.5 ring-1 ring-white/10">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-white/90"><Truck className="size-4 text-[#ffd977]" aria-hidden="true" /> Calcular frete</p>
      <CalcularFrete linha rotulo="Digite o seu CEP" itens={[{ product_id: productId, qtd: n }]}
        nota={`Valor para ${n} ${n === 1 ? 'unidade' : 'unidades'} deste produto. Pode mudar conforme os itens do pedido.`} />
    </section>
  )
}
