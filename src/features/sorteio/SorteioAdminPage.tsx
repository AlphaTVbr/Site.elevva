import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Check, ClipboardCopy, RefreshCw, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { useSession } from '../../lib/store'
import { dateTime, maskPhone } from '../../lib/format'
import type { SorteioParticipante } from '../../lib/api/sorteio'
import { Button, Card, Empty, Input, Sheet, Spinner, toast } from '../../components/ui'
import { Sorteador } from './Sorteador'
import { usePagina } from './usePagina'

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
  usePagina('Lista misteriosa (admin) | Elevva Pharma Shop')
  const { profile, loading } = useSession()
  const [lista, setLista] = useState<SorteioParticipante[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [limparAberto, setLimparAberto] = useState(false)
  const [confirmacao, setConfirmacao] = useState('')
  const [limpando, setLimpando] = useState(false)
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
    try {
      await copiar(lista.map(linha).join('\n'))
      toast.ok(`${lista.length} participantes copiados`)
      setCopiado(true); setTimeout(() => setCopiado(false), 2500)
    }
    catch (e) { toast.err(e) }
  }

  async function limparLista() {
    if (limpando || confirmacao.trim().toUpperCase() !== 'LIMPAR') return
    setLimpando(true)
    try {
      const n = await api.sorteio.limpar()
      setLista([]); setLimparAberto(false); setConfirmacao('')
      toast.ok(n === 1 ? '1 cadastro apagado' : `${n} cadastros apagados`)
    } catch (e) { toast.err(e) }
    finally { setLimpando(false) }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Link to="/painel/dashboard" className="text-sm text-white/50 underline">Voltar ao painel</Link>

      <header className="mt-5 flex items-center gap-4">
        <img src="/elevva-512.webp" alt="" width={56} height={56} className="gold-ring size-14 shrink-0 rounded-full" />
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-wide text-gold">Lista misteriosa</h1>
          <p className="text-sm text-white/55">Participantes do presente de gratidão</p>
        </div>
      </header>

      <section aria-live="polite" className="glass relative mt-6 flex items-end justify-between gap-4 rounded-3xl p-6">
        <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
        <div>
          <div className="font-display text-6xl font-bold leading-none text-gold tabular-nums">{lista?.length ?? '–'}</div>
          <div className="mt-2 text-sm text-white/60">{lista?.length === 1 ? 'pessoa na lista' : 'pessoas na lista'}</div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button onClick={copiarLista} disabled={!lista?.length}>
            {copiado ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />} {copiado ? 'Copiado!' : 'Copiar lista'}
          </Button>
          <Button variant="ghost" onClick={carregar} loading={busy}><RefreshCw className="size-4" /> Atualizar</Button>
        </div>
      </section>

      {!!lista?.length && <Sorteador lista={lista} />}

      {erro && <p role="alert" className="mt-4 rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}

      <div className="mt-4">
        {lista === null ? (erro ? null : <Spinner label="Carregando lista…" />)
          : lista.length === 0 ? <Empty title="Ninguém na lista ainda">Quando alguém participar, aparece aqui. Divulgue o link elevvapharma.shop/sorteio.</Empty>
          : (
            <Card className="p-0">
              <ol className="divide-y divide-white/5">
                {lista.map((p, i) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-3.5">
                    <span className="w-8 shrink-0 text-right text-sm tabular-nums text-white/40">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{p.nome}</div>
                      <div className="text-sm tabular-nums text-white/60">{maskPhone(p.telefone)}</div>
                    </div>
                    <div className="max-w-[6.5rem] shrink-0 text-right text-xs leading-snug text-white/40">{dateTime(p.created_at)}</div>
                  </li>
                ))}
              </ol>
            </Card>
          )}
      </div>

      {!!lista?.length && (
        <div className="mt-6 flex justify-center">
          <Button variant="danger" size="sm" onClick={() => { setConfirmacao(''); setLimparAberto(true) }}>
            <Trash2 className="size-4" /> Limpar lista
          </Button>
        </div>
      )}

      <Sheet open={limparAberto} onClose={() => !limpando && setLimparAberto(false)} title="Limpar a lista?">
        <p className="text-sm leading-relaxed text-white/75">
          Isso apaga os <strong className="text-white">{lista?.length ?? 0} cadastros</strong> da lista misteriosa, com nomes e telefones. <strong className="text-rose-200">Não dá para desfazer.</strong>
        </p>
        <p className="mt-2 text-sm text-white/55">Se ainda precisar dos dados, use "Copiar lista" antes.</p>
        <label className="mt-5 block">
          <span className="mb-2 block text-sm font-medium text-white/75">Para confirmar, digite LIMPAR</span>
          <Input value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} autoComplete="off" autoCapitalize="characters" placeholder="LIMPAR" disabled={limpando} />
        </label>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => setLimparAberto(false)} disabled={limpando}>Cancelar</Button>
          <Button variant="danger" className="flex-1" onClick={limparLista} loading={limpando} disabled={confirmacao.trim().toUpperCase() !== 'LIMPAR'}>
            <Trash2 className="size-4" /> Apagar tudo
          </Button>
        </div>
      </Sheet>
    </div>
  )
}
