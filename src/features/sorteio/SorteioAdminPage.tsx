import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ClipboardCopy, RefreshCw, Users } from 'lucide-react'
import { api } from '../../lib/api'
import { useSession } from '../../lib/store'
import { dateTime, maskPhone } from '../../lib/format'
import type { SorteioParticipante } from '../../lib/api/sorteio'
import { Button, Card, Empty, Spinner, toast } from '../../components/ui'

const linha = (p: SorteioParticipante) => `${p.nome} - ${maskPhone(p.telefone)}`

async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); return }
  catch { /* navegador sem permissão: usa o jeito antigo */ }
  const ta = document.createElement('textarea')
  ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('Não consegui copiar. Selecione a lista e copie manualmente.')
}

/** Lista da "lista misteriosa" — só ADM logado (mesma sessão do painel). */
export function SorteioAdminPage() {
  const { profile, loading } = useSession()
  const [lista, setLista] = useState<SorteioParticipante[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const isAdmin = profile?.role === 'admin'

  const carregar = useCallback(async () => {
    setBusy(true); setErro(null)
    try { setLista(await api.sorteio.listar()) }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }, [])
  useEffect(() => { if (isAdmin) carregar() }, [isAdmin, carregar])

  if (loading) return <Spinner label="Carregando…" />
  if (!profile) return <Navigate to="/login" replace />
  if (!isAdmin) return <Navigate to="/painel/pedidos" replace />

  async function copiarLista() {
    if (!lista?.length) return toast.err(new Error('A lista está vazia.'))
    try { await copiar(lista.map(linha).join('\n')); toast.ok(`${lista.length} participantes copiados`) }
    catch (e) { toast.err(e) }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl">Lista misteriosa</h1>
          <Link to="/painel/dashboard" className="text-xs text-white/50 underline">Voltar ao painel</Link>
        </div>
        <div className="flex items-center gap-2 rounded-2xl bg-[#f5cd6b]/10 px-4 py-2 ring-1 ring-[#f5cd6b]/40" aria-live="polite">
          <Users className="size-5 text-[#ffd977]" />
          <span className="text-lg font-semibold">{lista?.length ?? '–'}</span>
          <span className="text-xs text-white/60">participantes</span>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <Button onClick={copiarLista} disabled={!lista?.length}><ClipboardCopy className="size-4" /> Copiar lista</Button>
        <Button variant="ghost" onClick={carregar} loading={busy}><RefreshCw className="size-4" /> Atualizar</Button>
      </div>

      {erro && <p role="alert" className="mb-4 rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}

      {lista === null ? (erro ? null : <Spinner label="Carregando lista…" />)
        : lista.length === 0 ? <Empty title="Ninguém na lista ainda">Quando alguém participar, aparece aqui.</Empty>
        : (
          <Card className="p-0">
            <ol className="divide-y divide-white/5">
              {lista.map((p, i) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 shrink-0 text-right text-sm tabular-nums text-white/40">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{p.nome}</div>
                    <div className="text-sm text-white/60">{maskPhone(p.telefone)}</div>
                  </div>
                  <div className="shrink-0 text-right text-xs text-white/40">{dateTime(p.created_at)}</div>
                </li>
              ))}
            </ol>
          </Card>
        )}
    </div>
  )
}
