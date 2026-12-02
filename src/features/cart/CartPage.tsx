import { Link, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { useCart, useCatalog, stockState } from '../../lib/store'
import { brl, economiaOferta, precoPorUnidade } from '../../lib/format'
import { opcoesOferta, precoUnitario, qtdValida, valorDaLinha } from '../../../convex/lib/regras'
import { ProductVisual } from '../../components/ProductVisual'
import { Button, Card, Empty, Spinner, cx } from '../../components/ui'
import { CalcularFrete } from '../catalog/CalcularFrete'

export function CartPage() {
  const { lines, set, escolher, remove } = useCart()
  const { loaded, products, categories, reservations } = useCatalog()
  const nav = useNavigate()
  if (!loaded) return <Spinner />

  const rows = lines.map((l) => ({ l, p: products.find((p) => p.id === l.product_id) })).filter((r) => r.p)
  const total = rows.reduce((s, r) => s + valorDaLinha(r.p!, r.l.qtd), 0)
  // quantidade acima do estoque, ou fora das opções da oferta (ex.: carrinho antigo), impede seguir para o checkout
  const problems = rows.filter((r) => r.l.qtd > stockState(r.p!, reservations).disponivel || !qtdValida(r.p!, r.l.qtd))

  if (!rows.length)
    return <Empty icon={<ShoppingBag className="size-12 text-white/20" />} title="Seu carrinho está vazio"><Link to="/" className="text-cyan-300 underline">Ver produtos</Link></Empty>

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-4 font-display text-2xl">Carrinho</h1>
      <div className="flex flex-col gap-3">
        <AnimatePresence>
          {rows.map(({ l, p }) => {
            const disp = stockState(p!, reservations).disponivel
            const ofertas = opcoesOferta(p!)
            const valor = valorDaLinha(p!, l.qtd)
            const eco = economiaOferta(p!, l.qtd)
            const invalida = !qtdValida(p!, l.qtd)
            return (
              <motion.div key={l.product_id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: -80 }}>
                <Card className="flex gap-3 p-3">
                  <div className="size-20 shrink-0 overflow-hidden rounded-xl"><ProductVisual product={p!} icon={categories.find((c) => c.id === p!.category_id)?.icone} /></div>
                  <div className="flex flex-1 flex-col">
                    <span className="text-sm font-medium">{p!.nome}</span>
                    {ofertas ? (
                      <>
                        <span className="font-display text-sm text-white/80">{brl(valor)}{l.qtd > 1 && <span className="ml-1 text-[11px] text-white/55">· {brl(precoPorUnidade(valor, l.qtd))} cada</span>}</span>
                        {eco > 0 && <span className="text-[11px] text-emerald-300">oferta: economiza {brl(eco)}</span>}
                      </>
                    ) : (
                      <span className="font-display text-sm text-white/70">{brl(precoUnitario(p!, l.qtd))}{precoUnitario(p!, l.qtd) < p!.preco_venda && <span className="ml-1 text-[11px] text-emerald-300">preço por quantidade</span>}</span>
                    )}
                    {invalida && <span className="text-xs text-rose-300">Escolha uma das opções de oferta</span>}
                    {!invalida && l.qtd > disp && <span className="text-xs text-rose-300">{disp === 0 ? 'Indisponível agora' : `Só ${disp} disponível`}</span>}
                    <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                      {ofertas ? (
                        <div role="radiogroup" aria-label={`Quantidade de ${p!.nome}`} className="flex gap-1">
                          {ofertas.map((o) => (
                            <button key={o.qtd} type="button" role="radio" aria-checked={o.qtd === l.qtd} disabled={o.qtd > disp}
                              onClick={() => escolher(l.product_id, o.qtd)}
                              className={cx('h-9 min-w-10 rounded-lg px-2 text-sm ring-1 transition disabled:opacity-30',
                                o.qtd === l.qtd ? 'bg-cyan-400/15 font-semibold text-cyan-200 ring-cyan-300' : 'bg-white/5 text-white/70 ring-white/10')}>
                              {o.qtd}×
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center rounded-lg bg-white/5 ring-1 ring-white/10">
                          <button className="grid size-9 place-items-center" aria-label="Diminuir quantidade" onClick={() => set(l.product_id, l.qtd - 1)}><Minus className="size-4" /></button>
                          <span className="w-6 text-center text-sm">{l.qtd}</span>
                          <button className="grid size-9 place-items-center disabled:opacity-30" aria-label="Aumentar quantidade" disabled={l.qtd >= disp} onClick={() => set(l.product_id, l.qtd + 1)}><Plus className="size-4" /></button>
                        </div>
                      )}
                      <button onClick={() => remove(l.product_id)} aria-label="Remover do carrinho" className="grid size-9 place-items-center text-white/40 hover:text-rose-300"><Trash2 className="size-4" /></button>
                    </div>
                  </div>
                </Card>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
      <Card className="mt-4">
        <div className="flex items-center justify-between">
          <span className="text-white/60">Total dos produtos</span>
          <span className="font-display text-2xl font-bold">{brl(total)}</span>
        </div>
        {/* o cliente vê o frete dos itens do carrinho sem precisar preencher o pedido */}
        <section aria-label="Calcular frete" className="mt-4 border-t border-white/10 pt-4">
          <CalcularFrete linha rotulo="Calcular frete pelo CEP" itens={rows.map(({ l }) => ({ product_id: l.product_id, qtd: l.qtd }))} />
        </section>
        <Button size="lg" className="mt-4 w-full shine" disabled={problems.length > 0} onClick={() => nav('/checkout')}>Finalizar pedido</Button>
        {problems.length > 0 && <p className="mt-2 text-center text-xs text-rose-300">Ajuste as quantidades indisponíveis para continuar.</p>}
      </Card>
    </div>
  )
}
