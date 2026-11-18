import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ClipboardCopy, RefreshCw, Trash2, Trophy } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { Button, cx, toast } from '../../components/ui'
import { maskPhone, waPhone } from '../../lib/format'
import type { RifinhaNumero } from '../../lib/api/rifinha'
import { aleatorio, reduzMovimento, sortear } from '../sorteio/aleatorio'
import { MEDALHAS, RIFINHA, pad2 } from './config'
import { resultadoGrupo } from './modelo'

type Resultado = (RifinhaNumero | null)[]
const CHAVE = 'elevva-rifinha-sorteio'
const VALIDADE = 24 * 3600 * 1000

/** O resultado fica guardado neste aparelho por 24 h, para não se perder se a página recarregar. */
function ler(): { resultado: Resultado; sorteados: number[] } | null {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) ?? 'null')
    if (!v || Date.now() - v.quando > VALIDADE || !Array.isArray(v.resultado)) return null
    return { resultado: v.resultado, sorteados: Array.isArray(v.sorteados) ? v.sorteados : [] }
  } catch { return null }
}
function guardar(resultado: Resultado | null, sorteados: number[]) {
  try { if (resultado) localStorage.setItem(CHAVE, JSON.stringify({ resultado, sorteados, quando: Date.now() })); else localStorage.removeItem(CHAVE) } catch { /* noop */ }
}

async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); return } catch { /* usa o jeito antigo */ }
  const ta = document.createElement('textarea')
  ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('Não consegui copiar. Selecione o texto e copie manualmente.')
}

/** Sorteio dos prêmios da rifinha entre os números pagos (ou também os reservados). O sorteio é feito no navegador, sem viés. */
export function SorteadorRifinha({ dados, premios }: { dados: RifinhaNumero[]; premios: string[] }) {
  const [incluirNaoPagos, setIncluirNaoPagos] = useState(false)
  const [girando, setGirando] = useState(false)
  const [nomeAtual, setNomeAtual] = useState('')
  const inicial = useMemo(ler, [])
  const [resultado, setResultado] = useState<Resultado>(inicial?.resultado ?? [])
  const [sorteados, setSorteados] = useState<number[]>(inicial?.sorteados ?? [])
  const [copiado, setCopiado] = useState(false)
  const ticker = useRef<ReturnType<typeof setInterval>>()
  const fim = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => { clearInterval(ticker.current); clearTimeout(fim.current) }, [])

  const elegiveis = useMemo(() => dados.filter((p) => incluirNaoPagos || p.pago), [dados, incluirNaoPagos])
  const qtd = premios.length
  /** O resultado guardado é só a lista de ganhadores: o "pago" e a reserva vêm sempre dos dados atuais. */
  const vivo = useMemo(() => resultado.map((r) => {
    if (!r) return null
    const atual = dados.find((d) => d.numero === r.numero && d.telefone === r.telefone)
    return atual ? { ...atual, perdeu: false } : { ...r, perdeu: true }   // perdeu = a reserva venceu ou foi liberada depois do sorteio
  }), [resultado, dados])
  const haResultado = resultado.some(Boolean)

  /** Suspense de ~3 s com os números passando e depois aplica o resultado (pulado para quem prefere menos movimento). */
  function girar(aplicar: () => void) {
    const concluir = () => { clearInterval(ticker.current); setGirando(false); aplicar() }
    if (reduzMovimento()) return concluir()
    setGirando(true)
    ticker.current = setInterval(() => { const p = elegiveis[aleatorio(elegiveis.length)]; setNomeAtual(`${pad2(p.numero)}  ${p.nome}`) }, 70)
    fim.current = setTimeout(concluir, 3000)
  }
  function guardarTudo(r: Resultado, s: number[]) { setResultado(r); setSorteados(s); guardar(r, s) }

  function sortearTodos() {
    if (girando || !elegiveis.length) return
    const escolhidos = sortear(elegiveis, Math.min(qtd, elegiveis.length))
    girar(() => guardarTudo(Array.from({ length: qtd }, (_, i) => escolhidos[i] ?? null), escolhidos.map((p) => p.numero)))
  }
  function sortearUm(i: number) {
    if (girando) return
    const candidatos = elegiveis.filter((p) => !sorteados.includes(p.numero))
    if (!candidatos.length) return toast.err(new Error('Não há mais números para sortear neste prêmio.'))
    const novo = candidatos[aleatorio(candidatos.length)]
    girar(() => guardarTudo(Array.from({ length: qtd }, (_, k) => (k === i ? novo : resultado[k] ?? null)), [...sorteados, novo.numero]))
  }
  async function copiarResultado() {
    try { await copiar(resultadoGrupo(Array.from({ length: qtd }, (_, i) => (vivo[i] && !vivo[i]!.perdeu ? vivo[i] : null)), premios)); toast.ok('Resultado copiado. É só colar no grupo.'); setCopiado(true); setTimeout(() => setCopiado(false), 2500) }
    catch (e) { toast.err(e) }
  }
  function limpar() { guardarTudo([], []) ; guardar(null, []) }

  const msgGanhador = (g: RifinhaNumero, i: number) =>
    `🎉 Parabéns, ${g.nome.split(' ')[0]}! 🎉\n\nO seu número *${pad2(g.numero)}* foi sorteado na Rifinha da Elevva Pharma Shop e você ganhou o ${i + 1}º prêmio:\n🏆 *${premios[i]}*\n\n📦 ${RIFINHA.frete} Me responde aqui que combinamos a entrega.\nObrigado por participar! 💜`

  return (
    <section className="glass relative mt-4 rounded-3xl p-5">
      <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
      <h2 className="font-display text-xl font-bold text-gold">Sortear os prêmios</h2>
      <p className="mt-2 text-sm text-white/65" aria-live="polite">
        {elegiveis.length
          ? `Concorrem ${elegiveis.length} ${elegiveis.length === 1 ? 'número' : 'números'}${incluirNaoPagos ? ' (pagos e reservados)' : ' pagos'} ${qtd === 1 ? 'ao prêmio' : `aos ${qtd} prêmios`}. Cada número vale uma chance e ganha, no máximo, um prêmio.`
          : incluirNaoPagos ? 'Ainda não há números reservados.' : 'Marque pelo menos um número como pago para sortear.'}
      </p>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-white/75">
        <input type="checkbox" checked={incluirNaoPagos} disabled={girando} onChange={(e) => setIncluirNaoPagos(e.target.checked)} className="size-4 accent-[#f5cd6b]" />
        Incluir também os números reservados sem pagamento
      </label>
      {elegiveis.length > 0 && elegiveis.length < qtd && (
        <p className="mt-2 text-xs text-amber-200">Há só {elegiveis.length} {elegiveis.length === 1 ? 'número' : 'números'} para {qtd} prêmios: os últimos ficam sem ganhador.</p>
      )}

      <Button size="lg" className="mt-4 w-full" onClick={sortearTodos} loading={girando} disabled={!elegiveis.length}>
        <Trophy className="size-5" /> {haResultado ? 'Sortear tudo de novo' : `Sortear ${qtd === 1 ? 'o prêmio' : `os ${qtd} prêmios`}`}
      </Button>

      <div aria-live="polite">
        {girando && <div className="mt-6 grid h-20 place-items-center overflow-hidden text-center text-2xl font-semibold tabular-nums text-white/90">{nomeAtual}</div>}
        <AnimatePresence>
          {!girando && haResultado && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
              <ol className="flex flex-col gap-3">
                {premios.map((texto, i) => {
                  const g = vivo[i] ?? null
                  return (
                    <li key={i} className={cx('rounded-2xl px-4 py-3 ring-1', g ? 'bg-[#f5cd6b]/10 ring-[#f5cd6b]/40' : 'bg-white/[.03] ring-white/10')}>
                      <div className="flex items-start gap-2 text-sm text-white/70"><span aria-hidden="true">{MEDALHAS[i] ?? '🏅'}</span><span><strong className="font-medium text-white">{i + 1}º prêmio:</strong> {texto}</span></div>
                      {g ? (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                          <span className="grid h-11 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-lg font-bold tabular-nums text-[#1f0f24]">{pad2(g.numero)}</span>
                          <div className="min-w-[8rem] flex-1">
                            <div className="break-words text-lg font-semibold leading-snug">{g.nome}</div>
                            <div className="text-sm tabular-nums text-white/60">{maskPhone(g.telefone)} {g.perdeu ? <span className="ml-1 text-rose-300">(reserva liberada: sorteie de novo)</span> : !g.pago && <span className="ml-1 text-amber-300">(ainda sem pagar)</span>}</div>
                          </div>
                          <div className="ml-auto flex shrink-0 items-center gap-2">
                            {!g.perdeu && (
                            <a href={`https://wa.me/${waPhone(g.telefone)}?text=${encodeURIComponent(msgGanhador(g, i))}`} target="_blank" rel="noreferrer" aria-label={`Avisar ${g.nome} no WhatsApp`} title="Avisar o ganhador no WhatsApp"
                              className="grid size-10 place-items-center rounded-full bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30"><WhatsAppIcon className="size-5" /></a>
                            )}
                            <button type="button" onClick={() => sortearUm(i)} disabled={girando} aria-label={`Sortear de novo o ${i + 1}º prêmio`} title="Sortear só este prêmio de novo (ex.: o ganhador não apareceu)"
                              className="grid size-10 place-items-center rounded-full text-white/60 ring-1 ring-white/15 transition hover:bg-white/10 hover:text-white disabled:opacity-50"><RefreshCw className="size-4" /></button>
                          </div>
                        </div>
                      ) : <p className="mt-2 text-sm text-white/45">Sem ganhador (não havia números suficientes).</p>}
                    </li>
                  )
                })}
              </ol>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button onClick={copiarResultado} className="flex-1">{copiado ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />} {copiado ? 'Copiado!' : 'Copiar resultado para o grupo'}</Button>
                <Button variant="ghost" onClick={limpar}><Trash2 className="size-4" /> Limpar resultado</Button>
              </div>
              <p className="mt-3 text-xs text-white/45">O resultado fica guardado só neste aparelho por 24 horas.</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  )
}
