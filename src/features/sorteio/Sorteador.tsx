import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Trophy } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { maskPhone, waPhone } from '../../lib/format'
import type { SorteioParticipante } from '../../lib/api/sorteio'
import { Button } from '../../components/ui'

/** Número inteiro em [0, max) sem viés, usando o gerador seguro do navegador. */
function aleatorio(max: number) {
  const buf = new Uint32Array(1)
  const limite = Math.floor(0x100000000 / max) * max
  do { crypto.getRandomValues(buf) } while (buf[0] >= limite)
  return buf[0] % max
}

/** Sorteia n pessoas diferentes (embaralhamento de Fisher-Yates). */
function sortear<T>(lista: T[], n: number): T[] {
  const a = [...lista]
  for (let i = a.length - 1; i > 0; i--) {
    const j = aleatorio(i + 1);
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, n)
}

const reduzMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const msgZap = (nome: string) =>
  `Parabéns, ${nome.split(' ')[0]}! Você foi sorteado(a) na Lista Misteriosa da Elevva Pharma Shop. Obrigado por estar com a gente!`

/** Sorteador do painel: escolhe ganhadores entre os participantes da lista. O resultado fica só na tela. */
export function Sorteador({ lista }: { lista: SorteioParticipante[] }) {
  const [qtd, setQtd] = useState(1)
  const [semRepetir, setSemRepetir] = useState(true)
  const [girando, setGirando] = useState(false)
  const [nomeAtual, setNomeAtual] = useState('')
  const [ganhadores, setGanhadores] = useState<SorteioParticipante[]>([])
  const [jaGanharam, setJaGanharam] = useState<Set<string>>(new Set())
  const timer = useRef<ReturnType<typeof setInterval>>()
  const fim = useRef<ReturnType<typeof setTimeout>>()
  // se a tela for fechada no meio do sorteio, para tudo (sem atualizar estado de tela que não existe mais)
  useEffect(() => () => { clearInterval(timer.current); clearTimeout(fim.current) }, [])

  const elegiveis = semRepetir ? lista.filter((p) => !jaGanharam.has(p.id)) : lista
  const max = Math.max(1, Math.min(10, elegiveis.length))
  const n = Math.min(Math.max(1, qtd), max)

  function rodar() {
    if (girando || elegiveis.length === 0) return
    const escolhidos = sortear(elegiveis, n)
    const concluir = () => {
      clearInterval(timer.current)
      setGanhadores(escolhidos)
      setJaGanharam((s) => new Set([...s, ...escolhidos.map((p) => p.id)]))
      setGirando(false)
    }
    if (reduzMovimento()) return concluir()
    setGirando(true)
    setGanhadores([])
    timer.current = setInterval(() => setNomeAtual(lista[aleatorio(lista.length)].nome), 70)
    fim.current = setTimeout(concluir, 3000)
  }

  const acabaram = semRepetir && lista.length > 0 && elegiveis.length === 0

  return (
    <section className="glass relative mt-4 rounded-3xl p-6">
      <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
      <h2 className="font-display text-xl font-bold text-gold">Sortear</h2>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        <label className="flex items-center gap-2 text-sm text-white/75">
          Ganhadores
          <input type="number" inputMode="numeric" min={1} max={max} value={n} disabled={girando}
            onChange={(e) => setQtd(Number(e.target.value) || 1)}
            className="h-10 w-16 rounded-xl bg-white/5 px-3 text-center ring-1 ring-white/10 outline-none focus:ring-2 focus:ring-[#f5cd6b]/70" />
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-white/75">
          <input type="checkbox" checked={semRepetir} disabled={girando} onChange={(e) => setSemRepetir(e.target.checked)} className="size-4 accent-[#f5cd6b]" />
          Não repetir quem já ganhou
        </label>
      </div>

      <Button size="lg" className="mt-5 w-full" onClick={rodar} loading={girando} disabled={elegiveis.length === 0}>
        <Trophy className="size-5" /> {ganhadores.length ? 'Sortear de novo' : 'Sortear'}
      </Button>
      {acabaram && <p className="mt-3 text-center text-sm text-white/55">Todos já foram sorteados. Desmarque "Não repetir" para sortear de novo.</p>}

      <div aria-live="polite">
        {girando && (
          <div className="mt-6 grid h-20 place-items-center overflow-hidden text-center font-display text-2xl text-white/90">{nomeAtual}</div>
        )}
        <AnimatePresence>
          {!girando && ganhadores.length > 0 && (
            <motion.ol initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-6 flex flex-col gap-3">
              {ganhadores.map((p, i) => (
                <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-[#f5cd6b]/10 px-4 py-3 ring-1 ring-[#f5cd6b]/40">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#f5cd6b]/20 font-display text-[#ffd977]">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-lg font-semibold">{p.nome}</div>
                    <div className="text-sm tabular-nums text-white/60">{maskPhone(p.telefone)}</div>
                  </div>
                  <a href={`https://wa.me/${waPhone(p.telefone)}?text=${encodeURIComponent(msgZap(p.nome))}`} target="_blank" rel="noreferrer"
                    aria-label={`Chamar ${p.nome} no WhatsApp`}
                    className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30">
                    <WhatsAppIcon className="size-5" />
                  </a>
                </li>
              ))}
            </motion.ol>
          )}
        </AnimatePresence>
      </div>
      {ganhadores.length > 0 && !girando && <p className="mt-3 text-xs text-white/40">O resultado fica só nesta tela. Anote os ganhadores antes de sair.</p>}
    </section>
  )
}
