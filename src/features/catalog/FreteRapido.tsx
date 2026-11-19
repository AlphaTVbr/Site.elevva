import { useEffect, useRef } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ChevronUp, MapPin } from 'lucide-react'
import { useCart, useCatalog } from '../../lib/store'
import { hasDims } from '../../lib/types'
import { CalcularFrete } from './CalcularFrete'

/**
 * Cotação de frete na tela inicial, sem checkout e sem montar pedido. Opcional: abre ao tocar no botão
 * (ou no selo "Entregas"). Com itens no carrinho cota o carrinho; vazio, cota 1 unidade do produto mais pesado
 * do catálogo (estimativa conservadora). A regra da cotação está em CalcularFrete.
 * `pedido` muda quando outro lugar da tela pede para abrir (selo de entregas): rola até o campo e foca o CEP.
 */
export function FreteRapido({ titulo, aberto, setAberto, pedido = 0 }: {
  titulo: string; aberto: boolean; setAberto: (v: boolean) => void; pedido?: number
}) {
  const lines = useCart((s) => s.lines)
  const products = useCatalog((s) => s.products)
  const reduz = useReducedMotion()
  const caixa = useRef<HTMLElement>(null)
  const campo = useRef<HTMLInputElement>(null)
  // ao abrir, o cursor já vai para o CEP (no celular abre o teclado numérico)
  useEffect(() => {
    if (!aberto) return
    if (pedido) caixa.current?.scrollIntoView({ block: 'center', behavior: reduz ? 'auto' : 'smooth' })
    campo.current?.focus({ preventScroll: !!pedido })
  }, [aberto, pedido, reduz])

  const ref = [...products].filter((p) => p.ativo && hasDims(p)).sort((a, b) => Number(b.peso_g) - Number(a.peso_g))[0] ?? products.find((p) => p.ativo)
  const itens = lines.length ? lines.map((l) => ({ product_id: l.product_id, qtd: l.qtd })) : ref ? [{ product_id: ref.id, qtd: 1 }] : []

  return (
    <section ref={caixa} aria-label="Calcular frete" className="w-full min-w-0 scroll-mt-24">
      {/* opcional: a cotação só abre se o cliente quiser. Texto deixa claro que dá para ver o frete sem comprar */}
      <button type="button" aria-expanded={aberto} aria-controls={aberto ? 'frete-painel' : undefined} onClick={() => setAberto(!aberto)}
        className="inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl bg-white/[.05] px-5 py-2 text-white ring-1 ring-[#f5cd6b]/45 backdrop-blur transition hover:bg-white/10 hover:ring-[#f5cd6b]">
        <MapPin className="size-5 shrink-0 text-[#ffd977]" aria-hidden="true" />
        <span className="flex flex-col items-start leading-tight">
          <span className="font-semibold">{titulo}</span>
          <span className="text-xs font-normal text-white/60">Sem precisar fazer o pedido</span>
        </span>
        {aberto && <ChevronUp className="size-4 shrink-0 text-white/60" aria-hidden="true" />}
      </button>

      {aberto && (
        <motion.div id="frete-painel" initial={reduz ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
          className="glass mt-2 rounded-2xl p-3.5 ring-1 ring-white/10">
          <CalcularFrete ref={campo} prefixo="frete-" itens={itens}
            nota={lines.length ? null : 'Valor para 1 produto. Pode mudar conforme os itens do pedido.'} />
        </motion.div>
      )}
    </section>
  )
}
