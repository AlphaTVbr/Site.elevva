import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowLeft, Check, Minus, Plus, ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { useCart, useCatalog, stockState } from '../../lib/store'
import { brl, economiaOferta, ofertaDe, opcaoOferta, precoPorUnidade, valorLinha } from '../../lib/format'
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
  const escolher = useCart((s) => s.escolher)
  const inCart = useCart((s) => s.lines.find((l) => l.product_id === products.find((p) => p.slug === slug)?.id)?.qtd ?? 0)
  const [qtd, setQtd] = useState(1)
  // a seleção vale só para o produto em que foi feita (a rota troca o slug sem desmontar a página)
  const [sel, setSel] = useState<{ slug?: string; qtd: number } | null>(null)
  const [img, setImg] = useState(0)

  if (!loaded) return <Spinner />
  const p = products.find((x) => x.slug === slug)
  if (!p) return <Empty title="Produto não encontrado"><Link to="/" className="text-cyan-300 underline">Voltar ao catálogo</Link></Empty>
  const cat = categories.find((c) => c.id === p.category_id)
  const st = stockState(p, reservations)
  const max = Math.max(0, st.disponivel - inCart)

  // oferta progressiva: 3 pacotes; a seleção padrão é a primeira opção que tem estoque
  const escolhida = sel && sel.slug === slug ? sel.qtd : null
  const ofertas = ofertaDe(p)
  const opcao = ofertas
    ? (opcaoOferta(p, escolhida ?? -1) ?? ofertas.find((o) => o.qtd <= st.disponivel) ?? ofertas[0])
    : null
  const qtdSel = opcao ? opcao.qtd : qtd
  const totalSel = opcao ? valorLinha(p, opcao.qtd) : 0
  const economia = opcao ? economiaOferta(p, opcao.qtd) : 0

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

          {opcao ? (
            <>
              {/* o valor exibido acompanha a opção escolhida */}
              <div aria-live="polite">
                <div className="text-xs uppercase tracking-widest text-white/50">{qtdSel === 1 ? 'Preço' : `Total de ${qtdSel} ampolas`}</div>
                <div className="font-display text-3xl font-black text-gradient">{brl(totalSel)}</div>
                <div className="text-sm text-white/60">{brl(precoPorUnidade(totalSel, qtdSel))} por ampola</div>
              </div>

              <div role="radiogroup" aria-label="Escolha a quantidade" className="grid grid-cols-3 gap-2">
                {ofertas!.map((o) => {
                  const ativa = o.qtd === opcao.qtd
                  const sem = o.qtd > st.disponivel
                  const eco = economiaOferta(p, o.qtd)
                  return (
                    <button key={o.qtd} type="button" role="radio" aria-checked={ativa} disabled={sem}
                      onClick={() => setSel({ slug, qtd: o.qtd })}
                      className={cx('relative flex flex-col items-center gap-1 rounded-2xl px-2 py-3 text-center ring-1 transition disabled:opacity-35',
                        ativa ? 'bg-cyan-400/15 ring-cyan-300 glow-ring' : 'bg-white/5 ring-white/10 hover:ring-white/25')}>
                      {ativa && <span className="absolute right-2 top-2 grid size-4 place-items-center rounded-full bg-cyan-300 text-ink"><Check className="size-3" aria-hidden="true" /></span>}
                      <span className="font-display text-xl font-bold">{o.qtd}</span>
                      <span className="text-[11px] text-white/60">{o.qtd === 1 ? 'ampola' : 'ampolas'}</span>
                      <span className="font-display text-base">{brl(o.preco_total)}</span>
                      <span className="text-[11px] text-white/60">{brl(precoPorUnidade(o.preco_total, o.qtd))} cada</span>
                      <span className="min-h-[14px] text-[11px] font-semibold text-emerald-300">{eco > 0 ? `Economize ${brl(eco)}` : ''}</span>
                      {sem && <span className="text-[10px] text-rose-300">Sem estoque</span>}
                    </button>
                  )
                })}
              </div>
              {economia > 0 && (
                <p className="-mt-2 text-sm text-emerald-300">Você economiza {brl(economia)} em relação a comprar avulso.</p>
              )}
            </>
          ) : (
            <>
              <div className="font-display text-3xl font-black text-gradient">{brl(p.preco_venda)}</div>
              <PriceTier p={p} />
            </>
          )}

          <StockTag product={p} reservations={reservations} full />
          <FreteProduto productId={p.id} qtd={qtdSel} />
          <p className="whitespace-pre-line leading-relaxed text-white/70">{p.descricao}</p>

          {opcao && st.disponivel > 0 && (
            <div className="mt-2 flex items-center gap-3">
              <Button className="flex-1" size="lg" disabled={opcao.qtd > st.disponivel}
                onClick={() => { escolher(p.id, opcao.qtd); toast.ok(`${opcao.qtd} ${opcao.qtd === 1 ? 'ampola adicionada' : 'ampolas adicionadas'} ao carrinho`) }}>
                <ShoppingBag className="size-5" /> Adicionar {opcao.qtd} {opcao.qtd === 1 ? 'ampola' : 'ampolas'} · {brl(totalSel)}
              </Button>
            </div>
          )}

          {!opcao && st.disponivel > 0 && (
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
