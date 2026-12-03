import { useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { CheckCircle2, Heart } from 'lucide-react'
import { api } from '../../lib/api'
import { brPhone, maskPhone, phoneOk } from '../../lib/format'
import { Button, Input } from '../../components/ui'
import { usePagina } from '../../lib/usePagina'

const MSG_ERRO: Record<string, string> = {
  nome_invalido: 'Informe seu nome (pelo menos 2 letras).',
  telefone_invalido: 'Telefone inválido. Use DDD + número, ex.: (21) 91234-5678.',
  ja_cadastrado: 'Este telefone já está na lista. Você já está participando!',
  desconhecido: 'Não foi possível concluir agora. Tente novamente em instantes.',
}

/** Selo: o logo da marca com uma inscrição dourada girando devagar em volta (único movimento da página). */
function Selo() {
  return (
    <div className="relative mx-auto size-44" aria-hidden="true">
      <div className="absolute inset-[18%] rounded-full bg-gradient-to-tr from-[#f5cd6b]/25 to-violet-500/25 blur-2xl" />
      <svg viewBox="0 0 200 200" className="absolute inset-0 size-full animate-[spin_60s_linear_infinite] motion-reduce:animate-none">
        <defs><path id="selo-circulo" d="M100,100 m-88,0 a88,88 0 1,1 176,0 a88,88 0 1,1 -176,0" /></defs>
        <text fill="#e9b949" fillOpacity="0.9" fontSize="9.5" fontFamily="Cinzel, serif" fontWeight="600">
          <textPath href="#selo-circulo" textLength="548" lengthAdjust="spacing">
            Um presente de gratidão  ✦  para quem evolui com a gente  ✦  Sua evolução começa com uma escolha  ✦
          </textPath>
        </text>
      </svg>
      <img src="/pwa-512x512.png" alt="" width={112} height={112} className="gold-ring absolute inset-[21%] size-[58%] rounded-full" />
    </div>
  )
}

/** Página pública da "lista misteriosa": só nome e telefone, sem nada da loja. */
export function SorteioPage() {
  usePagina('Lista misteriosa | Elevva Pharma Shop')
  const [nome, setNome] = useState('')
  const [tel, setTel] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [pronto, setPronto] = useState(false)
  const trava = useRef(false) // bloqueia duplo clique mesmo antes do React redesenhar

  async function enviar(e: React.FormEvent) {
    e.preventDefault()
    if (trava.current) return
    setErro(null)
    const n = nome.trim().replace(/\s+/g, ' ')
    if (n.length < 2) return setErro(MSG_ERRO.nome_invalido)
    if (!phoneOk(tel)) return setErro(MSG_ERRO.telefone_invalido)
    trava.current = true
    setEnviando(true)
    try {
      const r = await api.sorteio.inscrever(n, brPhone(tel))
      if (r.ok) setPronto(true)
      else setErro(MSG_ERRO[r.erro] ?? MSG_ERRO.desconhecido)
    } catch (err) {
      setErro(err instanceof Error ? err.message : MSG_ERRO.desconhecido)
    } finally {
      trava.current = false
      setEnviando(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md">
        <Selo />

        <header className="mt-5 text-center">
          <h1 className="font-display text-[2rem] font-bold leading-tight tracking-wide text-gold sm:text-4xl">Lista misteriosa</h1>
          <p className="mx-auto mt-3 max-w-sm text-base leading-relaxed text-white/90 sm:text-lg">
            Um presente de gratidão para quem caminha com a gente.
          </p>
          <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-white/60">
            Evoluir é uma escolha diária, e você escolheu continuar. Entre na lista e boa sorte!
          </p>
        </header>

        <div className="glass relative mt-7 rounded-3xl p-6">
          <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
          {pronto ? (
            <motion.div initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} role="status"
              className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="size-14 text-emerald-300" />
              <h2 className="font-display text-2xl">Você está na lista!</h2>
              <p className="text-sm text-white/70">Seu cadastro foi recebido. É só aguardar o resultado.</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-[#ffd977]"><Heart className="size-4" /> Gratidão por estar com a Elevva.</p>
            </motion.div>
          ) : (
            <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-white/75">Seu nome</span>
                <Input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" maxLength={80}
                  placeholder="Como você se chama?" disabled={enviando} className="h-13 focus:ring-[#f5cd6b]/70" />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-white/75">Seu WhatsApp</span>
                <Input value={tel} onChange={(e) => setTel(maskPhone(e.target.value))} type="tel" inputMode="tel"
                  autoComplete="tel-national" placeholder="(00) 00000-0000" disabled={enviando} className="h-13 focus:ring-[#f5cd6b]/70" />
              </label>
              {erro && <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}
              <Button type="submit" size="lg" loading={enviando}>Participar</Button>
              <p className="text-center text-xs leading-relaxed text-white/45">Usamos seu nome e telefone apenas para esta dinâmica.</p>
            </form>
          )}
        </div>
      </div>
    </main>
  )
}
