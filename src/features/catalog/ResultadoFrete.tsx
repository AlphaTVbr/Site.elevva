import { motion } from 'framer-motion'
import { Package } from 'lucide-react'
import { MotoIcon } from '../../components/BrandIcons'
import { brl } from '../../lib/format'
import type { ShippingResult } from '../../lib/types'

/**
 * Resultado da cotação de frete (tela inicial, produto e carrinho). Mostra só o meio de envio e o valor, quando existe
 * (Sedex: valor; motoboy e "a combinar": sem valor). Sem distância, sem prazo e sem botões: só a informação.
 * `nota`: aviso opcional abaixo do valor do Sedex (ex.: "Valor para 1 produto…").
 */
export function ResultadoFrete({ r, nota }: { r: ShippingResult; nota?: string | null }) {
  const sedex = r.modalidade === 'sedex' && r.sedex ? r.sedex : null
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl bg-white/[.04] p-3 ring-1 ring-white/10">
      {sedex ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-white"><Package className="size-5 text-cyan-300" aria-hidden="true" /> {sedex.servico}</p>
          <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-gold">{brl(sedex.valor)}</p>
          {nota && <p className="mt-1 text-xs text-white/50">{nota}</p>}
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
