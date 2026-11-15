// Efeitos visuais da marca: poeira dourada, cartões com profundidade, ornamentos e faixa animada.
import { motion, useMotionValue, useSpring, useTransform, useReducedMotion } from 'framer-motion'
import { useEffect, useRef, type ReactNode, type PointerEvent } from 'react'
import { cx } from './ui'

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Partículas douradas e roxas subindo devagar (canvas leve, pausa em aba oculta). */
export function GoldDust({ density = 0.00009 }: { density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (reduced()) return
    const c = ref.current!, ctx = c.getContext('2d')!
    let w = 0, h = 0, raf = 0
    type P = { x: number; y: number; r: number; vy: number; vx: number; a: number; t: number; gold: boolean }
    let ps: P[] = []
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const resize = () => {
      w = c.clientWidth; h = c.clientHeight
      c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const n = Math.min(140, Math.round(w * h * density))
      ps = Array.from({ length: n }, () => spawn(true))
    }
    const spawn = (anywhere = false): P => ({
      x: Math.random() * w, y: anywhere ? Math.random() * h : h + 10, r: Math.random() * 1.6 + 0.3,
      vy: -(Math.random() * 0.25 + 0.05), vx: (Math.random() - 0.5) * 0.12, a: Math.random() * 0.6 + 0.2,
      t: Math.random() * Math.PI * 2, gold: Math.random() < 0.75,
    })
    const tick = () => {
      ctx.clearRect(0, 0, w, h)
      for (const p of ps) {
        p.y += p.vy; p.x += p.vx + Math.sin((p.t += 0.01)) * 0.08
        if (p.y < -10) Object.assign(p, spawn())
        const tw = 0.6 + Math.sin(p.t * 3) * 0.4
        ctx.beginPath()
        ctx.fillStyle = p.gold ? `rgba(245,205,107,${p.a * tw})` : `rgba(190,130,255,${p.a * tw})`
        ctx.shadowBlur = 8; ctx.shadowColor = p.gold ? 'rgba(245,205,107,.8)' : 'rgba(170,90,255,.8)'
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill()
      }
      raf = requestAnimationFrame(tick)
    }
    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(tick) }
    resize(); tick()
    window.addEventListener('resize', resize); document.addEventListener('visibilitychange', vis)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', vis) }
  }, [density])
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[-1] h-full w-full" />
}

/** Cartão com inclinação 3D e brilho que segue o cursor (só em aparelhos com mouse). */
export function TiltCard({ children, className, max = 7 }: { children: ReactNode; className?: string; max?: number }) {
  const prefersReduced = useReducedMotion()
  const mx = useMotionValue(0.5), my = useMotionValue(0.5)
  const rx = useSpring(useTransform(my, [0, 1], [max, -max]), { stiffness: 200, damping: 20 })
  const ry = useSpring(useTransform(mx, [0, 1], [-max, max]), { stiffness: 200, damping: 20 })
  const ref = useRef<HTMLDivElement>(null)
  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || prefersReduced) return
    const r = ref.current!.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
    mx.set(x); my.set(y)
    ref.current!.style.setProperty('--mx', `${x * 100}%`); ref.current!.style.setProperty('--my', `${y * 100}%`)
  }
  const leave = () => { mx.set(0.5); my.set(0.5) }
  return (
    <motion.div ref={ref} onPointerMove={move} onPointerLeave={leave}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      className={cx('spotlight border-glow', className)}>
      {children}
    </motion.div>
  )
}

/** Ornamento dourado — linha · lótus · linha (eco do logo). */
export function Ornament({ className }: { className?: string }) {
  return (
    <div className={cx('flex items-center gap-3', className)} aria-hidden>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent via-cyan-400/60 to-cyan-400/80" />
      <svg viewBox="0 0 40 24" className="h-5 w-8 text-cyan-300 drop-shadow-[0_0_8px_rgba(233,185,73,.7)]" fill="none" stroke="currentColor" strokeWidth="1.3">
        <path d="M20 3c3 4 3 10 0 17-3-7-3-13 0-17Z" />
        <path d="M20 20c-2-5-6-9-12-10 0 6 5 10 12 10Z" />
        <path d="M20 20c2-5 6-9 12-10 0 6-5 10-12 10Z" />
        <path d="M2 21h36" strokeOpacity=".5" />
      </svg>
      <span className="h-px flex-1 bg-gradient-to-l from-transparent via-cyan-400/60 to-cyan-400/80" />
    </div>
  )
}

/** Faixa infinita com os diferenciais da loja. */
export function Marquee({ items }: { items: ReactNode[] }) {
  const row = (k: string) => (
    <div key={k} className="flex shrink-0 items-center gap-8 pr-8" aria-hidden={k === 'b'}>
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-8 whitespace-nowrap text-xs uppercase tracking-[0.3em] text-white/70">
          {it}<span className="text-cyan-300">✦</span>
        </span>
      ))}
    </div>
  )
  return (
    <div className="marquee relative -mx-4 overflow-hidden border-y border-cyan-400/15 bg-white/[.02] py-3 [mask-image:linear-gradient(90deg,transparent,black_10%,black_90%,transparent)]">
      <div className="marquee-track flex w-max">{row('a')}{row('b')}</div>
    </div>
  )
}

/** Título de seção padronizado. */
export function SectionTitle({ kicker, title, sub }: { kicker: string; title: ReactNode; sub?: string }) {
  return (
    <div className="mb-6 text-center">
      <p className="mb-2 text-[11px] uppercase tracking-[0.45em] text-cyan-300">{kicker}</p>
      <h2 className="font-display text-3xl font-bold leading-tight sm:text-5xl">{title}</h2>
      <Ornament className="mx-auto mt-4 max-w-xs" />
      {sub && <p className="mt-3 text-sm text-white/55">{sub}</p>}
    </div>
  )
}
