import { Link, useParams } from 'react-router-dom'
import { motion, useReducedMotion } from 'framer-motion'
import { Check, ChevronDown, Clock, Copy, CreditCard, Lock, Package, QrCode, ShieldCheck, ShoppingBag, Sparkles, Timer } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { brl, diasUteis, whenSP } from '../../lib/format'
import { cx, toast } from '../../components/ui'
import { MotoIcon, WhatsAppIcon } from '../../components/BrandIcons'
import type { BusinessStatus } from '../../lib/types'
import { lerUltimoPedido } from './ultimoPedido'
import type { ThankYouSummary } from './CheckoutForm'
import { copiar } from '../../lib/copiar'
import { waLink } from '../../lib/whatsapp'

const DIAS = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']

/** "seg a sex, 09h às 18h · sáb, 09h às 13h" a partir do horário configurado no painel. */
function horarioTexto(h?: Record<string, { abre: string; fecha: string }>) {
  if (!h) return ''
  const grupos: { dias: number[]; faixa: string }[] = []
  for (let d = 1; d <= 7; d++) {
    const x = h[String(d)]
    if (!x?.abre || !x?.fecha) continue
    const faixa = `${x.abre.replace(':00', 'h')} às ${x.fecha.replace(':00', 'h')}`
    const last = grupos[grupos.length - 1]
    if (last && last.faixa === faixa && last.dias[last.dias.length - 1] === d - 1) last.dias.push(d)
    else grupos.push({ dias: [d], faixa })
  }
  if (grupos.length === 1 && grupos[0].dias.length === 7) return `todos os dias, ${grupos[0].faixa}`
  return grupos.map((g) => `${g.dias.length > 1 ? `${DIAS[g.dias[0]]} a ${DIAS[g.dias[g.dias.length - 1]]}` : DIAS[g.dias[0]]}, ${g.faixa}`).join(' · ')
}

export function SuccessPage() {
  const { codigo } = useParams()
  const { settings } = useCatalog()
  const reduce = useReducedMotion()
  const [o, setO] = useState<ThankYouSummary | null>(null)
  const [biz, setBiz] = useState<BusinessStatus | null>(null)
  const [resumoAberto, setResumoAberto] = useState(true)
  const [lido, setLido] = useState(false)

  useEffect(() => {
    const data = lerUltimoPedido(codigo)
    if (data) setO(data)
    setLido(true)
    api.businessStatus().then(setBiz).catch(() => {})
    window.scrollTo(0, 0)
  }, [codigo])

  const horario = useMemo(() => horarioTexto(settings?.horario_comercial), [settings])
  const sparks = useMemo(() => Array.from({ length: 18 }, (_, i) => ({ a: (i / 18) * Math.PI * 2, d: 72 + (i % 3) * 22, c: i % 3 === 0 ? 'bg-violet-300' : 'bg-cyan-300' })), [])
  const qtdItens = o?.itens.reduce((s, i) => s + i.qtd, 0) ?? 0
  const quemChama = o?.vendedor ? <b className="text-white">{o.vendedor}</b> : 'Nossa equipe'
  const fechado = biz && !biz.aberto

  async function copiarCodigo() {
    try { await copiar(codigo ?? ''); toast.ok('Número do pedido copiado') }
    catch { toast.ok(`Número do pedido: ${codigo}`) }
  }

  const fade = (delay: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay } })

  // Link aberto depois (outro aparelho, link antigo ou código digitado): não dá para afirmar que o pedido
  // acabou de entrar nem que a reserva vale. Mostra só o número e o caminho para falar com a loja.
  if (lido && !o) {
    const wa = settings?.whatsapp_loja
      ? waLink(settings.whatsapp_loja, `Olá! Quero saber como está o meu pedido ${codigo ?? ''}.`)
      : null
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 pb-12 pt-10 text-center">
        <Package className="size-10 text-cyan-300" />
        <h1 className="font-display text-2xl font-bold">Pedido nº {codigo}</h1>
        <p className="text-white/65">Para saber como está o seu pedido, fale com a loja pelo WhatsApp informando este número.</p>
        {wa && (
          <a href={wa} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-2xl bg-[#25D366] px-5 py-3 font-semibold text-[#06210f]">
            <WhatsAppIcon className="size-5" /> Falar com a loja
          </a>
        )}
        <Link to="/" className="text-sm text-cyan-200 underline">Voltar ao catálogo</Link>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg pb-12 pt-4">
      {/* selo animado */}
      <div className="relative mx-auto mb-6 grid size-40 place-items-center">
        <div className="orbit orbit-3" />
        <div className="orbit orbit-2"><span className="orbit-dot" /></div>
        <div className="orbit orbit-1"><span className="orbit-dot" /></div>
        {!reduce && sparks.map((s, i) => (
          <motion.span key={i} className={cx('absolute size-1.5 rounded-full shadow-[0_0_10px_2px_rgba(245,205,107,.7)]', s.c)}
            initial={{ x: 0, y: 0, opacity: 0, scale: 0 }}
            animate={{ x: Math.cos(s.a) * s.d, y: Math.sin(s.a) * s.d, opacity: [0, 1, 0], scale: [0, 1.3, 0] }}
            transition={{ delay: 0.45 + i * 0.018, duration: 1.3, ease: 'easeOut' }} />
        ))}
        <motion.div initial={reduce ? false : { scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', damping: 11, stiffness: 140 }}
          className="relative grid size-24 place-items-center rounded-full btn-neon shadow-[0_0_60px_-6px_rgba(155,48,255,.9)]">
          <Check className="size-12" strokeWidth={3} />
        </motion.div>
      </div>

      <motion.div {...fade(0.3)} className="text-center">
        <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-400/10 px-3 py-1 text-[11px] font-semibold tracking-[0.2em] text-emerald-200 ring-1 ring-emerald-400/40">
          <Sparkles className="size-3.5" /> PEDIDO RECEBIDO
        </p>
        <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl">
          {o?.cliente ? <>Obrigado, <span className="shimmer">{o.cliente}</span>!</> : <>Obrigado pela <span className="shimmer">confiança</span>!</>}
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-white/65">
          Recebemos seu pedido{qtdItens ? ` de ${qtdItens} ${qtdItens === 1 ? 'item' : 'itens'}` : ''}. Agora é com a gente: veja abaixo o que acontece em seguida.
        </p>
        <button onClick={copiarCodigo} className="mx-auto mt-4 flex items-center gap-2 rounded-xl bg-white/[.04] px-4 py-2 text-sm ring-1 ring-white/10 transition active:scale-95" aria-label="Copiar número do pedido">
          <span className="text-white/55">Nº do pedido</span>
          <span className="font-display text-lg tracking-wider text-gold">{codigo}</span>
          <Copy className="size-4 text-white/45" />
        </button>
      </motion.div>

      {/* próximos passos */}
      <motion.div {...fade(0.45)} className="glass border-glow mt-7 rounded-3xl p-5">
        <h2 className="mb-4 font-display text-xs tracking-[0.25em] text-white/50">PRÓXIMOS PASSOS</h2>
        <ol className="relative">
          <Step estado="feito" icon={<Check className="size-4" strokeWidth={3} />} titulo="Pedido recebido" quando="agora">
            {o?.reservadoAte
              ? <>Seus produtos já estão <b className="text-white">reservados</b> para você até <b className="text-white">{whenSP(o.reservadoAte)}</b>.</>
              : <>Seus produtos já estão reservados para você.</>}
          </Step>
          <Step estado="agora" icon={<WhatsAppIcon className="size-4" />} titulo="Atendimento pelo WhatsApp" quando={fechado ? 'na próxima abertura' : 'em instantes'}>
            {quemChama} vai chamar você no WhatsApp para confirmar o pedido, o pagamento e a entrega.
            {fechado && biz && (
              <span className="mt-2 block rounded-xl bg-amber-400/10 px-3 py-2 text-amber-100 ring-1 ring-amber-400/30">
                Agora estamos fora do horário. O contato acontece a partir de <b>{whenSP(biz.proxima_abertura)}</b>.
              </span>
            )}
            {horario && <span className="mt-1.5 flex items-center gap-1.5 text-xs text-white/45"><Clock className="size-3.5" /> Atendimento {horario}</span>}
          </Step>
          <Step estado="depois" icon={o?.forma === 'credito' ? <CreditCard className="size-4" /> : <QrCode className="size-4" />} titulo="Pagamento"
            quando={o ? (o.forma === 'pix' ? 'Pix' : `Crédito${o.parcelas > 1 ? ` em ${o.parcelas}x` : ''}`) : undefined}>
            Você só paga depois de falar com a gente. <b className="text-white">Nada foi cobrado no site.</b>
          </Step>
          <Step estado="depois" ultimo icon={o?.entrega === 'motoboy' ? <MotoIcon className="size-4" /> : <Package className="size-4" />} titulo="Entrega"
            quando={o?.entrega === 'motoboy' ? 'Motoboy' : o?.entrega === 'sedex' ? 'Sedex' : undefined}>
            {o?.entrega === 'motoboy' ? (o.frete ? <>Um motoboy leva até você. A corrida (<b className="text-white">{brl(o.frete)}</b>) já está no total.</> : <>Um motoboy leva até você. O valor da corrida é combinado no WhatsApp.</>)
              : o?.entrega === 'sedex' ? <>Enviamos pelos Correios{o.prazo ? <> e chega em até <b className="text-white">{diasUteis(o.prazo)}</b> após o envio</> : ''}. Você recebe o código de rastreio.</>
              : <>A forma e o valor da entrega são combinados com você no WhatsApp.</>}
          </Step>
        </ol>

        {o?.waUrl && (
          <a href={o.waUrl} target="_blank" rel="noreferrer"
            className="mt-5 flex h-12 items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-[15px] font-semibold text-[#06281a] shadow-[0_10px_30px_-10px_rgba(37,211,102,.7)] transition active:scale-[.98]">
            <WhatsAppIcon className="size-5" /> Falar com {o.vendedor ?? 'o vendedor'} agora
          </a>
        )}
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-white/[.03] px-3 py-2.5 text-xs text-white/55 ring-1 ring-white/10">
          <WhatsAppIcon className="mt-0.5 size-4 shrink-0 text-[#25D366]" />
          Fique de olho no seu WhatsApp e responda nossa mensagem para garantir a reserva dos produtos.
        </p>
      </motion.div>

      {/* resumo */}
      {o && (
        <motion.div {...fade(0.6)} className="glass mt-4 rounded-3xl text-sm">
          <button onClick={() => setResumoAberto((v) => !v)} aria-expanded={resumoAberto}
            className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left">
            <span>
              <span className="block font-display text-xs tracking-[0.25em] text-white/50">RESUMO DO PEDIDO</span>
              <span className="mt-0.5 block text-white/70">{qtdItens} {qtdItens === 1 ? 'item' : 'itens'} · <b className="font-display text-gold">{brl(o.total)}</b></span>
            </span>
            <ChevronDown className={cx('size-5 text-white/50 transition', resumoAberto && 'rotate-180')} />
          </button>
          {resumoAberto && (
            <div className="px-5 pb-5">
              <ul className="space-y-1.5">
                {o.itens.map((i, k) => (
                  <li key={k} className="flex justify-between gap-3"><span className="text-white/75">{i.qtd}x {i.nome}</span><span>{brl(i.valor ?? i.preco * i.qtd)}</span></li>
                ))}
              </ul>
              <div className="my-3 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
              <div className="space-y-1.5">
                <Row k="Produtos" v={brl(o.produtos)} />
                <Row k="Entrega" v={
                  <span className="flex items-center gap-1.5">
                    {o.entrega === 'motoboy' ? <><MotoIcon className="size-4 text-emerald-300" /> Motoboy · {o.frete != null ? brl(o.frete) : 'a combinar'}</>
                      : o.entrega === 'sedex' ? <><Package className="size-4 text-fuchsia-300" /> Sedex{o.frete != null ? ` · ${brl(o.frete)}` : ''}</>
                      : <>A combinar</>}
                  </span>} />
                <Row k="Pagamento" v={
                  <span className="flex items-center gap-1.5">
                    {o.forma === 'pix' ? <><QrCode className="size-4" /> Pix</> : <><CreditCard className="size-4" /> Crédito{o.parcelas > 1 ? ` em ${o.parcelas}x` : ''}</>}
                  </span>} />
              </div>
              <div className="mt-3 flex items-center justify-between rounded-2xl bg-white/[.04] px-4 py-3 ring-1 ring-white/10">
                <span className="text-white/70">Total{o.frete == null ? ' (sem frete)' : ''}</span>
                <span className="font-display text-xl font-bold text-gold">{brl(o.total)}</span>
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* confiança */}
      <motion.div {...fade(0.7)} className="mt-4 grid grid-cols-3 gap-2 text-center text-[11px] text-white/55">
        <Selo icon={<Lock className="size-4" />} texto="Nada cobrado no site" />
        <Selo icon={<Timer className="size-4" />} texto="Produtos reservados" />
        <Selo icon={<ShieldCheck className="size-4" />} texto="Atendimento humano" />
      </motion.div>

      <motion.div {...fade(0.8)} className="mt-6 flex flex-col items-center gap-3">
        <Link to="/" className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold ring-1 ring-white/15 transition hover:bg-white/5 active:scale-[.98]">
          <ShoppingBag className="size-4" /> Continuar comprando
        </Link>
        <p className="text-center text-[11px] text-white/60">Guarde o número <b className="text-white/90">{codigo}</b> caso precise falar sobre este pedido.</p>
      </motion.div>
    </div>
  )
}

function Step({ estado, icon, titulo, quando, ultimo, children }: {
  estado: 'feito' | 'agora' | 'depois'; icon: ReactNode; titulo: string; quando?: string; ultimo?: boolean; children: ReactNode
}) {
  return (
    <li className={cx('relative flex gap-3', !ultimo && 'pb-5')}>
      {!ultimo && <span className={cx('absolute left-[17px] top-9 bottom-0 w-px', estado === 'feito' ? 'bg-emerald-400/50' : 'bg-white/10')} />}
      <span className={cx('relative grid size-9 shrink-0 place-items-center rounded-full ring-1',
        estado === 'feito' ? 'bg-emerald-400 text-ink ring-emerald-300'
          : estado === 'agora' ? 'bg-[#25D366]/15 text-[#25D366] ring-[#25D366]/60'
            : 'bg-white/5 text-white/60 ring-white/15')}>
        {estado === 'agora' && <span className="absolute inset-0 animate-ping rounded-full bg-[#25D366]/20" />}
        {icon}
      </span>
      <div className="min-w-0 flex-1 pt-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className={cx('font-semibold', estado === 'depois' ? 'text-white/80' : 'text-white')}>{titulo}</span>
          {quando && <span className={cx('shrink-0 text-[11px]', estado === 'agora' ? 'text-[#25D366]' : 'text-white/45')}>{quando}</span>}
        </div>
        <p className="mt-0.5 text-[13px] leading-relaxed text-white/60">{children}</p>
      </div>
    </li>
  )
}

function Selo({ icon, texto }: { icon: ReactNode; texto: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-2xl bg-white/[.03] px-2 py-3 ring-1 ring-white/10">
      <span className="text-cyan-300">{icon}</span>{texto}
    </div>
  )
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><span className="text-white/55">{k}</span><span className="text-right">{v}</span></div>
}
