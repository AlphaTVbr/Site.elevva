import { motion } from 'framer-motion'
import { Download, FileSpreadsheet } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { brl } from '../../lib/format'
import { exportCSV, exportXLSX, type ExportColumn } from '../../lib/exporter'
import { Card, cx, toast } from '../../components/ui'
import type { GoalProgress } from '../../lib/types'

// ---------- datas (fuso de São Paulo) ----------
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const shift = (d: string, days: number) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + days); return x.toLocaleDateString('sv-SE') }
const monthStart = (d: string) => d.slice(0, 8) + '01'
const monthEnd = (d: string) => { const x = new Date(d + 'T12:00:00'); return new Date(x.getFullYear(), x.getMonth() + 1, 0, 12).toLocaleDateString('sv-SE') }
export const fmtDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

export interface Period { from: string; to: string; key: string }
const PRESETS: { key: string; label: string; make: () => [string, string] }[] = [
  { key: 'hoje', label: 'Hoje', make: () => [today(), today()] },
  { key: '7d', label: '7 dias', make: () => [shift(today(), -6), today()] },
  { key: '30d', label: '30 dias', make: () => [shift(today(), -29), today()] },
  { key: 'mes', label: 'Este mês', make: () => [monthStart(today()), today()] },
  { key: 'mespass', label: 'Mês passado', make: () => { const p = shift(monthStart(today()), -1); return [monthStart(p), monthEnd(p)] } },
]
export function initialPeriod(key = '30d'): Period {
  const p = PRESETS.find((x) => x.key === key)!; const [from, to] = p.make(); return { from, to, key }
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {PRESETS.map((p) => (
        <button key={p.key} onClick={() => { const [from, to] = p.make(); onChange({ from, to, key: p.key }) }}
          className={cx('rounded-full px-3 py-1.5 text-xs ring-1 transition', value.key === p.key ? 'bg-cyan-400/15 text-cyan-100 ring-cyan-300' : 'ring-white/10 text-white/60 hover:bg-white/5')}>
          {p.label}
        </button>
      ))}
      <div className={cx('flex items-center gap-1 rounded-full px-2 py-1 text-xs ring-1', value.key === 'custom' ? 'ring-cyan-300' : 'ring-white/10')}>
        <input type="date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value, key: 'custom' })}
          className="bg-transparent text-xs text-white/80 outline-none [color-scheme:dark]" aria-label="De" />
        <span className="text-white/30">→</span>
        <input type="date" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value, key: 'custom' })}
          className="bg-transparent text-xs text-white/80 outline-none [color-scheme:dark]" aria-label="Até" />
      </div>
    </div>
  )
}

// ---------- KPI ----------
export function Kpi({ label, value, hint, tone = 'gold' }: { label: string; value: string; hint?: string; tone?: 'gold' | 'violet' | 'emerald' | 'plain' }) {
  const t = { gold: 'from-cyan-400/15', violet: 'from-violet-500/20', emerald: 'from-emerald-400/15', plain: 'from-white/5' }[tone]
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass relative overflow-hidden rounded-2xl p-4">
      <div className={cx('absolute inset-0 bg-gradient-to-br to-transparent', t)} />
      <div className="relative text-[10px] uppercase tracking-[0.2em] text-white/50">{label}</div>
      <div className="relative mt-1 font-display text-xl font-bold sm:text-2xl">{value}</div>
      {hint && <div className="relative mt-0.5 text-xs text-white/45">{hint}</div>}
    </motion.div>
  )
}

// ---------- gráfico de barras: faturamento por dia (série única, cor da marca) ----------
export function DailyBars({ data, showProfit }: { data: { dia: string; faturamento: number; lucro: number | null }[]; showProfit: boolean }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 720, H = 220, padL = 52, padB = 26, padT = 10
  const max = Math.max(1, ...data.map((d) => d.faturamento))
  const nice = niceMax(max)
  const ticks = [0, nice / 2, nice]
  const bw = (W - padL) / Math.max(1, data.length)
  const barW = Math.max(2, bw - 2) // 2px de respiro entre barras
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / nice)
  const every = Math.ceil(data.length / 8)
  const h = hover != null ? data[hover] : null

  if (!data.length) return null
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full" role="img" aria-label="Faturamento por dia">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,.07)" />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="rgba(255,255,255,.45)">{short(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + i * bw + 1
          const top = y(d.faturamento), bottom = y(0)
          const hgt = Math.max(0, bottom - top)
          const r = Math.min(4, barW / 2, hgt)
          return (
            <g key={d.dia} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onClick={() => setHover(i)}>
              <rect x={padL + i * bw} y={padT} width={bw} height={H - padT - padB} fill="transparent" />
              {hgt > 0 && (
                <path d={`M${x},${bottom} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${bottom} Z`}
                  fill={hover === i ? '#f5cd6b' : '#e9b949'} opacity={hover == null || hover === i ? 1 : 0.45} />
              )}
              {i % every === 0 && <text x={x + barW / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="rgba(255,255,255,.45)">{fmtDay(d.dia)}</text>}
            </g>
          )
        })}
        <line x1={padL} x2={W} y1={y(0)} y2={y(0)} stroke="rgba(255,255,255,.18)" />
      </svg>
      {h && (
        <div className="pointer-events-none absolute top-0 rounded-xl bg-panel/95 px-3 py-2 text-xs shadow-xl ring-1 ring-white/15"
          style={{ left: `clamp(0px, calc(${((padL + (hover! + 0.5) * bw) / W) * 100}% - 70px), calc(100% - 150px))` }}>
          <div className="text-white/50">{new Date(h.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</div>
          <div className="font-semibold">Faturamento {brl(h.faturamento)}</div>
          {showProfit && h.lucro != null && <div className="text-white/70">Lucro {brl(h.lucro)}</div>}
        </div>
      )}
    </div>
  )
}
function niceMax(v: number) { const p = Math.pow(10, Math.floor(Math.log10(v))); return Math.ceil(v / p) * p }
const short = (v: number) => (v >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : `R$ ${Math.round(v)}`)

// ---------- tabela ----------
export interface Col<T> { label: string; cell: (r: T) => ReactNode; num?: boolean }
export function Table<T>({ cols, rows, empty = 'Sem dados no período', footer }: { cols: Col<T>[]; rows: T[]; empty?: string; footer?: ReactNode }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-white/40">{empty}</p>
  return (
    <div className="-mx-4 overflow-x-auto px-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f5cd6b]/70" tabIndex={0} role="region" aria-label="Tabela: use as setas para ver as demais colunas">
      <table className="w-full min-w-[480px] text-sm">
        <thead>
          <tr className="border-b border-white/10 text-[10px] uppercase tracking-widest text-white/45">
            {cols.map((c) => <th key={c.label} className={cx('py-2 pr-3 font-medium', c.num ? 'text-right' : 'text-left')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-white/5 hover:bg-white/[.03]">
              {cols.map((c) => <td key={c.label} className={cx('py-2 pr-3', c.num && 'text-right tabular-nums')}>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
        {footer}
      </table>
    </div>
  )
}

// ---------- exportar ----------
export function ExportButtons<T>({ name, sheet, columns, rows }: { name: string; sheet: string; columns: ExportColumn<T>[]; rows: T[] }) {
  const [busy, setBusy] = useState(false)
  return (
    <div className="flex gap-1">
      <button disabled={!rows.length} onClick={() => exportCSV(name, columns, rows)}
        className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-white/60 ring-1 ring-white/10 hover:bg-white/5 disabled:opacity-30">
        <Download className="size-3.5" /> CSV
      </button>
      <button disabled={!rows.length || busy}
        onClick={async () => { setBusy(true); try { await exportXLSX(name, sheet, columns, rows) } catch (e) { toast.err(e) } finally { setBusy(false) } }}
        className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-white/60 ring-1 ring-white/10 hover:bg-white/5 disabled:opacity-30">
        <FileSpreadsheet className="size-3.5" /> Excel
      </button>
    </div>
  )
}

export function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-sm tracking-wider text-white/80">{title}</h2>
        {right}
      </div>
      {children}
    </Card>
  )
}

// ---------- barra de meta ----------
const PERIOD_LABEL = { dia: 'do dia', semana: 'da semana', mes: 'do mês' } as const
export function GoalBar({ g }: { g: GoalProgress }) {
  const pct = Math.min(100, g.pct)
  const done = g.pct >= 100
  const fmt = (v: number) => (g.metrica === 'quantidade' ? `${Math.round(v)} itens` : brl(v))
  const label = useMemo(() => `${g.vendedor} · meta ${PERIOD_LABEL[g.periodo]}`, [g])
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-white/60"><b className="text-white">{fmt(g.realizado)}</b> / {fmt(g.valor_meta)}</span>
      </div>
      <div className="relative h-3 overflow-hidden rounded-full bg-white/[.06] ring-1 ring-white/10" role="progressbar" aria-valuenow={Math.round(g.pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <motion.div initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
          className={cx('h-full rounded-full', done ? 'bg-gradient-to-r from-emerald-400 to-emerald-300' : 'bg-gradient-to-r from-cyan-500 via-cyan-400 to-violet-500')} />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-white/45">
        <span>{fmtDay(g.inicio)} – {fmtDay(g.fim)}</span>
        <span className={done ? 'text-emerald-300' : ''}>{done ? '🏆 Meta batida' : `${g.pct.toLocaleString('pt-BR')}%`}</span>
      </div>
    </div>
  )
}
