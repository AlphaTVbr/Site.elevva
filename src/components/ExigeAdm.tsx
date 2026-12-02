import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { useSession } from '../lib/store'
import { Spinner } from './ui'

/** Página só de ADM fora do layout do painel: visitante vai para o login; vendedora, para os pedidos. */
export function ExigeAdm({ children }: { children: ReactNode }) {
  const { profile, loading } = useSession()
  if (loading) return <Spinner label="Carregando…" />
  if (!profile) return <Navigate to="/login" replace />
  if (profile.role !== 'admin') return <Navigate to="/painel/pedidos" replace />
  return <>{children}</>
}
