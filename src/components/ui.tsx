import { AnimatePresence, motion } from 'framer-motion'
import { X, Loader2 } from 'lucide-react'
import { create } from 'zustand'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { useEffect, useId, useState } from 'react'
import { STATUS_COLOR } from '../lib/format'
import { ROTULO_STATUS } from '../../convex/lib/pedido'
import type { OrderStatus } from '../lib/types'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'neon' | 'ghost' | 'danger' | 'soft'; loading?: boolean; size?: 'sm' | 'md' | 'lg' }
export function Button({ variant = 'neon', loading, size = 'md', className, children, disabled, ...rest }: BtnProps) {
  const v = {
    neon: 'btn-neon text-white font-semibold',
    ghost: 'bg-white/5 hover:bg-white/10 text-white ring-1 ring-white/10',
    soft: 'bg-cyan-400/10 hover:bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-400/30',
    danger: 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/30',
  }[variant]
  const s = { sm: 'h-9 px-3 text-sm rounded-xl', md: 'h-11 px-4 rounded-xl', lg: 'h-14 px-6 text-lg rounded-2xl' }[size]
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      className={cx('inline-flex items-center justify-center gap-2 transition disabled:opacity-40 disabled:pointer-events-none', v, s, className)}
      disabled={disabled || loading}
      {...(rest as any)}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </motion.button>
  )
}

const fieldCls = 'w-full h-12 rounded-xl bg-white/5 ring-1 ring-white/10 px-4 outline-none focus:ring-2 focus:ring-cyan-400/60 placeholder:text-white/30 transition disabled:opacity-60'

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-white/50">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-white/40">{hint}</span>}
    </label>
  )
}
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input className={cx(fieldCls, className)} {...p} />
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select className={cx(fieldCls, 'appearance-none [&>option]:bg-panel', className)} {...p} />
)
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea className={cx(fieldCls, 'h-auto min-h-24 py-3', className)} {...p} />
)

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('glass rounded-2xl p-4', className)}>{children}</div>
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1', STATUS_COLOR[status])}>{ROTULO_STATUS[status]}</span>
}

/**
 * Área realmente visível da tela. No iPhone o teclado não encolhe a página: ele cobre a parte de baixo.
 * Com isto a janela fica sempre acima do teclado (topo e altura = o que sobra visível).
 */
function useVisibleArea(active: boolean) {
  const [area, setArea] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!active || !vv) { setArea(null); return }
    const f = () => setArea({ top: Math.round(vv.offsetTop), height: Math.round(vv.height) })
    f()
    vv.addEventListener('resize', f); vv.addEventListener('scroll', f)
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f) }
  }, [active])
  return area
}

export function Sheet({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  const area = useVisibleArea(open)
  const tecladoAberto = !!area && window.innerHeight - area.height > 120
  const tituloId = useId()
  // Esc fecha o modal (teclado)
  useEffect(() => {
    if (!open) return
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div role="dialog" aria-modal="true" aria-labelledby={tituloId}
          className="fixed inset-x-0 top-0 z-50 flex h-dvh items-end justify-center sm:items-center"
          style={area ? { top: area.top, height: area.height } : undefined}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }}
            transition={{ type: 'spring', damping: 26, stiffness: 300 }}
            style={{ maxHeight: area ? Math.round(area.height * 0.94) : undefined }}
            className={cx('relative max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-panel ring-1 ring-white/10 sm:rounded-3xl',
              tecladoAberto ? 'pb-3' : 'safe-bottom', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-panel/95 px-5 py-4 backdrop-blur">
              <h3 id={tituloId} className="font-display text-lg tracking-wide">{title}</h3>
              <button onClick={onClose} className="rounded-full p-2 hover:bg-white/10" aria-label="Fechar"><X className="size-5" /></button>
            </div>
            <div className="px-5 pb-6">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-white/50">
      <div className="size-10 animate-spin rounded-full border-2 border-white/10 border-t-cyan-400" />
      {label && <span className="text-sm">{label}</span>}
    </div>
  )
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center text-white/60">
      {icon}
      <p className="font-display text-white/80">{title}</p>
      {children}
    </div>
  )
}

// ---------- toasts ----------
interface Toast { id: number; text: string; kind: 'ok' | 'err' }
const useToasts = create<{ list: Toast[]; push: (t: Omit<Toast, 'id'>) => void }>((set) => ({
  list: [],
  push: (t) => {
    const id = Date.now() + Math.random()
    set((s) => ({ list: [...s.list, { ...t, id }] }))
    setTimeout(() => set((s) => ({ list: s.list.filter((x) => x.id !== id) })), 4000)
  },
}))
export const toast = {
  ok: (text: string) => useToasts.getState().push({ text, kind: 'ok' }),
  err: (e: unknown) => useToasts.getState().push({ text: e instanceof Error ? e.message : String(e), kind: 'err' }),
}
export function Toaster() {
  const list = useToasts((s) => s.list)
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4 safe-top">
      <AnimatePresence>
        {list.map((t) => (
          <motion.div key={t.id} initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -20, opacity: 0 }}
            className={cx('pointer-events-auto max-w-md rounded-2xl px-4 py-3 text-sm shadow-2xl ring-1 backdrop-blur',
              t.kind === 'ok' ? 'bg-emerald-500/20 text-emerald-100 ring-emerald-400/40' : 'bg-rose-500/20 text-rose-100 ring-rose-400/40')}>
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
