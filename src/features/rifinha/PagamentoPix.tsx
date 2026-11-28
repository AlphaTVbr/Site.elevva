import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Check, CheckCircle2, ClipboardCopy, Clock, Heart, QrCode } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { brl, maskPhone } from '../../lib/format'
import { Button, cx } from '../../components/ui'
import { RIFINHA, pad2 } from './config'
import { pixPayload, rotuloTipo, type PixConfig } from './pix'

async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); return } catch { /* usa o jeito antigo */ }
  const ta = document.createElement('textarea')
  ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('copy')
}

/** QR Code só é carregado se a pessoa abrir (a maioria paga com o copia e cola, no próprio celular). */
function Qr({ payload }: { payload: string }) {
  const [img, setImg] = useState<string | null>(null)
  const [falhou, setFalhou] = useState(false)
  useEffect(() => {
    let vivo = true
    import('qrcode').then((m) => m.toDataURL(payload, { margin: 1, width: 240 })).then((u) => { if (vivo) setImg(u) }).catch(() => { if (vivo) setFalhou(true) })
    return () => { vivo = false }
  }, [payload])
  if (falhou) return <p role="alert" className="rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-100 ring-1 ring-amber-400/40">Não foi possível gerar o QR Code agora. Use o botão "Copiar código Pix" acima.</p>
  return img ? <img src={img} alt="QR Code do Pix" width={240} height={240} className="mx-auto rounded-xl bg-white p-1" /> : <div className="mx-auto size-60 animate-pulse rounded-xl bg-white/10" />
}

const DURACAO_MS = 5 * 60 * 1000

/** Relógio de 5 minutos em anel, contando ao vivo. É só um aviso visual: a reserva em si não é liberada por ele. */
function Relogio({ expiraEm, onFim }: { expiraEm: number; onFim: () => void }) {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 250)
    const vis = () => setAgora(Date.now())
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [])
  const resta = Math.min(DURACAO_MS, Math.max(0, expiraEm - agora))
  const seg = Math.ceil(resta / 1000)
  const texto = `${String(Math.floor(seg / 60)).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`
  const fim = resta === 0
  // chegou a zero: pede ao servidor a situação já e a cada 5 s (a tela troca sozinha quando a reserva for liberada)
  useEffect(() => { if (!fim) return; onFim(); const t = setInterval(onFim, 5000); return () => clearInterval(t) }, [fim, onFim])
  const urgente = !fim && seg <= 60
  const R = 42, C = 2 * Math.PI * R
  const cor = fim ? 'stroke-rose-400' : urgente ? 'stroke-amber-300' : 'stroke-emerald-300'
  return (
    <div className="mt-4 flex flex-col items-center" role="timer" aria-label={fim ? 'Tempo esgotado' : `Faltam ${Math.floor(seg / 60)} minutos e ${seg % 60} segundos para pagar`}>
      <div className="relative size-28">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
          <circle cx="50" cy="50" r={R} fill="none" strokeWidth="7" className="stroke-white/10" />
          <circle cx="50" cy="50" r={R} fill="none" strokeWidth="7" strokeLinecap="round" className={cx(cor, 'transition-[stroke-dashoffset] duration-300')}
            strokeDasharray={C} strokeDashoffset={C * (1 - resta / DURACAO_MS)} />
        </svg>
        <div className={cx('absolute inset-0 grid place-items-center font-display text-2xl font-bold tabular-nums', fim ? 'text-rose-200' : urgente ? 'text-amber-200' : 'text-white')}>{texto}</div>
      </div>
      {fim ? (
        <p className="mt-2 text-sm text-rose-100">Tempo esgotado. Se já pagou, toque em "Já paguei" e envie o comprovante.</p>
      ) : (
        <p className={cx('mt-2 text-sm', urgente ? 'text-amber-100' : 'text-white/70')}>Você tem 5 minutos para pagar</p>
      )}
    </div>
  )
}

/** Passo seguinte à reserva: pagar o Pix com o valor já preenchido e avisar no WhatsApp. */
/** Botão flutuante e colorido, sempre visível embaixo da tela: volta à escolha de números sem apagar a reserva nem o Pix. */
function BotaoVoltar({ onClick, travado }: { onClick: () => void; travado: boolean }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <button type="button" onClick={onClick} aria-label="Voltar para escolher mais números"
        className={cx('btn-neon inline-flex h-12 items-center gap-2 rounded-full px-6 font-semibold text-white shadow-[0_10px_34px_-6px_rgba(155,48,255,.8)] transition active:scale-95',
          travado ? 'pointer-events-none' : 'pointer-events-auto')}>
        <ArrowLeft className="size-5" aria-hidden="true" /> Voltar
      </button>
    </div>
  )
}

export function PagamentoPix({ preco = RIFINHA.preco, numeros, nome, pix, zap, expiraEm, expirou, confirmado, pagos = [], onFim, onNovo, jaPaguei, onJaPaguei, onVerPix, onVoltar }: {
  /** Preço por número (vem do servidor; sem ele usa o padrão) */
  preco?: number
  numeros: number[]; nome: string; pix: PixConfig | null; zap: string | null
  /** Momento (ms) em que a reserva vence: o relógio de 5 min conta até ele */
  expiraEm: number
  /** A reserva venceu sem pagamento e os números voltaram para a lista */
  expirou: boolean
  /** A equipe já confirmou o pagamento: não há mais prazo */
  confirmado: boolean
  /** Números desta tela que a equipe já marcou como pagos: aparecem com ✓ e não entram no valor */
  pagos?: number[]
  /** O relógio chegou a zero: confirmar com o servidor */
  onFim: () => void
  /** Escolher números de novo (descarta esta reserva vencida) */
  onNovo: () => void
  /** A pessoa tocou em "Já paguei": mostra o agradecimento com o botão do comprovante */
  jaPaguei: boolean; onJaPaguei: () => void
  /** "Ver o Pix de novo" (volta do agradecimento para o pagamento) */
  onVerPix: () => void
  /** Botão flutuante "Voltar": sai desta tela e leva à escolha de números, mantendo a reserva */
  onVoltar: () => void
}) {
  const [copiado, setCopiado] = useState<'codigo' | 'chave' | null>(null)
  const [falhou, setFalhou] = useState(false)
  const [qrAberto, setQrAberto] = useState(false)   // o QR (biblioteca de 70 KB) só é montado e baixado se a pessoa abrir
  const topo = useRef<HTMLElement>(null)
  // toque duplo no celular: o 2º toque cairia no botão que acabou de aparecer no mesmo lugar. Ignora toques por 0,5 s após cada troca de tela.
  const [travado, setTravado] = useState(true)
  useEffect(() => { setTravado(true); const t = setTimeout(() => setTravado(false), 500); return () => clearTimeout(t) }, [jaPaguei])
  // a trava liga NO MESMO instante do toque (e não só depois que a tela troca), para não sobrar janela entre os dois toques
  const trocar = (acao: () => void) => () => { setTravado(true); acao() }
  // o pagamento é o passo importante: leva a pessoa até ele (sem animação para quem prefere menos movimento)
  useEffect(() => { topo.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [jaPaguei, expirou])
  // valor e mensagens só com o que falta pagar (número já confirmado pela equipe não é cobrado de novo)
  const devidos = confirmado ? numeros : numeros.filter((n) => !pagos.includes(n))
  const total = devidos.length * preco
  const lista = devidos.map(pad2).join(', ')
  const payload = pix ? pixPayload(pix, total) : ''
  const chaveExibida = pix?.tipo === 'telefone' ? maskPhone(pix.chave.replace(/^\+55/, '')) : pix?.chave

  async function copia(texto: string, qual: 'codigo' | 'chave') {
    try { await copiar(texto); setFalhou(false); setCopiado(qual); setTimeout(() => setCopiado(null), 2500) } catch { setFalhou(true) }
  }
  // o comprovante vai para o contato definido pelo ADM; sem contato, para o WhatsApp da loja
  const destino = pix?.contato_whatsapp || zap
  const quem = pix?.contato_nome?.trim() || ''
  const msgZap = `Olá${quem ? `, ${quem}` : ''}! 💜 Fiz o Pix da Rifinha.\n\n🎟️ Números: ${lista}\n💰 Valor: ${brl(total)}\n👤 Nome: ${nome}\n\nSegue o comprovante 👇`

  const linkComprovante = destino ? `https://wa.me/${destino}?text=${encodeURIComponent(msgZap)}` : null

  if (expirou) {
    const msgExp = `Olá${quem ? `, ${quem}` : ''}! A minha reserva da Rifinha expirou ⏱️\n\n🎟️ Números: ${lista} (${brl(total)})\n👤 Nome: ${nome}\n\n${jaPaguei ? 'Já fiz o Pix, segue o comprovante 👇' : 'Ainda quero participar! Dá para reservar de novo?'}`
    const linkExp = destino ? `https://wa.me/${destino}?text=${encodeURIComponent(msgExp)}` : null
    return (
      <motion.section ref={topo} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} role="status" className="glass relative mt-6 mb-6 scroll-mt-4 rounded-3xl p-6 text-center">
        <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-rose-500/15 ring-1 ring-rose-400/40"><Clock className="size-8 text-rose-200" aria-hidden="true" /></div>
        <h2 className="mt-4 font-display text-2xl">Reserva expirada</h2>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {numeros.map((n) => (
            <span key={n} className="grid h-11 w-12 place-items-center rounded-xl bg-white/10 text-lg font-bold tabular-nums text-white/50 line-through">{pad2(n)}</span>
          ))}
        </div>
        <p className="mt-4 text-sm leading-relaxed text-white/75">Os 5 minutos para pagar acabaram e esses números voltaram para a lista.{' '}
          {jaPaguei ? 'Como você avisou que pagou, envie o comprovante: a gente confere e garante seus números.' : 'Se você já pagou, envie o comprovante que a gente confere.'}</p>
        {linkExp && (
          <a href={linkExp} target="_blank" rel="noreferrer"
            className="mt-5 inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-700 px-4 py-2 text-base font-semibold text-white shadow-lg shadow-emerald-950/50 ring-1 ring-emerald-400/40 transition hover:bg-emerald-800">
            <WhatsAppIcon className="size-6 shrink-0" /> <span>Falar no WhatsApp</span>
          </a>
        )}
        <button type="button" onClick={onNovo} className="btn-neon mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold text-white">Escolher números de novo</button>
      </motion.section>
    )
  }

  if (pix && jaPaguei) {
    return (
      <>
      <motion.section ref={topo} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} role="status" className={`glass relative mt-6 mb-20 scroll-mt-4 rounded-3xl p-6 text-center ${travado ? 'pointer-events-none' : ''}`}>
        <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-gradient-to-tr from-[#f5cd6b]/30 to-violet-500/30 ring-1 ring-[#f5cd6b]/50"><Heart className="size-8 text-[#ffd977]" aria-hidden="true" /></div>
        <h2 className="mt-4 font-display text-2xl font-bold text-gold">Obrigado, {nome.split(' ')[0]}!</h2>
        <p className="mt-1 text-lg text-white/90">Boa sorte na Rifinha!</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {numeros.map((n) => (
            <span key={n} className="grid h-11 w-12 place-items-center rounded-xl bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-lg font-bold tabular-nums text-[#1f0f24]">{pad2(n)}</span>
          ))}
        </div>
        <p className="mt-5 text-sm leading-relaxed text-white/75">
          Falta só um passo: envie o comprovante do Pix para {quem || 'o nosso atendimento'} pelo WhatsApp. Assim que confirmarmos o pagamento, seus números ficam garantidos.
        </p>
        {linkComprovante && (
          <a href={linkComprovante} target="_blank" rel="noreferrer"
            className="mt-5 inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-700 px-4 py-2 text-base font-semibold text-white shadow-lg shadow-emerald-950/50 ring-1 ring-emerald-400/40 transition hover:bg-emerald-800">
            <WhatsAppIcon className="size-6 shrink-0" /> <span>Enviar comprovante no WhatsApp</span>
          </a>
        )}
        {pix.contato_whatsapp && <p className="mt-2 text-xs text-white/60">O comprovante vai para {quem || 'o nosso atendimento'}, {maskPhone(pix.contato_whatsapp.replace(/^55/, ''))}.</p>}
        <div className="mt-5 flex flex-col gap-2">
          <Button variant="ghost" onClick={trocar(onVerPix)}>Ver o Pix de novo</Button>
        </div>
      </motion.section>
      <BotaoVoltar onClick={trocar(onVoltar)} travado={travado} />
      </>
    )
  }

  return (
    <>
    <motion.section ref={topo} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} role="status" className={`glass relative mt-6 mb-20 scroll-mt-4 rounded-3xl p-6 text-center ${travado ? 'pointer-events-none' : ''}`}>
      <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
      <CheckCircle2 className="mx-auto size-12 text-emerald-300" aria-hidden="true" />
      <h2 className="mt-2 font-display text-2xl">Números reservados!</h2>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {numeros.map((n) => pagos.includes(n) && !confirmado
          ? <span key={n} title="Já pago" className="relative grid h-11 w-12 place-items-center rounded-xl bg-emerald-500/20 text-lg font-bold tabular-nums text-emerald-100 ring-1 ring-emerald-400/50">{pad2(n)}<Check className="absolute -right-1.5 -top-1.5 size-4 rounded-full bg-emerald-500 p-0.5 text-white" aria-label="já pago" /></span>
          : <span key={n} className="grid h-11 w-12 place-items-center rounded-xl bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-lg font-bold tabular-nums text-[#1f0f24]">{pad2(n)}</span>)}
      </div>
      {!confirmado && devidos.length < numeros.length && <p className="mt-2 text-xs text-emerald-200">✓ {numeros.length - devidos.length === 1 ? 'Um número já está pago' : 'Números com ✓ já estão pagos'}. Falta só {devidos.length === 1 ? 'o' : 'os'} {lista}.</p>}

      {pix && (confirmado
        ? <p role="status" className="mt-4 inline-flex items-center gap-2 rounded-full bg-emerald-500/20 px-4 py-2 text-sm font-semibold text-emerald-100 ring-1 ring-emerald-400/40"><CheckCircle2 className="size-5" aria-hidden="true" /> Pagamento confirmado. Obrigado!</p>
        : <Relogio expiraEm={expiraEm} onFim={onFim} />)}

      <p className="mt-5 text-sm text-white/60">Agora é só pagar</p>
      <p className="text-3xl font-bold tabular-nums text-[#ffd977]">{brl(total)}</p>

      {pix ? (
        <>
          <Button size="lg" className="mt-4 w-full" onClick={() => copia(payload, 'codigo')}>
            {copiado === 'codigo' ? <Check className="size-5" /> : <ClipboardCopy className="size-5" />}
            {copiado === 'codigo' ? 'Código copiado!' : 'Copiar código Pix'}
          </Button>
          <p className="mt-2 text-xs leading-relaxed text-white/55">Abra o app do seu banco, escolha Pix, "copia e cola" e cole. O valor já vem preenchido.</p>
          {falhou && <p role="alert" className="mt-2 text-xs text-rose-200">Não consegui copiar. Segure o código abaixo para copiar.</p>}
          {falhou && <p className="mt-1 break-all rounded-lg bg-white/5 p-2 text-left text-[11px] text-white/70 select-all">{payload}</p>}

          <div className="mt-4 rounded-2xl bg-white/5 p-3 text-left text-sm ring-1 ring-white/10">
            <div className="text-xs text-white/50">Ou pague pela chave ({rotuloTipo(pix.tipo).toLowerCase()})</div>
            <div className="mt-0.5 flex items-center justify-between gap-2">
              <span className="font-semibold tabular-nums">{chaveExibida}</span>
              <button type="button" onClick={() => copia(pix.chave, 'chave')} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-xs font-medium hover:bg-white/15">
                {copiado === 'chave' ? 'Copiada!' : 'Copiar chave'}
              </button>
            </div>
            <div className="mt-1 text-xs text-white/55">Em nome de <strong className="text-white/80">{pix.recebedor}</strong>{pix.banco ? `, ${pix.banco}` : ''}</div>
          </div>

          <details className="mt-3 text-left" onToggle={(e) => setQrAberto((e.currentTarget as HTMLDetailsElement).open)}>
            <summary className="flex cursor-pointer list-none items-center justify-center gap-2 rounded-xl py-2 text-sm text-white/65 hover:text-white">
              <QrCode className="size-4" aria-hidden="true" /> Prefere ler o QR Code?
            </summary>
            {qrAberto && <div className="mt-2"><Qr payload={payload} /></div>}
          </details>
        </>
      ) : (
        <p className="mt-3 text-sm text-white/65">Para confirmar seus números, finalize o pagamento com a gente pelo WhatsApp.</p>
      )}

      {pix ? (
        <button type="button" onClick={trocar(onJaPaguei)}
          className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/20 font-semibold text-emerald-100 ring-1 ring-emerald-400/50 transition hover:bg-emerald-500/30">
          <Check className="size-5" /> Já paguei
        </button>
      ) : destino && (
        <a href={`https://wa.me/${destino}?text=${encodeURIComponent(`Olá! Reservei na Rifinha os números ${lista} (${brl(total)}). Meu nome é ${nome}. Pode me ajudar a finalizar? 😊`)}`}
          target="_blank" rel="noreferrer"
          className="btn-neon mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold text-white">
          <WhatsAppIcon className="size-5" /> Falar no WhatsApp
        </a>
      )}
      {pix?.contato_whatsapp && (
        <p className="mt-2 text-xs text-white/55">O comprovante vai para {quem || 'o nosso atendimento'}, {maskPhone(pix.contato_whatsapp.replace(/^55/, ''))}.</p>
      )}
      <p className="mt-3 text-xs text-white/55">Pague dentro do tempo e envie o comprovante para garantir seus números.</p>
    </motion.section>
    <BotaoVoltar onClick={trocar(onVoltar)} travado={travado} />
    </>
  )
}
