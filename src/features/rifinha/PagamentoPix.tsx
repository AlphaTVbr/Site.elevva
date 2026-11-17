import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, CheckCircle2, ClipboardCopy, QrCode } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { brl, maskPhone } from '../../lib/format'
import { Button } from '../../components/ui'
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

/** Passo seguinte à reserva: pagar o Pix com o valor já preenchido e avisar no WhatsApp. */
export function PagamentoPix({ numeros, nome, pix, zap, onMais }: {
  numeros: number[]; nome: string; pix: PixConfig | null; zap: string | null; onMais: () => void
}) {
  const [copiado, setCopiado] = useState<'codigo' | 'chave' | null>(null)
  const [falhou, setFalhou] = useState(false)
  const [qrAberto, setQrAberto] = useState(false)   // o QR (biblioteca de 70 KB) só é montado e baixado se a pessoa abrir
  const topo = useRef<HTMLElement>(null)
  // o pagamento é o passo importante: leva a pessoa até ele (sem animação para quem prefere menos movimento)
  useEffect(() => { topo.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [])
  const total = numeros.length * RIFINHA.preco
  const lista = numeros.map(pad2).join(', ')
  const payload = pix ? pixPayload(pix, total) : ''
  const chaveExibida = pix?.tipo === 'telefone' ? maskPhone(pix.chave.replace(/^\+55/, '')) : pix?.chave

  async function copia(texto: string, qual: 'codigo' | 'chave') {
    try { await copiar(texto); setFalhou(false); setCopiado(qual); setTimeout(() => setCopiado(null), 2500) } catch { setFalhou(true) }
  }
  // o comprovante vai para o contato definido pelo ADM; sem contato, para o WhatsApp da loja
  const destino = pix?.contato_whatsapp || zap
  const quem = pix?.contato_nome?.trim() || ''
  const msgZap = `Olá${quem ? `, ${quem}` : ''}! Paguei a Rifinha: números ${lista} (${brl(total)}). Meu nome é ${nome}. Segue o comprovante.`

  return (
    <motion.section ref={topo} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} role="status" className="glass relative mt-6 scroll-mt-4 rounded-3xl p-6 text-center">
      <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
      <CheckCircle2 className="mx-auto size-12 text-emerald-300" aria-hidden="true" />
      <h2 className="mt-2 font-display text-2xl">Números reservados!</h2>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {numeros.map((n) => (
          <span key={n} className="grid h-11 w-12 place-items-center rounded-xl bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-lg font-bold tabular-nums text-[#1f0f24]">{pad2(n)}</span>
        ))}
      </div>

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

      {destino && (
        <a href={`https://wa.me/${destino}?text=${encodeURIComponent(pix ? msgZap : `Olá! Reservei na Rifinha os números ${lista} (${brl(total)}). Meu nome é ${nome}.`)}`}
          target="_blank" rel="noreferrer"
          className={pix ? 'mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/20 font-semibold text-emerald-100 ring-1 ring-emerald-400/50 transition hover:bg-emerald-500/30'
                         : 'btn-neon mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold text-white'}>
          <WhatsAppIcon className="size-5" /> {pix ? 'Já paguei, enviar comprovante' : 'Falar no WhatsApp'}
        </a>
      )}
      {pix?.contato_whatsapp && (
        <p className="mt-2 text-xs text-white/55">O comprovante vai para {quem || 'o nosso atendimento'}, {maskPhone(pix.contato_whatsapp.replace(/^55/, ''))}.</p>
      )}
      <p className="mt-3 text-xs text-white/55">Seus números ficam reservados até confirmarmos o pagamento.</p>
      <Button variant="ghost" className="mt-3 w-full" onClick={onMais}>Reservar mais números</Button>
    </motion.section>
  )
}
