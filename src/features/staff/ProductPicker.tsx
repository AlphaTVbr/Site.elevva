import { Minus, Plus } from 'lucide-react'
import { useCatalog, stockState } from '../../lib/store'
import { brl, ofertaDe, proximaQuantidade, valorLinha } from '../../lib/format'
import { ProductVisual } from '../../components/ProductVisual'
import type { CartLine } from '../../lib/types'

export function ProductPicker({ lines, onChange }: { lines: CartLine[]; onChange: (l: CartLine[]) => void }) {
  const { products, categories, reservations } = useCatalog()
  const setQ = (id: string, q: number) =>
    onChange(q <= 0 ? lines.filter((l) => l.product_id !== id)
      : lines.some((l) => l.product_id === id) ? lines.map((l) => (l.product_id === id ? { ...l, qtd: q } : l)) : [...lines, { product_id: id, qtd: q }])
  const total = lines.reduce((s, l) => { const p = products.find((x) => x.id === l.product_id); return s + (p ? valorLinha(p, l.qtd) : 0) }, 0)
  return (
    <div>
      <div className="flex max-h-80 flex-col divide-y divide-white/5 overflow-y-auto pr-1">
        {products.map((p) => {
          const q = lines.find((l) => l.product_id === p.id)?.qtd ?? 0
          const disp = stockState(p, reservations).disponivel
          const opcoes = ofertaDe(p)
          return (
            <div key={p.id} className="flex items-center gap-3 py-2">
              <div className="size-10 shrink-0 overflow-hidden rounded-lg"><ProductVisual product={p} icon={categories.find((c) => c.id === p.category_id)?.icone} sizes="40px" /></div>
              <div className="flex-1 text-sm"><div className="leading-tight">{p.nome}</div><div className="text-xs text-white/50">{brl(p.preco_venda)} · estoque {disp}</div></div>
              <div className="flex items-center rounded-lg bg-white/5 ring-1 ring-white/10">
                <button className="p-2" onClick={() => setQ(p.id, proximaQuantidade(opcoes, q, -1, disp))} disabled={q === 0} aria-label="Diminuir"><Minus className="size-3.5" /></button>
                <span className="w-5 text-center text-sm">{q}</span>
                <button className="p-2" onClick={() => setQ(p.id, proximaQuantidade(opcoes, q, 1, disp))} disabled={q >= disp || proximaQuantidade(opcoes, q, 1, disp) === q} aria-label="Aumentar"><Plus className="size-3.5" /></button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex justify-between border-t border-white/10 pt-2 text-sm"><span className="text-white/60">Total (preço fixo)</span><b className="font-display">{brl(total)}</b></div>
    </div>
  )
}
