import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ChevronDown, Loader2, MapPin, Truck } from 'lucide-react'
import { cx } from '../../components/ui'
import { api } from '../../lib/api'
import { useCart, useCatalog } from '../../lib/store'
import { digits, maskCep } from '../../lib/format'
import { guardarCepCotado } from '../../lib/cepCotado'
import { hasDims, type ShippingResult } from '../../lib/types'
import { ResultadoFrete } from './ResultadoFrete'

type Resultado = { cep: string; r: ShippingResult; base: 'carrinho' | 'unidade' }

/**
 * Cotação de frete direto na tela inicial, sem checkout e sem montar pedido.
 * Usa a MESMA cotação do site do cliente (shipping-quote, ação padrão): motoboy dentro do raio de um centro
 * ou o Sedex mais barato entre os centros; nunca Jadlog (isso é só do painel). Mostra só meio de envio e valor.
 * Com itens no carrinho cota o carrinho; vazio, cota 1 unidade do produto mais pesado do catálogo (estimativa conservadora).
 */
export function FreteRapido({ titulo }: { titulo: string }) {
  const lines = useCart((s) => s.lines)
  const products = useCatalog((s) => s.products)
  const [cep, setCep] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<Resultado | null>(null)
  const seq = useRef(0)
  const [aberto, setAberto] = useState(false)
  const reduz = useReducedMotion()
  const campo = useRef<HTMLInputElement>(null)
  // ao abrir, o cursor já vai para o CEP (no celular abre o teclado numérico)
  useEffect(() => { if (aberto) campo.current?.focus() }, [aberto])

  async function calcular(ev: React.FormEvent) {
    ev.preventDefault()
    if (busy) return
    const d = digits(cep)
    if (d.length !== 8) { setRes(null); return setErro('Digite os 8 números do CEP.') }
    setErro(null)
    // carrinho com itens: cota o carrinho; vazio: 1 unidade do produto mais pesado (com medidas cadastradas)
    const ref = [...products].filter((p) => p.ativo && hasDims(p)).sort((a, b) => Number(b.peso_g) - Number(a.peso_g))[0] ?? products.find((p) => p.ativo)
    const itens = lines.length ? lines.map((l) => ({ product_id: l.product_id, qtd: l.qtd })) : ref ? [{ product_id: ref.id, qtd: 1 }] : []
    if (!itens.length) return setErro('O catálogo ainda está carregando. Tente de novo em instantes.')
    const eu = ++seq.current
    setBusy(true)
    try {
      const r = await api.quoteShipping(d, itens)
      if (eu !== seq.current) return
      if (r.modalidade === 'invalido') { setRes(null); return setErro(r.mensagem ?? 'CEP inválido. Confira os 8 números.') }
      // a consulta nem chegou ao servidor (rede, limite de tentativas): é falha, não "frete a combinar"
      if (r.modalidade === 'a_combinar' && !r.quote_id) { setRes(null); return setErro('Não foi possível calcular agora. Confira a internet e tente de novo.') }
      guardarCepCotado(d)   // o checkout abre com este CEP já preenchido
      setRes({ cep: d, r, base: lines.length ? 'carrinho' : 'unidade' })
    } catch {
      if (eu === seq.current) { setRes(null); setErro('Não foi possível calcular agora. Tente de novo.') }
    } finally { if (eu === seq.current) setBusy(false) }
  }

  const r = res?.r

  return (
    <section aria-label="Calcular frete" className="w-full min-w-0">
      {/* opcional: a cotação só abre se o cliente quiser */}
      <button type="button" aria-expanded={aberto} aria-controls={aberto ? 'frete-painel' : undefined} onClick={() => setAberto((v) => !v)}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/[.05] px-6 font-semibold text-white ring-1 ring-[#f5cd6b]/45 backdrop-blur transition hover:bg-white/10 hover:ring-[#f5cd6b]">
        <Truck className="size-4 text-[#ffd977]" aria-hidden="true" /> {titulo}
        <ChevronDown className={cx('size-4 text-white/60 transition', aberto && 'rotate-180')} aria-hidden="true" />
      </button>

      {aberto && (
        <motion.form id="frete-painel" onSubmit={calcular} noValidate initial={reduz ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
          className="glass mt-2 rounded-2xl p-3.5 text-left ring-1 ring-white/10">
          <label htmlFor="frete-cep" className="mb-2 block text-sm font-semibold text-white/90">Digite o seu CEP</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input ref={campo} id="frete-cep" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" maxLength={9}
              value={cep} onChange={(e) => { setCep(maskCep(e.target.value)); setErro(null); setRes(null) }}
              aria-invalid={!!erro} aria-describedby={erro ? 'frete-erro' : undefined}
              className="h-12 w-full min-w-0 rounded-xl bg-white/[.06] px-3.5 text-base tabular-nums text-white ring-1 ring-white/15 placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-cyan-400/60 sm:flex-1" />
            <button type="submit" disabled={busy}
              className="btn-neon inline-flex h-12 w-full shrink-0 items-center justify-center gap-2 rounded-xl px-5 font-semibold disabled:opacity-70 sm:w-auto">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <MapPin className="size-4" aria-hidden="true" />} {busy ? 'Calculando' : 'Calcular'}
            </button>
          </div>
          {erro && <p id="frete-erro" role="alert" className="mt-2 text-sm text-rose-200">{erro}</p>}

          <div aria-live="polite">
            {res && r && <ResultadoFrete r={r} base={res.base} />}
          </div>
        </motion.form>
      )}
    </section>
  )
}
