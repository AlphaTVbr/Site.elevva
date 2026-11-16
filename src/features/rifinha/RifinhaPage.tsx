import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { CheckCircle2, MessageCircle, Medal, Package } from 'lucide-react'
import { api } from '../../lib/api'
import { brl, brPhone, maskPhone, phoneOk, waPhone } from '../../lib/format'
import { Button, Input, cx } from '../../components/ui'
import { usePagina } from '../sorteio/usePagina'
import { RIFINHA, pad2 } from './config'

const COR_MEDALHA = ['text-[#ffd977]', 'text-slate-200', 'text-amber-600']
const lista = (ns: number[]) => ns.map(pad2).join(', ')
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function mensagemErro(r: { erro: string; ocupados?: number[]; restantes?: number }) {
  switch (r.erro) {
    case 'nome_invalido': return 'Informe seu nome (pelo menos 2 letras).'
    case 'telefone_invalido': return 'Telefone inválido. Use DDD + número, ex.: (21) 91234-5678.'
    case 'numero_ocupado': {
      const o = r.ocupados ?? []
      return o.length === 1
        ? `O número ${pad2(o[0])} acabou de ser reservado por outra pessoa. Escolha outro.`
        : `Os números ${lista(o)} acabaram de ser reservados por outras pessoas. Escolha outros.`
    }
    case 'limite_por_telefone':
      return r.restantes
        ? `Cada telefone pode reservar até ${RIFINHA.maxPorPessoa} números. Você ainda pode reservar ${r.restantes}.`
        : `Este telefone já reservou o máximo de ${RIFINHA.maxPorPessoa} números.`
    case 'numero_invalido': return `Escolha de 1 a ${RIFINHA.maxPorPessoa} números.`
    default: return 'Não foi possível concluir agora. Tente novamente em instantes.'
  }
}

/** Página pública da Rifinha: escolha os números, informe nome e telefone. Número reservado some para os outros. */
export function RifinhaPage() {
  usePagina('Rifinha | Elevva Pharma Shop')
  const [ocupados, setOcupados] = useState<number[]>([])
  const [carregou, setCarregou] = useState(false)
  const [escolhidos, setEscolhidos] = useState<number[]>([])
  const [nome, setNome] = useState('')
  const [tel, setTel] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [pronto, setPronto] = useState<{ numeros: number[]; nome: string; zap: string | null } | null>(null)
  const trava = useRef(false)

  const atualizar = useCallback(async () => {
    try {
      const o = await api.rifinha.ocupados()
      setOcupados(o)
      setEscolhidos((e) => e.filter((n) => !o.includes(n))) // número que alguém levou sai da seleção
    } catch { /* mantém o que já está na tela */ }
    setCarregou(true)
  }, [])
  useEffect(() => {
    atualizar()
    const t = setInterval(atualizar, 15_000)
    const vis = () => { if (document.visibilityState === 'visible') atualizar() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [atualizar])

  function alternar(n: number) {
    setErro(null)
    setEscolhidos((e) => {
      if (e.includes(n)) return e.filter((x) => x !== n)
      if (e.length >= RIFINHA.maxPorPessoa) { setErro(`Você pode escolher até ${RIFINHA.maxPorPessoa} números por vez.`); return e }
      return [...e, n].sort((a, b) => a - b)
    })
  }

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault()
    if (trava.current) return
    setErro(null)
    const nm = nome.trim().replace(/\s+/g, ' ')
    if (!escolhidos.length) return setErro('Escolha pelo menos um número.')
    if (nm.length < 2) return setErro(mensagemErro({ erro: 'nome_invalido' }))
    if (!phoneOk(tel)) return setErro(mensagemErro({ erro: 'telefone_invalido' }))
    trava.current = true
    setEnviando(true)
    try {
      const r = await api.rifinha.reservar(escolhidos, nm, brPhone(tel))
      if (r.ok) {
        let zap: string | null = null
        try { zap = waPhone((await api.getSettings()).whatsapp_loja) || null } catch { /* sem botão de WhatsApp */ }
        setPronto({ numeros: r.numeros, nome: nm, zap })
        setEscolhidos([])
      } else {
        setErro(mensagemErro(r))
      }
      await atualizar()
    } catch (e) {
      setErro(e instanceof Error ? e.message : mensagemErro({ erro: 'desconhecido' }))
    } finally {
      trava.current = false
      setEnviando(false)
    }
  }

  const total = escolhidos.length * RIFINHA.preco
  const livres = RIFINHA.total - ocupados.length
  const pct = Math.round((ocupados.length / RIFINHA.total) * 100)

  return (
    <main className="mx-auto min-h-dvh w-full max-w-md px-4 py-10">
      <header className="text-center">
        <img src="/elevva-512.webp" alt="Elevva Pharma Shop" width={96} height={96} className="gold-ring mx-auto size-24 rounded-full" />
        <h1 className="mt-6 font-display text-4xl font-bold tracking-wide text-gold">Rifinha</h1>
        <p className="mt-2 text-lg text-white/90">{brl(RIFINHA.preco)} por número</p>
      </header>

      <section aria-label="Prêmios" className="glass relative mt-7 rounded-3xl p-5">
        <ul className="flex flex-col gap-3">
          {RIFINHA.premios.map((p, i) => (
            <li key={p.ordem} className="flex items-start gap-3">
              <Medal className={cx('mt-0.5 size-6 shrink-0', COR_MEDALHA[i])} aria-hidden="true" />
              <p className="text-[15px] leading-snug text-white/90"><strong className="font-semibold text-white">{p.ordem}º prêmio:</strong> {cap(p.texto)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 flex items-center gap-2 border-t border-white/10 pt-3 text-sm text-white/55"><Package className="size-4 shrink-0" aria-hidden="true" /> {RIFINHA.frete}</p>
      </section>

      {pronto ? (
        <motion.section initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} role="status" className="glass mt-6 rounded-3xl p-6 text-center">
          <CheckCircle2 className="mx-auto size-14 text-emerald-300" />
          <h2 className="mt-3 font-display text-2xl">Números reservados!</h2>
          <p className="mt-1 text-sm text-white/70">{pronto.nome}, seus números:</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {pronto.numeros.map((n) => (
              <span key={n} className="grid h-11 w-12 place-items-center rounded-xl bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-lg font-bold tabular-nums text-[#1f0f24]">{pad2(n)}</span>
            ))}
          </div>
          <p className="mt-4 text-lg font-semibold">{brl(pronto.numeros.length * RIFINHA.preco)}</p>
          <p className="mt-1 text-sm text-white/60">Para confirmar seus números, finalize o pagamento com a gente pelo WhatsApp.</p>
          {pronto.zap && (
            <a href={`https://wa.me/${pronto.zap}?text=${encodeURIComponent(`Olá! Reservei na Rifinha os números ${lista(pronto.numeros)} (${brl(pronto.numeros.length * RIFINHA.preco)}). Meu nome é ${pronto.nome}.`)}`}
              target="_blank" rel="noreferrer"
              className="btn-neon mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold text-white">
              <MessageCircle className="size-5" /> Falar no WhatsApp
            </a>
          )}
          <Button variant="ghost" className="mt-3 w-full" onClick={() => setPronto(null)}>Reservar mais números</Button>
        </motion.section>
      ) : (
        <>
          <section aria-label="Números" className="mt-6">
            <div className="mb-2 flex items-baseline justify-between text-sm">
              <h2 className="font-display text-lg text-white">Escolha seus números</h2>
              <span className="text-white/55" aria-live="polite">{carregou ? `${livres} livres de ${RIFINHA.total}` : 'Carregando…'}</span>
            </div>
            <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              <div className="h-full rounded-full bg-gradient-to-r from-[#f5cd6b] to-violet-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="grid grid-cols-5 gap-2 sm:grid-cols-8 sm:max-w-none">
              {Array.from({ length: RIFINHA.total }, (_, i) => i + 1).map((n) => {
                const ocupado = ocupados.includes(n)
                const sel = escolhidos.includes(n)
                return (
                  <button key={n} type="button" disabled={ocupado || enviando} onClick={() => alternar(n)} aria-pressed={sel}
                    aria-label={`Número ${pad2(n)}, ${ocupado ? 'ocupado' : sel ? 'escolhido' : 'disponível'}`}
                    className={cx('h-12 rounded-xl text-lg font-semibold tabular-nums transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5cd6b]',
                      ocupado ? 'cursor-not-allowed bg-white/[.02] text-white/25 line-through ring-1 ring-white/5'
                        : sel ? 'bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] font-bold text-[#1f0f24] ring-2 ring-[#ffd977]'
                        : 'bg-white/5 text-white ring-1 ring-[#f5cd6b]/30 hover:ring-[#f5cd6b]')}>
                    {pad2(n)}
                  </button>
                )
              })}
            </div>
            <p className="mt-3 text-xs text-white/45">Números riscados já foram reservados.</p>
          </section>

          <form onSubmit={enviar} noValidate className="glass relative mt-6 flex flex-col gap-4 rounded-3xl p-6">
            <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
            <div aria-live="polite" className="text-center">
              {escolhidos.length ? (
                <>
                  <div className="text-sm text-white/60">Você escolheu</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums text-[#ffd977]">{lista(escolhidos)}</div>
                  <div className="mt-1 text-base font-semibold">{escolhidos.length} {escolhidos.length === 1 ? 'número' : 'números'}: {brl(total)}</div>
                </>
              ) : <div className="text-sm text-white/55">Toque nos números que você quer.</div>}
            </div>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Seu nome</span>
              <Input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" maxLength={80} placeholder="Como você se chama?" disabled={enviando} className="h-13 focus:ring-[#f5cd6b]/70" />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Seu WhatsApp</span>
              <Input value={tel} onChange={(e) => setTel(maskPhone(e.target.value))} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(00) 00000-0000" disabled={enviando} className="h-13 focus:ring-[#f5cd6b]/70" />
            </label>
            {erro && <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}
            <Button type="submit" size="lg" loading={enviando} disabled={!escolhidos.length}>
              {escolhidos.length > 1 ? `Reservar ${escolhidos.length} números` : 'Reservar número'}
            </Button>
          </form>
        </>
      )}
    </main>
  )
}
