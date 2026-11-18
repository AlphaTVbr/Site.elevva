import { motion } from 'framer-motion'
import { Package } from 'lucide-react'
import { MotoIcon, WhatsAppIcon } from '../../components/BrandIcons'
import { brl, maskCep } from '../../lib/format'
import type { ShippingResult } from '../../lib/types'

/** Resultado da cotação de frete da tela inicial: Sedex (valor e prazo), motoboy (valor combinado no WhatsApp) ou "a combinar". */
export function ResultadoFrete({ cep, r, base, linkZap }: { cep: string; r: ShippingResult; base: 'carrinho' | 'unidade'; linkZap: string | null }) {
  const sedex = r.modalidade === 'sedex' && r.sedex ? r.sedex : null
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl bg-white/[.04] p-3 ring-1 ring-white/10">
      {sedex ? (
        <>
          <p className="flex items-center gap-2 text-sm text-white/65"><Package className="size-4 text-cyan-300" aria-hidden="true" /> {sedex.servico} para {maskCep(cep)}</p>
          <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-gold">{brl(sedex.valor)}</p>
          {sedex.prazo_dias > 0 && (
            <p className="text-sm text-white/70">Chega em até <b className="text-white">{sedex.prazo_dias} {sedex.prazo_dias === 1 ? 'dia útil' : 'dias úteis'}</b> após o envio.</p>
          )}
          <p className="mt-2 text-xs leading-relaxed text-white/50">
            {base === 'carrinho' ? 'Calculado com os itens do seu carrinho.' : 'Valor estimado para 1 produto. O frete final é calculado com os itens do seu pedido.'}
          </p>
        </>
      ) : r.modalidade === 'motoboy' ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-emerald-100"><MotoIcon className="size-5 text-emerald-300" /> Motoboy disponível na sua região</p>
          <p className="mt-1 text-sm text-white/70">{r.distancia_km != null ? `Cerca de ${r.distancia_km} km. ` : ''}O valor da entrega é combinado no WhatsApp.</p>
        </>
      ) : (
        <>
          <p className="font-semibold text-amber-100">Vamos combinar o frete com você</p>
          <p className="mt-1 text-sm text-white/70">Não conseguimos calcular agora. Fale com a gente no WhatsApp que combinamos a entrega.</p>
        </>
      )}
      {!sedex && linkZap && (
        <a href={linkZap} target="_blank" rel="noreferrer"
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white ring-1 ring-emerald-400/40 transition hover:bg-emerald-800">
          <WhatsAppIcon className="size-5" /> Falar no WhatsApp
        </a>
      )}
    </motion.div>
  )
}
