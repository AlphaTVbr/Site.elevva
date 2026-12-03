import { Minus, Plus } from 'lucide-react'
import { useCatalog, stockState } from '../../lib/store'
import { brl, economiaOferta, precoPorUnidade } from '../../lib/format'
import { opcoesOferta, valorDaLinha } from '../../../convex/lib/regras'
import { cx } from '../../components/ui'
import { ProductVisual } from '../../components/ProductVisual'
import type { CartLine } from '../../lib/types'

export function ProductPicker({ lines, onChange }: { lines: CartLine[]; onChange: (l: CartLine[]) => void }) {
  const { products, categories, reservations } = useCatalog()
  const setQ = (id: string, q: number) =>
    onChange(q <= 0 ? lines.filter((l) => l.product_id !== id)
      : lines.some((l) => l.product_id === id) ? lines.map((l) => (l.product_id === id ? { ...l, qtd: q } : l)) : [...lines, { product_id: id, qtd: q }])
  const total = lines.reduce((s, l) => { const p = products.find((x) => x.id === l.product_id); return s + (p ? valorDaLinha(p, l.qtd) : 0) }, 0)
  return (
    <div>
      <div className="flex max-h-80 flex-col divide-y divide-white/5 overflow-y-auto pr-1">
        {products.map((p) => {
          const q = lines.find((l) => l.product_id === p.id)?.qtd ?? 0
          const disp = stockState(p, reservations).disponivel
          const opcoes = opcoesOferta(p)
          const cabecalho = (
            <div className="flex-1 text-sm"><div className="leading-tight">{p.nome}</div><div className="text-xs text-white/50">{brl(p.preco_venda)} · estoque {disp}</div></div>
          )
          const visual = <div className="size-10 shrink-0 overflow-hidden rounded-lg"><ProductVisual product={p} icon={categories.find((c) => c.id === p.category_id)?.icone} /></div>
          if (opcoes) {
            // oferta progressiva: os 3 pacotes como cards; tocar no selecionado tira do pedido
            return (
              <div key={p.id} className="flex flex-col gap-2 py-2">
                <div className="flex items-center gap-3">{visual}{cabecalho}</div>
                <div role="radiogroup" aria-label={`Pacote de ${p.nome}`} className="grid grid-cols-3 gap-1.5">
                  {opcoes.map((o) => {
                    const ativa = o.qtd === q
                    const sem = o.qtd > disp
                    const eco = economiaOferta(p, o.qtd)
                    return (
                      <button key={o.qtd} type="button" role="radio" aria-checked={ativa} disabled={sem}
                        onClick={() => setQ(p.id, ativa ? 0 : o.qtd)}
                        className={cx('flex flex-col items-center gap-0.5 rounded-xl px-1 py-2 text-center text-xs ring-1 transition disabled:opacity-35',
                          ativa ? 'bg-cyan-400/15 ring-cyan-300' : 'bg-white/5 ring-white/10 hover:ring-white/25')}>
                        <span className="font-display text-sm font-bold">{o.qtd} un.</span>
                        <span className="font-display">{brl(o.preco_total)}</span>
                        <span className="text-[10px] text-white/55">{brl(precoPorUnidade(o.preco_total, o.qtd))} cada</span>
                        {eco > 0 && <span className="text-[10px] font-semibold text-emerald-300">economiza {brl(eco)}</span>}
                        {sem && <span className="text-[10px] text-rose-300">sem estoque</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          }
          return (
            <div key={p.id} className="flex items-center gap-3 py-2">
              {visual}
              {cabecalho}
              <div className="flex items-center rounded-lg bg-white/5 ring-1 ring-white/10">
                <button className="p-2" onClick={() => setQ(p.id, q - 1)} disabled={q === 0} aria-label="Diminuir"><Minus className="size-3.5" /></button>
                <span className="w-5 text-center text-sm">{q}</span>
                <button className="p-2" onClick={() => setQ(p.id, q + 1)} disabled={q >= disp} aria-label="Aumentar"><Plus className="size-3.5" /></button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex justify-between border-t border-white/10 pt-2 text-sm"><span className="text-white/60">Total (preço fixo)</span><b className="font-display">{brl(total)}</b></div>
    </div>
  )
}
