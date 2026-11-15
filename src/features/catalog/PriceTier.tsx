import { Tag } from 'lucide-react'
import { brl } from '../../lib/format'
import type { Product } from '../../lib/types'

/** "A partir de 3 unidades: R$ X cada" — selo compacto. */
export function PriceTier({ p }: { p: Product }) {
  if (!p.qtd_atacado || p.preco_atacado == null) return null
  return (
    <span title={`A partir de ${p.qtd_atacado} unidades: ${brl(p.preco_atacado)} cada`}
      className="inline-flex w-fit items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] leading-tight text-emerald-200 ring-1 ring-emerald-400/25">
      <Tag className="size-3 shrink-0" />
      <span>A partir de {p.qtd_atacado}: <b className="whitespace-nowrap">{brl(p.preco_atacado)}</b> cada</span>
    </span>
  )
}
