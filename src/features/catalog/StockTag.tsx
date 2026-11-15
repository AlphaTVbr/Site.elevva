import { Clock, Flame, Lock } from 'lucide-react'
import { stockState } from '../../lib/store'
import { time } from '../../lib/format'
import type { Product, Reservation } from '../../lib/types'
import { cx } from '../../components/ui'

export function StockTag({ product, reservations, full }: { product: Product; reservations: Reservation[]; full?: boolean }) {
  const s = stockState(product, reservations)
  if (s.kind === 'ok') return full ? <span className="text-xs text-emerald-300/80">Em estoque</span> : null
  if (s.kind === 'poucas')
    return (
      <span className={cx('inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-400/30')}>
        <Flame className="size-3" /> {s.disponivel === 1 ? 'Última unidade!' : `Só ${s.disponivel} unidades`}
      </span>
    )
  if (s.kind === 'reservado')
    return (
      <span className="inline-flex flex-col gap-0.5 rounded-xl bg-fuchsia-500/10 px-2 py-1 text-[11px] text-fuchsia-200 ring-1 ring-fuchsia-400/30">
        <span className="flex items-center gap-1 font-medium"><Lock className="size-3" /> {s.reserva!.qtd > 1 ? 'Últimas unidades reservadas' : 'Última unidade, reservada por outro cliente'}</span>
        {full && <span className="flex items-center gap-1 text-fuchsia-200/70"><Clock className="size-3" /> Se não for paga, volta às {time(s.reserva!.libera_em)}</span>}
      </span>
    )
  return <span className="inline-flex rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-white/50 ring-1 ring-white/10">Esgotado</span>
}
