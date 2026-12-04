import { Link } from 'react-router-dom'
import { isDemo } from '../lib/api'
import { cx } from './ui'

/** `solid`: cores chapadas (sem texto em degradê) — o Safari do iPhone apaga texto em degradê sob vidro desfocado. */
export function Logo({ small, solid, to = '/' }: { small?: boolean; solid?: boolean; to?: string }) {
  return (
    <Link to={to} className="group flex items-center gap-2.5" aria-label="Elevva Pharma Shop — início">
      <span className="relative">
        {!solid && <span className="absolute -inset-1 rounded-full bg-gradient-to-tr from-cyan-400/50 to-violet-500/50 opacity-0 blur-md transition group-hover:opacity-100" />}
        {/* solid: sem brilho desfocado em volta (no iPhone parecia borrado) */}
        <img src="/logo-160.webp" alt="" width={40} height={40} decoding="async" className={cx('relative rounded-full', solid ? 'ring-2 ring-[#f5cd6b]' : 'gold-ring', small ? 'size-9' : 'size-10')} />
      </span>
      <span className="flex flex-col leading-none">
        <span className={cx('font-display font-bold tracking-[0.14em]', small ? 'text-[17px]' : 'text-xl')}>
          {solid
            ? <><span className="text-[#ffd977]">ELE</span><span className="text-[#d7b4ff]">VVA</span></>
            : <><span className="text-gold">ELE</span><span className="bg-gradient-to-b from-fuchsia-300 to-violet-500 bg-clip-text text-transparent">VVA</span></>}
        </span>
        <span className={cx('mt-1 text-[8px] font-semibold tracking-[0.5em]', solid ? 'text-[#ffe7a8]' : 'text-cyan-300/80')}>PHARMA SHOP</span>
      </span>
    </Link>
  )
}

export function DemoBanner() {
  if (!isDemo) return null
  return (
    <div className="bg-gradient-to-r from-amber-500/15 via-fuchsia-500/15 to-violet-500/15 px-4 py-1.5 text-center text-[11px] text-white/60">
      Modo demonstração — dados salvos só neste navegador. <Link to="/login" className="underline">Entrar no painel</Link>
    </div>
  )
}
