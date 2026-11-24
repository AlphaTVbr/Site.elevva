import { useNavigate, useParams } from 'react-router-dom'
import { Link2Off, Minus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog, stockState } from '../../lib/store'
import { brl, timeLeft } from '../../lib/format'
import { Card, Empty, Spinner, cx } from '../../components/ui'
import { ProductVisual } from '../../components/ProductVisual'
import { CheckoutForm } from '../checkout/CheckoutForm'
import { saveLastOrder } from '../checkout/CheckoutPage'
import type { CartLine, LinkInfo } from '../../lib/types'

/** Formulário aberto pelo link do vendedor (vale 24 h). Pré-preenchido ou o cliente escolhe os produtos. */
export function OrderLinkPage() {
  const { token } = useParams()
  const nav = useNavigate()
  const { loaded, products, categories, reservations, load } = useCatalog()
  const [link, setLink] = useState<LinkInfo | null>(null)
  const [lines, setLines] = useState<CartLine[]>([])
  // depois que o formulário aparece ele não some (zerar a quantidade não apaga o que o cliente digitou)
  const [started, setStarted] = useState(false)
  useEffect(() => { if (lines.length) setStarted(true) }, [lines.length])

  useEffect(() => {
    api.getOrderLink(token!).then((l) => { setLink(l); if (l.itens) setLines(l.itens) }).catch((e) => setLink({ valid: false, motivo: String(e) }))
  }, [token])

  if (!loaded || !link) return <Spinner />
  if (!link.valid) return <Empty icon={<Link2Off className="size-12 text-white/20" />} title={link.motivo ?? 'Link inválido'}>Peça um novo link ao seu vendedor.</Empty>

  const prefilled = !!link.itens
  const setQ = (id: string, q: number) => setLines((ls) => (q <= 0 ? ls.filter((l) => l.product_id !== id) : ls.some((l) => l.product_id === id) ? ls.map((l) => (l.product_id === id ? { ...l, qtd: q } : l)) : [...ls, { product_id: id, qtd: q }]))

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="font-display text-2xl">Seu pedido</h1>
      <p className="mb-4 text-sm text-white/60">Atendimento de <b className="text-white">{link.seller_nome}</b> · link válido por mais {timeLeft(link.expira_em)}</p>

      {!prefilled && (
        <Card className="mb-4">
          <h2 className="mb-3 font-display text-sm tracking-wider text-white/80">Escolha os produtos</h2>
          <div className="flex flex-col divide-y divide-white/5">
            {products.map((p) => {
              const q = lines.find((l) => l.product_id === p.id)?.qtd ?? 0
              const disp = stockState(p, reservations).disponivel
              return (
                <div key={p.id} className="flex items-center gap-3 py-2">
                  <div className="size-12 shrink-0 overflow-hidden rounded-lg"><ProductVisual product={p} icon={categories.find((c) => c.id === p.category_id)?.icone} sizes="48px" /></div>
                  <div className="flex-1 text-sm"><div>{p.nome}</div><div className="text-white/50">{brl(p.preco_venda)} {disp === 0 && '· indisponível'}</div></div>
                  <div className="flex items-center rounded-xl bg-white/5 ring-1 ring-white/10">
                    <button className="grid size-10 place-items-center disabled:opacity-30" aria-label={`Diminuir ${p.nome}`} onClick={() => setQ(p.id, q - 1)} disabled={q === 0}><Minus className="size-4" /></button>
                    <span className="w-6 text-center text-sm font-semibold" aria-live="polite">{q}</span>
                    <button className={cx('grid size-10 place-items-center rounded-r-xl disabled:opacity-30', q === 0 && disp > 0 && 'bg-cyan-400/20 text-cyan-100')} aria-label={`Adicionar ${p.nome}`} onClick={() => setQ(p.id, q + 1)} disabled={q >= disp}><Plus className="size-4" /></button>
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {!prefilled && !started && <p className="mb-4 text-center text-sm text-white/50">Toque em <b className="text-white">+</b> no produto que deseja para continuar.</p>}
      {(prefilled || started) && (
        <CheckoutForm
          lines={lines}
          mode="link"
          link={link}
          onCreated={(r) => { saveLastOrder(r); load(); nav(`/pedido/${r.order.codigo}`, { replace: true }) }}
        />
      )}
    </div>
  )
}
