import { motion } from 'framer-motion'
import { Package } from 'lucide-react'
import { MotoIcon } from '../../components/BrandIcons'
import { brl } from '../../lib/format'
import type { ShippingResult } from '../../lib/types'

/**
 * Resultado da cotação de frete (tela inicial, produto e carrinho). Mostra só o meio de envio e o valor, quando existe
 * (Sedex: valor e prazo; motoboy e "a combinar": sem valor). Sem distância e sem botões: só a informação.
 */
export function ResultadoFrete({ r }: { r: ShippingResult }) {
  const sedex = r.modalidade === 'sedex' && r.sedex ? r.sedex : null
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl bg-white/[.04] p-3 ring-1 ring-white/10">
      {sedex ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-white"><Package className="size-5 text-cyan-300" aria-hidden="true" /> {sedex.servico}</p>
          <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-gold">{brl(sedex.valor)}</p>
          {sedex.prazo_dias > 0 && <p className="mt-0.5 text-sm text-white/75">Prazo: até {textoPrazo(sedex.prazo_dias)}</p>}
        </>
      ) : r.modalidade === 'motoboy' ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-emerald-100"><MotoIcon className="size-5 text-emerald-300" /> Entrega por motoboy</p>
          <p className="mt-1 text-sm text-white/70">Esse envio é cotado no WhatsApp com o vendedor.</p>
        </>
      ) : (
        <p className="font-semibold text-amber-100">Frete a combinar com você</p>
      )}
    </motion.div>
  )
}

/** "1 dia útil" / "3 dias úteis" (prazo da transportadora; 0 ou vazio = não mostra). */
export const textoPrazo = (d: number) => `${d} ${d === 1 ? 'dia útil' : 'dias úteis'}`
