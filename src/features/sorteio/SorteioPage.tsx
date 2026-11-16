import { useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { CheckCircle2, Heart } from 'lucide-react'
import { api } from '../../lib/api'
import { brPhone, maskPhone, phoneOk } from '../../lib/format'
import { Button, Card, Field, Input } from '../../components/ui'

const MSG_ERRO: Record<string, string> = {
  nome_invalido: 'Informe seu nome (pelo menos 2 letras).',
  telefone_invalido: 'Telefone inválido. Use DDD + número, ex.: (21) 91234-5678.',
  ja_cadastrado: 'Este telefone já está na lista. Você já está participando!',
  desconhecido: 'Não foi possível concluir agora. Tente novamente em instantes.',
}

/** Página pública da "lista misteriosa": só nome e telefone, sem nada da loja. */
export function SorteioPage() {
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
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
        <div className="mb-6 text-center">
          {/* logo da marca (sem link para a loja: esta página é separada) */}
          <img src="/elevva-512.webp" alt="Elevva Pharma Shop" width={112} height={112} className="gold-ring mx-auto size-28 rounded-full" />

          <h1 className="mt-7 font-display text-3xl font-bold tracking-wide text-gold">Lista misteriosa</h1>
          <p className="mx-auto mt-3 max-w-xs text-[15px] leading-relaxed text-white/80">
            Um presente de gratidão para quem caminha com a gente. Cada passo seu é a prova de que
            <span className="text-[#ffd977]"> evoluir é uma escolha diária</span>, e você escolheu continuar.
          </p>
          <p className="mx-auto mt-2 max-w-xs text-sm text-white/55">Obrigado por fazer parte da nossa história. Entre na lista e boa sorte!</p>
        </div>
        <Card className="p-6">
          {pronto ? (
            <div role="status" className="flex flex-col items-center gap-3 py-4 text-center">
              <CheckCircle2 className="size-14 text-emerald-300" />
              <h2 className="font-display text-xl">Você está na lista!</h2>
              <p className="text-sm text-white/70">Seu cadastro foi recebido. É só aguardar o resultado.</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-[#ffd977]"><Heart className="size-4" /> Gratidão por estar com a Elevva. Sua evolução continua!</p>
            </div>
          ) : (
            <form onSubmit={enviar} noValidate className="flex flex-col gap-4">
              <Field label="Nome">
                <Input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" maxLength={80}
                  placeholder="Seu nome" disabled={enviando} />
              </Field>
              <Field label="Telefone (WhatsApp)">
                <Input value={tel} onChange={(e) => setTel(maskPhone(e.target.value))} type="tel" inputMode="tel"
                  autoComplete="tel-national" placeholder="(00) 00000-0000" disabled={enviando} />
              </Field>
              {erro && <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}
              <Button type="submit" size="lg" loading={enviando} className="mt-1">Participar</Button>
            </form>
          )}
        </Card>
      </motion.div>
    </div>
  )
}
