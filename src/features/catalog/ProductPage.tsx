import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowLeft, Minus, Plus, ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { useCart, useCatalog, stockState } from '../../lib/store'
import { brl } from '../../lib/format'
import { ProductVisual } from '../../components/ProductVisual'
import { Foto } from '../../components/Foto'
import { Button, Empty, Spinner, cx, toast } from '../../components/ui'
import { StockTag } from './StockTag'
import { PriceTier } from './PriceTier'
import { FreteProduto } from './FreteProduto'

export function ProductPage() {
  const { slug } = useParams()
  const nav = useNavigate()
  const { loaded, products, categories, reservations } = useCatalog()
  const add = useCart((s) => s.add)
  const inCart = useCart((s) => s.lines.find((l) => l.product_id === products.find((p) => p.slug === slug)?.id)?.qtd ?? 0)
  const [qtd, setQtd] = useState(1)
  const [img, setImg] = useState(0)

  if (!loaded) return <Spinner />
  const p = products.find((x) => x.slug === slug)
  if (!p) return <Empty title="Produto não encontrado"><Link to="/" className="text-cyan-300 underline">Voltar ao catálogo</Link></Empty>
  const cat = categories.find((c) => c.id === p.category_id)
  const st = stockState(p, reservations)
  const max = Math.max(0, st.disponivel - inCart)

  return (
    <div className="mx-auto max-w-4xl">
      <button onClick={() => nav(-1)} className="mb-3 flex items-center gap-1 text-sm text-white/60"><ArrowLeft className="size-4" /> Voltar</button>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div>
          <motion.div layoutId={`img-${p.id}`} className="glass aspect-square overflow-hidden rounded-3xl">
            <ProductVisual product={p} icon={cat?.icone} index={img} sizes="(max-width: 768px) 100vw, 448px" />
          </motion.div>
          {p.images.length > 1 && (
            <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto">
              {p.images.map((im, i) => (
                <button key={im.id} onClick={() => setImg(i)} className={cx('size-16 shrink-0 overflow-hidden rounded-xl ring-2', i === img ? 'ring-cyan-400' : 'ring-transparent opacity-60')}>
                  <Foto src={im.url} largura={128} sizes="64px" max={256} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="flex flex-col gap-4">
          {cat && <Link to={`/c/${cat.slug}`} className="text-xs uppercase tracking-[0.25em] text-cyan-300">{cat.nome}</Link>}
          <h1 className="font-display text-2xl font-bold leading-tight">{p.nome}</h1>
          {p.apresentacao && <div className="-mt-2 text-sm text-white/60">Apresentação: {p.apresentacao}</div>}
          <div className="font-display text-3xl font-black text-gradient">{brl(p.preco_venda)}</div>
          <PriceTier p={p} />
          <StockTag product={p} reservations={reservations} full />
          <FreteProduto productId={p.id} qtd={qtd} />
          <p className="whitespace-pre-line leading-relaxed text-white/70">{p.descricao}</p>

          {st.disponivel > 0 && (
            <div className="mt-2 flex items-center gap-3">
              <div className="flex items-center rounded-xl bg-white/5 ring-1 ring-white/10">
                <button className="p-3" onClick={() => setQtd(Math.max(1, qtd - 1))} aria-label="Menos"><Minus className="size-4" /></button>
                <span className="w-8 text-center font-display">{qtd}</span>
                <button className="p-3 disabled:opacity-30" disabled={qtd >= max} onClick={() => setQtd(Math.min(max, qtd + 1))} aria-label="Mais"><Plus className="size-4" /></button>
              </div>
              <Button className="flex-1" size="lg" disabled={max === 0}
                onClick={() => { add(p.id, Math.min(qtd, max), st.disponivel); toast.ok('Adicionado ao carrinho'); setQtd(1) }}>
                <ShoppingBag className="size-5" /> {max === 0 ? 'Todo estoque no carrinho' : 'Adicionar'}
              </Button>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  )
}
