import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { brl } from './format'
import { cx } from '../components/ui'

/** "Ocultar saldo": esconde os valores em reais do painel (útil para mostrar a tela a alguém). Vale para os dois painéis e fica lembrado neste aparelho. */
const CHAVE = 'elevva-saldo-oculto'
const EVENTO = 'elevva-saldo-oculto-mudou'
export const MASCARA = 'R$ ••••'

function ler(): boolean { try { return localStorage.getItem(CHAVE) === '1' } catch { return false } }

export function useSaldoOculto(): [boolean, () => void] {
  const [oculto, setOculto] = useState(ler)
  useEffect(() => {
    const sync = () => setOculto(ler())
    window.addEventListener(EVENTO, sync)
    window.addEventListener('storage', sync)   // outra aba
    return () => { window.removeEventListener(EVENTO, sync); window.removeEventListener('storage', sync) }
  }, [])
  const alternar = useCallback(() => {
    try { localStorage.setItem(CHAVE, ler() ? '0' : '1') } catch { /* sem armazenamento: vale só nesta tela */ setOculto((o) => !o); return }
    window.dispatchEvent(new Event(EVENTO))
  }, [])
  return [oculto, alternar]
}

const SaldoCtx = createContext(false)
export const SaldoProvider = SaldoCtx.Provider
/** Formatador de reais que respeita "ocultar saldo" (dentro de um SaldoProvider). */
export function useBrl() {
  const oculto = useContext(SaldoCtx)
  return useCallback((v: number | null | undefined) => (oculto ? MASCARA : brl(v)), [oculto])
}
export const useOculto = () => useContext(SaldoCtx)

export function BotaoSaldo({ oculto, onClick, className }: { oculto: boolean; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={oculto} aria-label={oculto ? 'Mostrar saldo' : 'Ocultar saldo'}
      className={cx('inline-flex min-h-10 items-center gap-2 rounded-full bg-white/10 px-3.5 text-sm font-medium text-white/85 ring-1 ring-white/15 transition hover:bg-white/15', className)}>
      {oculto ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
      {oculto ? 'Mostrar saldo' : 'Ocultar saldo'}
    </button>
  )
}
