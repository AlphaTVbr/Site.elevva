import { Link, useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion'
import { ArrowRight, ArrowUpDown, Check, ChevronDown, ChevronRight, Eye, Search, ShoppingBag, Sparkles } from 'lucide-react'
import { useContent, type SiteContent, type Badge } from '../../lib/content'
import { siteIcon } from '../../components/siteIcons'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useCart, useCatalog, stockState } from '../../lib/store'
import { brl } from '../../lib/format'
import { ProductVisual, ICONS } from '../../components/ProductVisual'
import { Button, Empty, Sheet, Spinner, cx, toast } from '../../components/ui'
import { Marquee, SectionTitle, TiltCard } from '../../components/fx'
import { StockTag } from './StockTag'
import { PriceTier } from './PriceTier'
import type { Category, Product, Reservation } from '../../lib/types'
import { OfferCarousel, type Offer } from '@/components/ui/offer-carousel'
import { FreteRapido } from './FreteRapido'
import { fotoOtimizada } from '../../lib/imagem'
import { FreteProduto } from './FreteProduto'

type Sort = 'destaque' | 'menor' | 'maior' | 'nome'
const SORT_LABEL: Record<Sort, string> = { destaque: 'Mais relevantes', menor: 'Menor preço primeiro', maior: 'Maior preço primeiro', nome: 'Nome (A–Z)' }

const fadeUp = { initial: { opacity: 0, y: 28 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-60px' } }

/** Ofertas da home: produtos em destaque ou com preço por quantidade (sem nenhum, os primeiros do catálogo). */
function buildOffers(products: Product[], categories: Category[]): Offer[] {
  const hasTier = (p: Product) => !!p.qtd_atacado && !!p.preco_atacado
  let picked = products.filter((p) => p.destaque || hasTier(p))
  if (picked.length === 0) picked = products.slice(0, 8)
  const cat = (p: Product) => categories.find((c) => c.id === p.category_id)
  return picked.slice(0, 10).map((p) => ({
    id: p.id,
    imageSrc: p.images?.[0]?.url ?? '',
    imageAlt: p.nome,
    media: <ProductVisual product={p} icon={cat(p)?.icone} />,
    tag: hasTier(p) ? 'Preço por quantidade' : p.destaque ? 'Destaque' : cat(p)?.nome ?? 'Produto',
    title: p.nome,
    description: hasTier(p)
      ? `A partir de ${p.qtd_atacado} unidades, ${brl(p.preco_atacado!)} cada.`
      : p.apresentacao || p.descricao || 'Veja os detalhes do produto.',
    brandLogoSrc: '/pwa-512x512.png',
    brandName: 'Elevva Pharma',
    promoCode: brl(p.preco_venda),
    href: `/p/${p.slug}`,
  }))
}

export function HomePage() {
  const { slug } = useParams()
  const nav = useNavigate()
  const { loaded, settings, categories, products, reservations, error } = useCatalog()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('destaque')
  const [panel, setPanel] = useState(false)
  const [detail, setDetail] = useState<Product | null>(null)
  const active = categories.find((c) => c.slug === slug)
  const home = !slug && !q
  const ct = useContent()

  useEffect(() => {
    if (loaded && (location.hash === '#catalogo' || slug)) document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth' })
  }, [loaded, slug])

  const list = useMemo(() => {
    let l = products
    if (active) l = l.filter((p) => p.category_id === active.id)
    if (q.trim()) l = l.filter((p) => (p.nome + p.descricao + (p.apresentacao ?? '')).toLowerCase().includes(q.toLowerCase()))
    const s = [...l]
    // padrão: a ordem definida pela loja no painel (Produtos → Ordenar)
    if (sort === 'destaque') s.sort((a, b) => a.ordem - b.ordem || Number(b.destaque) - Number(a.destaque) || a.nome.localeCompare(b.nome, 'pt-BR'))
    if (sort === 'menor') s.sort((a, b) => a.preco_venda - b.preco_venda)
    if (sort === 'maior') s.sort((a, b) => b.preco_venda - a.preco_venda)
    if (sort === 'nome') s.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
    return s
  }, [products, active, q, sort])

  const offers = useMemo(() => buildOffers(products, categories), [products, categories])

  // a tela inicial aparece assim que os textos do site chegam; os produtos carregam logo abaixo
  if (!loaded && !(home && settings)) return <Spinner label="Carregando catálogo…" />
  if (error) return <Empty title="Não foi possível carregar o catálogo">{error}</Empty>
  const catOf = (p: Product | null) => categories.find((c) => c.id === p?.category_id)

  return (
    <div>
      {home && (
        <>
          <Hero ct={ct} />

          {ct.mostrar_faixa && ct.faixa_itens.length > 0 && (
            <div className="mb-14 mt-10">
              <Marquee items={ct.faixa_itens} />
            </div>
          )}
          {!(ct.mostrar_faixa && ct.faixa_itens.length > 0) && <div className="h-12" />}

          {/* PILARES */}
          {ct.mostrar_pilares && ct.pilares.length > 0 && (
            <section className={cx('mb-16 grid gap-4', ct.pilares.length === 2 ? 'md:grid-cols-2' : ct.pilares.length >= 3 ? 'md:grid-cols-3' : '')}>
              {ct.pilares.map((p, i) => {
                const Icon = siteIcon(p.icone)
                return (
                  <motion.div key={i} {...fadeUp} transition={{ delay: i * 0.1, duration: 0.6 }}>
                    <TiltCard className="glass h-full rounded-3xl p-6">
                      <div className="relative mb-5 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-cyan-400/20 to-violet-600/20 ring-1 ring-cyan-400/30">
                        <div className="absolute inset-0 rounded-2xl bg-cyan-400/10 blur-xl" />
                        <Icon className="relative size-6 text-cyan-300" />
                      </div>
                      <h3 className="font-display text-lg font-semibold">{p.titulo}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-white/60">{p.texto}</p>
                    </TiltCard>
                  </motion.div>
                )
              })}
            </section>
          )}

          {/* EM DESTAQUE (carrossel de ofertas) */}
          {ct.mostrar_destaques && offers.length > 0 && (
            <motion.section {...fadeUp} transition={{ duration: 0.6 }} aria-labelledby="ofertas-titulo" className="mb-16">
              <h2 id="ofertas-titulo" className="mb-5 font-display text-2xl font-bold sm:text-3xl">
                Em <span className="shimmer">destaque</span>
              </h2>
              <OfferCarousel offers={offers} onOfferSelect={(o) => nav(o.href)} />
            </motion.section>
          )}

          {ct.mostrar_role && <a href="#catalogo" className="mb-10 flex flex-col items-center gap-3 text-center text-[10px] uppercase tracking-[0.35em] text-white/60 transition hover:text-white/80">
            {ct.role_texto}
            <motion.span animate={{ y: [0, 7, 0] }} transition={{ repeat: Infinity, duration: 1.8 }}
              className="grid size-11 place-items-center rounded-full ring-1 ring-cyan-400/40 shadow-[0_0_24px_-6px_rgba(233,185,73,.8)]">
              <ChevronDown className="size-5 text-cyan-300" />
            </motion.span>
          </a>}
        </>
      )}

      {/* CATÁLOGO */}
      {loaded ? (
      <section id="catalogo" className="scroll-mt-24">
        <SectionTitle kicker={ct.catalogo_selo} title={<>{ct.catalogo_titulo} <span className="shimmer">{ct.catalogo_titulo_destaque}</span></>} sub={ct.catalogo_subtitulo} />

        <div className="sticky top-[84px] z-30 -mx-1 mb-4 rounded-2xl bg-ink/70 p-1 backdrop-blur-xl">
          <div className="relative flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-cyan-300/70" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto"
                className="h-12 w-full rounded-2xl bg-white/[.04] pl-11 pr-4 outline-none ring-1 ring-white/10 transition placeholder:text-white/35 focus:bg-white/[.07] focus:ring-2 focus:ring-cyan-400/60" />
            </div>
            <button onClick={() => setPanel((v) => !v)} aria-expanded={panel} aria-label="Filtrar e ordenar"
              className={cx('flex h-12 items-center gap-2 rounded-2xl px-4 text-sm ring-1 transition', panel ? 'bg-cyan-400/15 text-cyan-100 ring-cyan-300' : 'bg-white/[.04] ring-white/10 hover:bg-white/[.07]')}>
              <ArrowUpDown className="size-4" /> <span className="hidden sm:inline">Filtrar e ordenar</span>
              <ChevronDown className={cx('size-4 transition', panel && 'rotate-180')} />
            </button>
            <AnimatePresence>
              {panel && (
                <FilterPanel categories={categories} activeSlug={active?.slug ?? null} sort={sort}
                  onCategory={(s) => { nav(s ? `/c/${s}` : '/'); setPanel(false) }}
                  onSort={(s) => { setSort(s); setPanel(false) }} onClose={() => setPanel(false)} />
              )}
            </AnimatePresence>
          </div>
        </div>

        <nav className="no-scrollbar -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1">
          <Chip to="/" active={!active}>Todos</Chip>
          {categories.map((c) => {
            const Icon = ICONS[c.icone]
            return <Chip key={c.id} to={`/c/${c.slug}`} active={active?.id === c.id}>{Icon && <Icon className="size-4" />}{c.nome}</Chip>
          })}
        </nav>

        {list.length === 0 ? <Empty title="Nenhum produto encontrado" /> : (
          <motion.div layout className="grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
            {list.map((p, i) => (
              <ProductCard key={p.id} p={p} i={i} icon={catOf(p)?.icone} catName={catOf(p)?.nome}
                reservations={reservations} onDetails={() => setDetail(p)} />
            ))}
          </motion.div>
        )}
      </section>
      ) : (
        // o topo já apareceu; os produtos chegam logo em seguida (o id mantém o "Escolher produtos" funcionando)
        <section id="catalogo" className="scroll-mt-24 py-12"><Spinner label="Carregando produtos…" /></section>
      )}

      <ProductQuickView product={detail} icon={catOf(detail)?.icone} catName={catOf(detail)?.nome}
        reservations={reservations} onClose={() => setDetail(null)} />
    </div>
  )
}

/* ------------------------------------------------------------------ */

/** Palavra do título: aparece na hora (é o maior elemento da primeira tela; esconder atrasa a leitura e o carregamento). */
function Word({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cx('mr-3 inline-block', className)}>{children}</span>
}

/** Selo que fala de entrega/envio/frete (ícone de caminhão ou o texto): vira atalho para a cotação de frete. */
const seloDeEntrega = (b: Badge) => b.icone === 'truck' || /entreg|envio|frete/i.test(b.titulo + ' ' + b.sub)

function Hero({ ct }: { ct: SiteContent }) {
  const inicio = ct.hero_titulo_inicio.split(/\s+/).filter(Boolean)
  const meio = ct.hero_titulo_meio.split(/\s+/).filter(Boolean)
  const reduz = useReducedMotion()
  // cotação de frete: aberta pelo botão ou pelo selo de entregas (pedido conta os toques no selo, para rolar e focar)
  const [freteAberto, setFreteAberto] = useState(false)
  const [fretePedido, setFretePedido] = useState(0)
  const abrirFrete = () => { setFreteAberto(true); setFretePedido((n) => n + 1) }
  // entrada rápida e discreta: tudo visível em menos de meio segundo (antes o botão e o frete esperavam ~1,3 s)
  const entra = (delay: number) => (reduz ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { delay, duration: 0.35 } })
  const mx = useMotionValue(0), my = useMotionValue(0)
  const sx = useSpring(mx, { stiffness: 60, damping: 15 }), sy = useSpring(my, { stiffness: 60, damping: 15 })
  const orbX = useTransform(sx, (v) => v * 22), orbY = useTransform(sy, (v) => v * 22)
  const glowX = useTransform(sx, (v) => v * -40), glowY = useTransform(sy, (v) => v * -40)
  const move = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse') return
    const r = e.currentTarget.getBoundingClientRect()
    mx.set((e.clientX - r.left) / r.width - 0.5); my.set((e.clientY - r.top) / r.height - 0.5)
  }

  return (
    <section onPointerMove={move} onPointerLeave={() => { mx.set(0); my.set(0) }}
      className="relative overflow-hidden rounded-[2rem] border-glow px-5 pb-8 pt-7 sm:px-12 sm:py-16"
      style={{ background: 'radial-gradient(120% 90% at 80% 10%, rgba(155,48,255,.22), transparent 55%), radial-gradient(80% 60% at 0% 100%, rgba(233,185,73,.10), transparent 60%), linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.01))' }}>
      {/* luzes de fundo */}
      <motion.div style={{ x: glowX, y: glowY }} className="pointer-events-none absolute -right-24 -top-24 size-64 rounded-full bg-violet-600/30 blur-[70px] md:size-96 md:blur-[100px]" />
      <motion.div style={{ x: orbX, y: orbY }} className="pointer-events-none absolute -bottom-32 -left-20 hidden size-80 rounded-full bg-cyan-500/15 blur-[90px] md:block" />
      {/* grade em perspectiva */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 opacity-40 [mask-image:linear-gradient(to_top,black,transparent)]"
        style={{ backgroundImage: 'linear-gradient(rgba(233,185,73,.25) 1px, transparent 1px), linear-gradient(90deg, rgba(233,185,73,.25) 1px, transparent 1px)', backgroundSize: '48px 48px', transform: 'perspective(500px) rotateX(60deg)', transformOrigin: 'bottom' }} />

      <div className="relative grid items-center gap-8 md:grid-cols-[1.15fr_.85fr]">
        {/* orbe do logo (topo no celular, direita no desktop) */}
        <motion.div style={{ x: orbX, y: orbY }} className="order-first mx-auto md:order-last md:block">
          <motion.div initial={reduz ? false : { scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="relative size-44 sm:size-72">
            <div className="orbit orbit-3" />
            <div className="orbit orbit-2"><span className="orbit-dot" /></div>
            <div className="orbit orbit-1"><span className="orbit-dot" /></div>
            <div className="absolute inset-[6%] rounded-full bg-gradient-to-br from-cyan-400/40 via-violet-600/40 to-fuchsia-600/40 blur-2xl" />
            <motion.img src={ct.hero_imagem ? fotoOtimizada(ct.hero_imagem, 640) : '/pwa-512x512.png'} alt="Elevva Pharma Shop" width={288} height={288} decoding="async"
              animate={reduz ? undefined : { y: [0, -8, 0] }} transition={{ repeat: Infinity, duration: 6, ease: 'easeInOut' }}
              className="relative size-full rounded-full object-cover gold-ring" />
          </motion.div>
        </motion.div>

        <div className="text-center md:text-left">
          <motion.p {...entra(0)}
            className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-white/[.04] px-3 py-1.5 text-[11px] tracking-[0.2em] text-cyan-200 ring-1 ring-cyan-400/30 backdrop-blur">
            <Sparkles className="size-3.5" /> {ct.hero_selo}
          </motion.p>
          <h1 className="font-display text-[2.4rem] font-bold leading-[1.05] sm:text-6xl lg:text-7xl">
            {inicio.map((w, i) => <Word key={'i' + i}>{w}</Word>)}
            {ct.hero_titulo_destaque && <Word className="shimmer">{ct.hero_titulo_destaque}</Word>}
            <br className="hidden sm:block" />
            {meio.map((w, i) => <Word key={'m' + i}>{w}</Word>)}
            {ct.hero_titulo_final && <Word className="text-gold">{ct.hero_titulo_final}</Word>}
          </h1>
          {ct.hero_subtitulo && (
            <motion.p {...entra(0.05)}
              className="mx-auto mt-4 max-w-md whitespace-pre-line text-[15px] leading-relaxed text-white/60 md:mx-0">
              {ct.hero_subtitulo}
            </motion.p>
          )}
          {/* os dois botões com a mesma largura, um sobre o outro: catálogo (principal) e cotação de frete (opcional) */}
          <motion.div {...entra(0.1)} className="mx-auto mt-6 flex w-full min-w-0 max-w-sm flex-col gap-3 px-3 md:mx-0 md:px-0">
            {ct.hero_botao_principal && (
              <a href="#catalogo" className="btn-neon shine group inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl px-6 font-semibold">
                {ct.hero_botao_principal} <ArrowRight className="size-4 transition group-hover:translate-x-1" />
              </a>
            )}
            {ct.hero_frete_titulo && <FreteRapido titulo={ct.hero_frete_titulo} aberto={freteAberto} setAberto={setFreteAberto} pedido={fretePedido} />}
          </motion.div>
          {ct.hero_link && (
            <motion.a href="#catalogo" {...entra(0.2)}
              className="mt-4 hidden text-xs tracking-wider text-cyan-200/70 underline-offset-4 hover:underline md:inline-block">
              {ct.hero_link}
            </motion.a>
          )}

          {ct.selos.length > 0 && (
            <motion.div {...entra(0.25)}
              className={cx('mt-8 grid gap-2 text-left', ct.selos.length >= 3 ? 'grid-cols-3' : ct.selos.length === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
              {ct.selos.slice(0, 3).map((b, i) => {
                const Icon = siteIcon(b.icone)
                const corpo = (<>
                  <Icon className="mb-1.5 size-4 text-cyan-300" />
                  <div className="text-xs font-semibold">{b.titulo}</div>
                  <div className="text-[10px] text-white/45">{b.sub}</div>
                </>)
                // o selo de entregas também abre a cotação de frete (o cliente procura o frete ali)
                if (ct.hero_frete_titulo && seloDeEntrega(b))
                  return (
                    <button key={i} type="button" onClick={abrirFrete} aria-label={`${b.titulo} ${b.sub}: ver o frete pelo CEP`}
                      className="rounded-2xl bg-white/[.03] p-3 text-left ring-1 ring-[#f5cd6b]/30 backdrop-blur transition hover:bg-white/[.07] hover:ring-[#f5cd6b]/70">
                      {corpo}
                      <div className="mt-1 flex items-center gap-0.5 text-[10px] font-semibold text-gold">Ver frete <ChevronRight className="size-3" aria-hidden="true" /></div>
                    </button>
                  )
                return <div key={i} className="rounded-2xl bg-white/[.03] p-3 ring-1 ring-white/10 backdrop-blur">{corpo}</div>
              })}
            </motion.div>
          )}
        </div>
      </div>
    </section>
  )
}

function FilterPanel({ categories, activeSlug, sort, onCategory, onSort, onClose }: {
  categories: { id: string; nome: string; slug: string }[]; activeSlug: string | null; sort: Sort
  onCategory: (slug: string | null) => void; onSort: (s: Sort) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    setTimeout(() => document.addEventListener('click', h))
    document.addEventListener('keydown', k)
    return () => { document.removeEventListener('click', h); document.removeEventListener('keydown', k) }
  }, [onClose])
  const Radio = ({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) => (
    <button onClick={onClick} className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition', on ? 'bg-cyan-400/10 text-cyan-100' : 'hover:bg-white/5')}>
      <span className={cx('grid size-4 place-items-center rounded-full ring-1', on ? 'ring-cyan-300' : 'ring-white/30')}>{on && <span className="size-2 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(233,185,73,.9)]" />}</span>
      {label}
    </button>
  )
  return (
    <motion.div ref={ref} initial={{ opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.98 }}
      className="absolute right-0 top-14 z-30 w-72 rounded-2xl bg-panel/95 p-2 shadow-[0_30px_80px_-20px_rgba(0,0,0,.9)] ring-1 ring-white/10 backdrop-blur-xl">
      <p className="px-3 pb-1 pt-2 text-[10px] uppercase tracking-[0.3em] text-white/40">Apresentação</p>
      <Radio on={!activeSlug} label="Todos" onClick={() => onCategory(null)} />
      {categories.map((c) => <Radio key={c.id} on={activeSlug === c.slug} label={c.nome} onClick={() => onCategory(c.slug)} />)}
      <div className="my-2 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
      <p className="px-3 pb-1 text-[10px] uppercase tracking-[0.3em] text-white/40">Ordenar por</p>
      {(Object.keys(SORT_LABEL) as Sort[]).map((s) => <Radio key={s} on={sort === s} label={SORT_LABEL[s]} onClick={() => onSort(s)} />)}
    </motion.div>
  )
}

function Chip({ to, active, children }: { to: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link to={to} className={cx('relative flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm transition',
      active ? 'text-white' : 'bg-white/[.04] text-white/65 ring-1 ring-white/10 hover:bg-white/10 hover:text-white')}>
      {active && <motion.span layoutId="chip-active" className="absolute inset-0 rounded-full btn-neon" transition={{ type: 'spring', stiffness: 380, damping: 30 }} />}
      <span className="relative flex items-center gap-1.5">{children}</span>
    </Link>
  )
}

function useAdd(p: Product, reservations: Reservation[]) {
  const add = useCart((s) => s.add)
  const inCart = useCart((s) => s.lines.find((l) => l.product_id === p.id)?.qtd ?? 0)
  const st = stockState(p, reservations)
  return { canAdd: st.disponivel > inCart, add: () => { add(p.id, 1, st.disponivel); toast.ok(`${p.nome} no carrinho`) }, disponivel: st.disponivel }
}

function ProductCard({ p, i, icon, catName, reservations, onDetails }: {
  p: Product; i: number; icon?: string; catName?: string; reservations: Reservation[]; onDetails: () => void
}) {
  const { canAdd, add, disponivel } = useAdd(p, reservations)
  const [added, setAdded] = useState(false)
  useEffect(() => { if (!added) return; const t = setTimeout(() => setAdded(false), 1500); return () => clearTimeout(t) }, [added])
  const onAdd = (e: React.MouseEvent) => { e.stopPropagation(); add(); setAdded(true) }
  return (
    <motion.div initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }}
      transition={{ delay: (i % 4) * 0.07, duration: 0.55, ease: [0.16, 1, 0.3, 1] }}>
      <TiltCard className="group flex h-full flex-col overflow-hidden rounded-3xl bg-gradient-to-b from-white/[.06] to-white/[.015] ring-1 ring-white/10 backdrop-blur" max={5}>
        <button onClick={onDetails} className="relative block aspect-square overflow-hidden text-left" aria-label={`Ver detalhes de ${p.nome}`}>
          <div className="h-full w-full transition duration-700 ease-out group-hover:scale-110"><ProductVisual product={p} icon={icon} /></div>
          <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#120818] to-transparent" />
          {p.destaque && (
            <span className="absolute left-2.5 top-2.5 flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.2em] text-cyan-200 ring-1 ring-cyan-300/50 backdrop-blur-md">
              <Sparkles className="size-3" /> Destaque
            </span>
          )}
          <span className="absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full bg-black/40 opacity-0 ring-1 ring-white/20 backdrop-blur-md transition group-hover:opacity-100">
            <Eye className="size-4" />
          </span>
          {disponivel === 0 && <div className="absolute inset-0 bg-black/45 backdrop-grayscale" />}
        </button>
        <div className="flex flex-1 flex-col gap-1 p-3 sm:p-4">
          {catName && <span className="text-[9px] uppercase tracking-[0.25em] text-cyan-300/80">{catName}</span>}
          <Link to={`/p/${p.slug}`} className="line-clamp-2 text-sm font-semibold leading-snug transition hover:text-cyan-200">{p.nome}</Link>
          {p.apresentacao && <span className="text-[11px] text-white/45">{p.apresentacao}</span>}
          <StockTag product={p} reservations={reservations} />
          <span className="mt-auto pt-2 font-display text-lg font-bold text-gold sm:text-xl">{brl(p.preco_venda)}</span>
          <PriceTier p={p} />
          <motion.button whileTap={{ scale: 0.95 }} disabled={!canAdd && !added} onClick={onAdd}
            aria-label={`Adicionar ${p.nome} ao carrinho`}
            className="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl btn-neon text-sm font-semibold disabled:opacity-30">
            {added
              ? <><Check className="size-4" /> Adicionado</>
              : disponivel === 0
                ? 'Esgotado'
                : <><ShoppingBag className="size-4" /> Adicionar</>}
          </motion.button>
        </div>
      </TiltCard>
    </motion.div>
  )
}

function ProductQuickView({ product: p, icon, catName, reservations, onClose }: {
  product: Product | null; icon?: string; catName?: string; reservations: Reservation[]; onClose: () => void
}) {
  return (
    <Sheet open={!!p} onClose={onClose} title={p?.nome ?? ''}>
      {p && <QuickViewBody p={p} icon={icon} catName={catName} reservations={reservations} onClose={onClose} />}
    </Sheet>
  )
}

function QuickViewBody({ p, icon, catName, reservations, onClose }: { p: Product; icon?: string; catName?: string; reservations: Reservation[]; onClose: () => void }) {
  const { canAdd, add } = useAdd(p, reservations)
  return (
    <div className="flex flex-col gap-4">
      {catName && <p className="text-[10px] uppercase tracking-[0.3em] text-cyan-300/80">{catName}</p>}
      <div className="border-glow aspect-[4/3] overflow-hidden rounded-3xl"><ProductVisual product={p} icon={icon} sizes="(max-width: 640px) 100vw, 480px" /></div>
      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-white/[.03] p-4 ring-1 ring-white/10">
        <div><p className="text-[10px] uppercase tracking-widest text-white/45">Apresentação</p><p className="mt-0.5 font-medium">{p.apresentacao || '—'}</p></div>
        <div><p className="text-[10px] uppercase tracking-widest text-white/45">Valor da oferta</p><p className="mt-0.5 font-display text-xl font-bold text-gold">{brl(p.preco_venda)}</p></div>
        <div className="col-span-2"><PriceTier p={p} /></div>
      </div>
      <StockTag product={p} reservations={reservations} full />
      <FreteProduto productId={p.id} qtd={1} />
      <p className="whitespace-pre-line text-sm leading-relaxed text-white/70">{p.descricao}</p>
      <Button size="lg" className="shine" disabled={!canAdd} onClick={() => { add(); onClose() }}>Adicionar à seleção</Button>
      <Link to={`/p/${p.slug}`} onClick={onClose} className="text-center text-xs text-white/50 underline-offset-4 hover:underline">Abrir página do produto</Link>
    </div>
  )
}
