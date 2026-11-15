import { KeyRound, Plus, Power, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { maskPhone, digits } from '../../lib/format'
import { Button, Card, Field, Input, Select, Sheet, Spinner, cx, toast } from '../../components/ui'
import { useMe } from '../staff/StaffLayout'
import { Avatar } from '../../components/Avatar'
import type { Profile, Role } from '../../lib/types'

export function SellersPage() {
  const me = useMe()
  const [list, setList] = useState<Profile[] | null>(null)
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ nome: '', email: '', password: '', whatsapp: '', role: 'vendedor' as Role })
  const [busy, setBusy] = useState(false)
  const refresh = () => api.listStaff().then(setList)
  useEffect(() => { refresh() }, [])

  async function act(fn: () => Promise<void>, ok: string) {
    try { await fn(); toast.ok(ok); refresh() } catch (e) { toast.err(e) }
  }

  if (!list) return <Spinner />
  const active = list.filter((p) => !p.removido_em)
  const removed = list.filter((p) => p.removido_em)
  const sellersCount = active.filter((p) => p.role === 'vendedor').length // limite de 4 vale para vendedores (ADMs que vendem não contam)

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-display text-2xl">Equipe <span className="text-base text-white/40">({sellersCount}/4 vendedores)</span></h1>
        <Button size="sm" onClick={() => setOpen(true)}><Plus className="size-4" /> Adicionar</Button>
      </div>
      <div className="flex flex-col gap-2">
        {active.map((p) => (
          <Card key={p.id} className={cx('flex flex-wrap items-center gap-3 p-3', !p.ativo && 'opacity-60')}>
            <Avatar nome={p.nome} url={p.avatar_url} size={40} />
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium">
                {p.nome}
                {p.ausente && <span className="ml-1 rounded bg-white/10 px-1.5 text-[10px] text-white/60">OFF</span>}
                {!p.ativo && <span className="ml-1 text-xs text-amber-300">desativado</span>}
              </div>
              <div className="truncate text-xs text-white/50">{p.email} · {p.whatsapp ? maskPhone(p.whatsapp) : 'sem WhatsApp'}</div>
            </div>
            <div className="flex flex-wrap gap-1">
              {p.role === 'admin' && (
                <button className={cx('rounded-lg px-2 py-1 text-xs ring-1', p.vende ? 'bg-cyan-400/15 ring-cyan-300/50 text-cyan-100' : 'ring-white/10 text-white/60')}
                  title="ADM que também vende: aparece no ranking, nas metas e pode gerar links"
                  onClick={() => act(() => api.setSellerFlag(p.id, !p.vende), p.vende ? 'Deixou de vender' : 'Agora também vende')}>
                  {p.vende ? 'ADM + vendedora' : 'Só ADM'}
                </button>
              )}
              <button className={cx('flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs ring-1', p.ausente ? 'bg-white/5 ring-white/15 text-white/50' : 'bg-emerald-400/10 ring-emerald-400/40 text-emerald-200')}
                title="Mostra para a equipe se a pessoa está atendendo agora"
                onClick={() => act(() => api.setAbsent(p.id, !p.ausente), p.ausente ? `${p.nome} está online` : `${p.nome} está off`)}>
                <span className={cx('size-2 rounded-full', p.ausente ? 'bg-zinc-400' : 'bg-emerald-400')} /> {p.ausente ? 'Off' : 'Online'}
              </button>
            </div>
            {p.id !== me.id && (
              <div className="flex gap-1">
                <IconBtn title="Redefinir senha" onClick={() => { const pw = prompt('Nova senha (mín. 8 caracteres):'); if (pw) act(() => api.resetSellerPassword(p.id, pw), 'Senha alterada') }}><KeyRound className="size-4" /></IconBtn>
                <IconBtn title={p.ativo ? 'Desativar' : 'Reativar'} onClick={() => act(() => api.setSellerActive(p.id, !p.ativo), p.ativo ? 'Desativado' : 'Reativado')}><Power className="size-4" /></IconBtn>
                <IconBtn title="Remover" danger onClick={() => { if (confirm(`Remover ${p.nome}? O login é bloqueado e as vendas antigas ficam no histórico.`)) act(() => api.removeSeller(p.id), 'Removido') }}><Trash2 className="size-4" /></IconBtn>
              </div>
            )}
          </Card>
        ))}
      </div>
      {removed.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-xs uppercase tracking-wider text-white/40">Removidos (histórico preservado)</h2>
          {removed.map((p) => <div key={p.id} className="text-sm text-white/40">{p.nome} · {p.email}</div>)}
        </>
      )}
      <p className="mt-6 text-xs text-white/40"><b>Desativar</b> bloqueia o login temporariamente. <b>Remover</b> tira da equipe de vez, mantendo as vendas no histórico.</p>

      <Sheet open={open} onClose={() => setOpen(false)} title="Adicionar à equipe">
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true)
          try { await api.createSeller({ ...f, whatsapp: digits(f.whatsapp) }); toast.ok('Adicionado'); setOpen(false); setF({ nome: '', email: '', password: '', whatsapp: '', role: 'vendedor' }); refresh() }
          catch (err) { toast.err(err) } finally { setBusy(false) }
        }}>
          <Field label="Nome"><Input required value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
          <Field label="E-mail (login)"><Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Senha inicial" hint="Mínimo 8 caracteres. Passe para a pessoa por um canal seguro."><Input type="text" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          <Field label="WhatsApp" hint="Usado no botão de contato dos links de pedido deste vendedor"><Input inputMode="tel" value={maskPhone(f.whatsapp)} onChange={(e) => setF({ ...f, whatsapp: digits(e.target.value) })} /></Field>
          <Field label="Função"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}><option value="vendedor">Vendedor</option><option value="admin">ADM</option></Select></Field>
          <Button type="submit" loading={busy}>Adicionar</Button>
        </form>
      </Sheet>
    </div>
  )
}

function IconBtn({ children, onClick, title, danger }: { children: React.ReactNode; onClick: () => void; title: string; danger?: boolean }) {
  return <button title={title} aria-label={title} onClick={onClick} className={cx('rounded-lg p-2 ring-1 ring-white/10 hover:bg-white/10', danger && 'text-rose-300')}>{children}</button>
}
