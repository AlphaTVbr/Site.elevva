// Gráficos do dashboard (SVG próprio, sem biblioteca): área com mira, rosca, barras, anéis de meta e minigráfico.
// Paleta validada para fundo escuro (#160a1f) e daltonismo: ouro, violeta, verde-água, coral.
import { motion } from 'framer-motion'
import { useId, useMemo, useState, type PointerEvent, type ReactNode } from 'react'
import { brl } from '../../lib/format'
import { useBrl, useOculto } from '../../lib/saldo'
import { cx } from '../../components/ui'

export const SERIES = { gold: '#b98a28', violet: '#9b4dff', teal: '#139e94', coral: '#e0603a' } as const
const GOLD_LINE = '#e9b949'
const short = (v: number) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : brl(v))
const niceMax = (v: number) => {
  if (v <= 0) return 100
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  return Math.ceil(v / p) * p
}

/** Moldura dos gráficos: vidro com borda luminosa. */
export function ChartCard({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('glass border-glow relative overflow-hidden rounded-3xl p-4 sm:p-5', className)}>
      <div className="pointer-events-none absolute -right-20 -top-20 size-48 rounded-full bg-violet-600/15 blur-3xl" />
      <div className="relative mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-sm tracking-wider text-white/80">{title}</h2>
        {right}
      </div>
      <div className="relative">{children}</div>
    </section>
  )
}

/* ---------------- Área: faturamento (+ lucro) por dia, com mira e dica ---------------- */
export function AreaChart({ data, showProfit }: { data: { label: string; faturamento: number; lucro: number | null }[]; showProfit: boolean }) {
  const fmt = useBrl(), oculto = useOculto()
  const id = useId().replace(/:/g, '')
  const [hover, setHover] = useState<number | null>(null)
  const W = 640, H = 220, L = 52, R = 12, T = 12, B = 26
  const max = niceMax(Math.max(0, ...data.map((d) => Math.max(d.faturamento, d.lucro ?? 0))))
  const x = (i: number) => L + (data.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (data.length - 1))
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const line = (k: 'faturamento' | 'lucro') => data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Math.max(0, (d[k] as number) ?? 0)).toFixed(1)}`).join(' ')
  const area = `${line('faturamento')} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max)
  const labelIdx = data.length <= 8 ? data.map((_, i) => i) : [0, Math.floor((data.length - 1) / 2), data.length - 1]

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    let best = 0, dist = Infinity
    data.forEach((_, i) => { const d = Math.abs(x(i) - px); if (d < dist) { dist = d; best = i } })
    setHover(best)
  }
  const h = hover != null ? data[hover] : null

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-white/60">
        <span className="flex items-center gap-1.5"><span className="h-[3px] w-4 rounded-full" style={{ background: GOLD_LINE }} />Faturamento</span>
        {showProfit && <span className="flex items-center gap-1.5"><span className="h-[3px] w-4 rounded-full" style={{ background: SERIES.violet }} />Lucro</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none select-none" role="img" aria-label="Faturamento por dia"
        onPointerMove={move} onPointerLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={`fill-${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={GOLD_LINE} stopOpacity=".38" />
            <stop offset="1" stopColor={GOLD_LINE} stopOpacity="0" />
          </linearGradient>
          <filter id={`glow-${id}`} x="-10%" y="-30%" width="120%" height="160%">
            <feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,.07)" strokeDasharray={t === 0 ? undefined : '2 4'} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="10" fill="rgba(255,255,255,.4)">{oculto ? '••' : t >= 1000 ? `${(t / 1000).toLocaleString('pt-BR')}k` : t}</text>
          </g>
        ))}
        {labelIdx.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="10" fill="rgba(255,255,255,.4)">{data[i]?.label}</text>
        ))}
        <motion.path d={area} fill={`url(#fill-${id})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }} />
        <motion.path d={line('faturamento')} fill="none" stroke={GOLD_LINE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
          filter={`url(#glow-${id})`} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.2, ease: 'easeOut' }} />
        {showProfit && (
          <motion.path d={line('lucro')} fill="none" stroke={SERIES.violet} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.2, delay: 0.2, ease: 'easeOut' }} />
        )}
        {h && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={y(0)} stroke="rgba(255,255,255,.25)" />
            <circle cx={x(hover)} cy={y(h.faturamento)} r="5" fill={GOLD_LINE} stroke="#160a1f" strokeWidth="2" />
            {showProfit && h.lucro != null && <circle cx={x(hover)} cy={y(Math.max(0, h.lucro))} r="5" fill={SERIES.violet} stroke="#160a1f" strokeWidth="2" />}
          </g>
        )}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute top-8 z-10 min-w-36 rounded-xl bg-panel/95 px-3 py-2 text-xs shadow-xl ring-1 ring-white/15 backdrop-blur"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? '-105%' : '5%'})` }}>
          <p className="mb-1 text-white/50">{h.label}</p>
          <p className="flex justify-between gap-4"><span className="text-white/70">Faturamento</span><b>{fmt(h.faturamento)}</b></p>
          {showProfit && h.lucro != null && <p className="flex justify-between gap-4"><span className="text-white/70">Lucro</span><b>{fmt(h.lucro)}</b></p>}
        </div>
      )}
    </div>
  )
}

/* ---------------- Rosca: pedidos por situação ---------------- */
export function Donut({ slices, centerLabel, format = (v) => String(v), centerFormat }: {
  slices: { label: string; value: number; color: string }[]; centerLabel: string
  /** como mostrar cada valor na legenda (ex.: em reais) */
  format?: (v: number) => string
  /** como mostrar o número do centro (curto, para caber) */
  centerFormat?: (v: number) => string
}) {
  const fc = centerFormat ?? format
  const [hover, setHover] = useState<number | null>(null)
  const total = slices.reduce((s, x) => s + x.value, 0)
  const R = 70, C = 2 * Math.PI * R
  let acc = 0
  const arcs = slices.map((s) => {
    const len = total ? (s.value / total) * C : 0
    const a = { ...s, dash: Math.max(0, len - (len > 4 ? 3 : 0)), offset: -acc }
    acc += len
    return a
  })
  const shown = hover != null ? slices[hover] : null
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg viewBox="0 0 200 200" className="size-44 shrink-0 -rotate-90" role="img" aria-label="Pedidos por situação">
        <circle cx="100" cy="100" r={R} fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="22" />
        {arcs.map((a, i) => a.value > 0 && (
          <motion.circle key={a.label} cx="100" cy="100" r={R} fill="none" stroke={a.color} strokeWidth={hover === i ? 28 : 22}
            strokeDasharray={`${a.dash} ${C}`} strokeDashoffset={a.offset} strokeLinecap="butt"
            initial={{ strokeDasharray: `0 ${C}` }} animate={{ strokeDasharray: `${a.dash} ${C}` }} transition={{ duration: 0.9, delay: i * 0.08 }}
            onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} className="cursor-pointer transition-[stroke-width]"
            style={{ filter: hover === i ? `drop-shadow(0 0 8px ${a.color})` : undefined }} />
        ))}
        <g className="rotate-90" style={{ transformOrigin: '100px 100px' }}>
          <text x="100" y="98" textAnchor="middle" fontSize="30" fontWeight="700" fill="#fff" fontFamily="Cinzel, serif">{fc(shown ? shown.value : total)}</text>
          <text x="100" y="118" textAnchor="middle" fontSize="11" fill="rgba(255,255,255,.55)">{shown ? shown.label : centerLabel}</text>
        </g>
      </svg>
      <ul className="grid w-full gap-1.5 text-sm">
        {slices.map((s, i) => (
          <li key={s.label} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
            className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5 transition', hover === i && 'bg-white/5')}>
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: s.color }} />
            <span className="flex-1 text-white/75">{s.label}</span>
            <span className="font-display">{format(s.value)}</span>
            <span className="w-10 text-right text-xs text-white/45">{total ? Math.round((s.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ---------------- Barras horizontais (ranking) ---------------- */
export function HBars({ rows, color, format, empty }: { rows: { label: string; value: number; sub?: string }[]; color: string; format?: (v: number) => string; empty: string }) {
  const fmtBrl = useBrl()
  const fmtv = format ?? fmtBrl
  const max = Math.max(1, ...rows.map((r) => r.value))
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-white/40">{empty}</p>
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <li key={r.label + i} title={`${r.label}: ${fmtv(r.value)}${r.sub ? ` · ${r.sub}` : ''}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-white/80">{r.label}</span>
            <span className="shrink-0 font-display text-white">{fmtv(r.value)}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-white/[.05]">
            <motion.div className="h-full rounded-full" style={{ background: `linear-gradient(90deg, ${color}66, ${color})`, boxShadow: `0 0 12px -2px ${color}` }}
              initial={{ width: 0 }} animate={{ width: `${(r.value / max) * 100}%` }} transition={{ duration: 0.8, delay: i * 0.06, ease: [0.16, 1, 0.3, 1] }} />
          </div>
          {r.sub && <p className="mt-0.5 text-[11px] text-white/40">{r.sub}</p>}
        </li>
      ))}
    </ul>
  )
}

/* ---------------- Anel de meta ---------------- */
export function GoalRing({ pct, title, sub, color = GOLD_LINE }: { pct: number; title: string; sub: string; color?: string }) {
  const R = 34, C = 2 * Math.PI * R
  const p = Math.max(0, Math.min(1, pct / 100))
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white/[.03] p-3 ring-1 ring-white/5">
      <svg viewBox="0 0 84 84" className="size-20 shrink-0 -rotate-90" aria-hidden>
        <circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,.07)" strokeWidth="7" />
        <motion.circle cx="42" cy="42" r={R} fill="none" stroke={pct >= 100 ? SERIES.teal : color} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={C} initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - p) }} transition={{ duration: 1.1, ease: 'easeOut' }}
          style={{ filter: `drop-shadow(0 0 6px ${pct >= 100 ? SERIES.teal : color})` }} />
        <text x="42" y="47" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" className="rotate-90" style={{ transformOrigin: '42px 42px' }}>{Math.round(pct)}%</text>
      </svg>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{title}</p>
        <p className="text-xs text-white/50">{sub}</p>
      </div>
    </div>
  )
}

/* ---------------- Minigráfico para os cartões de número ---------------- */
export function Sparkline({ values, color = GOLD_LINE }: { values: number[]; color?: string }) {
  const pts = useMemo(() => {
    const max = Math.max(1, ...values)
    return values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${28 - (v / max) * 26}`).join(' ')
  }, [values])
  if (values.length < 2) return null
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

export { short }
