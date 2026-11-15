import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { LogIn } from 'lucide-react'
import { useState } from 'react'
import { api, isDemo } from '../../lib/api'
import { DEMO_PASSWORD, DEMO_USERS } from '../../lib/api/demoApi'
import { Button, Card, Field, Input, toast } from '../../components/ui'
import { Logo } from '../catalog/PublicLayout'
import { usePanelManifest } from '../../lib/pwa'

export function LoginPage() {
  usePanelManifest()
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  async function go(e?: string, p?: string) {
    setLoading(true)
    try {
      await api.signIn(e ?? email, p ?? password)
      const prof = await api.currentProfile()
      if (!prof) { await api.signOut(); throw new Error('Usuário sem acesso ao painel. Peça ao ADM para ativar sua conta.') }
      nav(prof.role === 'admin' ? '/painel/dashboard' : '/painel/pedidos', { replace: true })
    } catch (err) {
      toast.err(err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
        <div className="mb-8 flex justify-center"><Logo /></div>
        <Card className="p-6">
          <h1 className="mb-1 font-display text-xl">Painel da equipe</h1>
          <p className="mb-5 text-sm text-white/50">Vendedores e ADM</p>
          <form onSubmit={(e) => { e.preventDefault(); go() }} className="flex flex-col gap-3">
            <Field label="E-mail"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Senha"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            <Button type="submit" size="lg" loading={loading} className="mt-2"><LogIn className="size-5" /> Entrar</Button>
          </form>
          {isDemo && (
            <div className="mt-6 border-t border-white/10 pt-4">
              <p className="mb-2 text-xs text-white/50">Modo demonstração — entrar como:</p>
              <div className="flex flex-wrap gap-2">
                {DEMO_USERS.map((u) => (
                  <Button key={u.id} size="sm" variant="soft" onClick={() => go(u.email, DEMO_PASSWORD)}>{u.nome}</Button>
                ))}
              </div>
            </div>
          )}
        </Card>
      </motion.div>
    </div>
  )
}
