import { motion } from 'framer-motion'
import { ArrowRight, Package } from 'lucide-react'
import { MotoIcon } from '../../components/BrandIcons'
import { brl } from '../../lib/format'
import type { ShippingResult } from '../../lib/types'

/**
 * Resultado da cotação de frete da tela inicial. Mostra só o meio de envio e o valor, quando existe
 * (Sedex: valor; motoboy e "a combinar": sem valor). Sem distância e sem prazo. Em seguida, convida a continuar comprando.
 */
export function ResultadoFrete({ r, base, temCarrinho, onEscolher, onFinalizar }: {
  r: ShippingResult; base: 'carrinho' | 'unidade'; temCarrinho: boolean
  /** leva à lista de produtos da própria tela inicial */
  onEscolher: () => void
  /** leva ao carrinho (só aparece quando há itens) */
  onFinalizar: () => void
}) {
  const sedex = r.modalidade === 'sedex' && r.sedex ? r.sedex : null
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl bg-white/[.04] p-3 ring-1 ring-white/10">
      {sedex ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-white"><Package className="size-5 text-cyan-300" aria-hidden="true" /> {sedex.servico}</p>
          <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-gold">{brl(sedex.valor)}</p>
          {base === 'unidade' && <p className="mt-1 text-xs text-white/50">Valor para 1 produto. Pode mudar conforme os itens do pedido.</p>}
        </>
      ) : r.modalidade === 'motoboy' ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-emerald-100"><MotoIcon className="size-5 text-emerald-300" /> Entrega por motoboy</p>
          <p className="mt-1 text-sm text-white/70">Esse envio é cotado no WhatsApp com o vendedor.</p>
        </>
      ) : (
        <p className="font-semibold text-amber-100">Frete a combinar com você</p>
      )}

      <div className="mt-3 border-t border-white/10 pt-3">
        {temCarrinho ? (
          <>
            <p className="text-sm font-medium text-white/90">Seu carrinho está esperando. Que tal finalizar o pedido agora?</p>
            <button type="button" onClick={onFinalizar}
              className="btn-neon mt-2.5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold">
              Finalizar pedido <ArrowRight className="size-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={onEscolher} className="mt-1 w-full rounded-lg py-2 text-sm text-cyan-200 underline-offset-4 hover:underline">Continuar escolhendo</button>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-white/90">Gostou? Que tal escolher seus produtos agora?</p>
            <button type="button" onClick={onEscolher}
              className="btn-neon mt-2.5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold">
              Escolher produtos <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </motion.div>
  )
}
