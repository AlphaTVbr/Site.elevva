import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Check, CheckCircle2, ClipboardCopy, RefreshCw, Trash2, Undo2 } from 'lucide-react'
import { api } from '../../lib/api'
import { useSession } from '../../lib/store'
import { brl, dateTime, maskPhone } from '../../lib/format'
import type { RifinhaNumero } from '../../lib/api/rifinha'
import { Button, Card, Input, Sheet, Spinner, cx, toast } from '../../components/ui'
import { usePagina } from '../sorteio/usePagina'
import { RIFINHA, pad2 } from './config'
import { modeloGrupo } from './modelo'

async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); return } catch { /* usa o jeito antigo */ }
  const ta = document.createElement('textarea')
  ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('Não consegui copiar. Selecione o texto e copie manualmente.')
}

/** Painel da Rifinha — só ADM logado (mesma sessão do painel). */
export function RifinhaAdminPage() {
  usePagina('Rifinha (admin) | Elevva Pharma Shop')
  const { profile, loading } = useSession()
  const [dados, setDados] = useState<RifinhaNumero[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [liberar, setLiberar] = useState<RifinhaNumero | null>(null)
  const [limparAberto, setLimparAberto] = useState(false)
  const [confirmacao, setConfirmacao] = useState('')
  const [agindo, setAgindo] = useState(false)
  const isAdmin = profile?.role === 'admin'

  const carregar = useCallback(async () => {
    setBusy(true); setErro(null)
    try { setDados(await api.rifinha.listar()) }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }, [])
  useEffect(() => { if (isAdmin) carregar() }, [isAdmin, carregar])

  const dono = useMemo(() => new Map((dados ?? []).map((p) => [p.numero, p])), [dados])
  const reservados = dados?.length ?? 0
  const pagos = (dados ?? []).filter((p) => p.pago).length

  if (loading) return <Spinner label="Carregando…" />
  if (!profile) return <Navigate to="/login" replace />
  if (!isAdmin) return <Navigate to="/painel/pedidos" replace />

  async function copiarModelo() {
    try {
      await copiar(modeloGrupo(dados ?? []))
      toast.ok('Modelo copiado. É só colar no grupo.')
      setCopiado(true); setTimeout(() => setCopiado(false), 2500)
    } catch (e) { toast.err(e) }
  }
  async function alternarPago(p: RifinhaNumero) {
    setAgindo(true)
    try { await api.rifinha.marcarPago(p.numero, !p.pago); await carregar() }
    catch (e) { toast.err(e) } finally { setAgindo(false) }
  }
  async function confirmarLiberar() {
    if (!liberar) return
    setAgindo(true)
    try { await api.rifinha.liberar(liberar.numero); toast.ok(`Número ${pad2(liberar.numero)} liberado`); setLiberar(null); await carregar() }
    catch (e) { toast.err(e) } finally { setAgindo(false) }
  }
  async function limparTudo() {
    if (agindo || confirmacao.trim().toUpperCase() !== 'LIMPAR') return
    setAgindo(true)
    try {
      const n = await api.rifinha.limpar()
      setLimparAberto(false); setConfirmacao('')
      toast.ok(n === 1 ? '1 número liberado' : `${n} números liberados`)
      await carregar()
    } catch (e) { toast.err(e) } finally { setAgindo(false) }
  }

  const stats: [string, string][] = [
    ['Reservados', `${reservados}/${RIFINHA.total}`],
    ['Pagos', String(pagos)],
    ['Recebido', brl(pagos * RIFINHA.preco)],
    ['A receber', brl((reservados - pagos) * RIFINHA.preco)],
  ]

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Link to="/painel/dashboard" className="text-sm text-white/50 underline">Voltar ao painel</Link>

      <header className="mt-5 flex items-center gap-4">
        <img src="/elevva-512.webp" alt="" width={56} height={56} className="gold-ring size-14 shrink-0 rounded-full" />
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-wide text-gold">Rifinha</h1>
          <p className="text-sm text-white/55">{brl(RIFINHA.preco)} por número, {RIFINHA.total} números</p>
        </div>
      </header>

      <section aria-live="polite" className="glass relative mt-6 rounded-3xl p-5">
        <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {stats.map(([rotulo, valor]) => (
            <div key={rotulo}>
              <dd className="font-display text-2xl font-bold tabular-nums text-gold">{dados ? valor : '–'}</dd>
              <dt className="mt-0.5 text-xs text-white/55">{rotulo}</dt>
            </div>
          ))}
        </dl>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button onClick={copiarModelo} disabled={!dados} className="flex-1">
            {copiado ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />} {copiado ? 'Copiado!' : 'Copiar modelo para o grupo'}
          </Button>
          <Button variant="ghost" onClick={carregar} loading={busy}><RefreshCw className="size-4" /> Atualizar</Button>
        </div>
      </section>

      {erro && <p role="alert" className="mt-4 rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}

      <div className="mt-4">
        {dados === null ? (erro ? null : <Spinner label="Carregando…" />) : (
          <Card className="p-0">
            <ol className="divide-y divide-white/5">
              {Array.from({ length: RIFINHA.total }, (_, i) => i + 1).map((n) => {
                const p = dono.get(n)
                return (
                  <li key={n} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                    <span className={cx('grid h-10 w-11 shrink-0 place-items-center rounded-lg text-base font-bold tabular-nums',
                      p ? 'bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-[#1f0f24]' : 'bg-white/5 text-white/35 ring-1 ring-white/10')}>{pad2(n)}</span>
                    {p ? (
                      <>
                        <div className="min-w-[9rem] flex-1">
                          <div className="break-words font-medium leading-snug">{p.nome}</div>
                          <div className="whitespace-nowrap text-sm tabular-nums text-white/60">{maskPhone(p.telefone)}</div>
                          <div className="text-xs text-white/35">{dateTime(p.created_at)}</div>
                        </div>
                        <div className="ml-auto flex shrink-0 items-center gap-2">
                        <button onClick={() => alternarPago(p)} disabled={agindo} aria-pressed={p.pago}
                          aria-label={p.pago ? `Número ${pad2(n)} pago. Desmarcar` : `Marcar número ${pad2(n)} como pago`}
                          className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition disabled:opacity-50',
                            p.pago ? 'bg-emerald-500/20 text-emerald-100 ring-emerald-400/50' : 'bg-white/5 text-white/70 ring-white/15 hover:bg-white/10')}>
                          <CheckCircle2 className="size-4" /> {p.pago ? 'Pago' : 'Reservado'}
                        </button>
                        <button onClick={() => setLiberar(p)} disabled={agindo} aria-label={`Liberar número ${pad2(n)}`} title="Liberar este número"
                          className="grid size-9 shrink-0 place-items-center rounded-full text-white/50 ring-1 ring-white/10 transition hover:bg-white/10 hover:text-white disabled:opacity-50">
                          <Undo2 className="size-4" />
                        </button>
                        </div>
                      </>
                    ) : <span className="text-sm text-white/35">Livre</span>}
                  </li>
                )
              })}
            </ol>
          </Card>
        )}
      </div>

      {!!reservados && (
        <div className="mt-6 flex justify-center">
          <Button variant="danger" size="sm" onClick={() => { setConfirmacao(''); setLimparAberto(true) }}><Trash2 className="size-4" /> Zerar rifinha</Button>
        </div>
      )}

      <Sheet open={!!liberar} onClose={() => !agindo && setLiberar(null)} title={`Liberar o número ${liberar ? pad2(liberar.numero) : ''}?`}>
        <p className="text-sm leading-relaxed text-white/75">
          O número {liberar && pad2(liberar.numero)} de <strong className="text-white">{liberar?.nome}</strong> volta a ficar disponível para qualquer pessoa reservar.
        </p>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => setLiberar(null)} disabled={agindo}>Cancelar</Button>
          <Button variant="danger" className="flex-1" onClick={confirmarLiberar} loading={agindo}>Liberar número</Button>
        </div>
      </Sheet>

      <Sheet open={limparAberto} onClose={() => !agindo && setLimparAberto(false)} title="Zerar a rifinha?">
        <p className="text-sm leading-relaxed text-white/75">
          Isso libera os <strong className="text-white">{reservados} números reservados</strong> e apaga nomes e telefones. <strong className="text-rose-200">Não dá para desfazer.</strong>
        </p>
        <p className="mt-2 text-sm text-white/55">Se ainda precisar da lista, use "Copiar modelo para o grupo" antes.</p>
        <label className="mt-5 block">
          <span className="mb-2 block text-sm font-medium text-white/75">Para confirmar, digite LIMPAR</span>
          <Input value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} autoComplete="off" autoCapitalize="characters" placeholder="LIMPAR" disabled={agindo} />
        </label>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => setLimparAberto(false)} disabled={agindo}>Cancelar</Button>
          <Button variant="danger" className="flex-1" onClick={limparTudo} loading={agindo} disabled={confirmacao.trim().toUpperCase() !== 'LIMPAR'}><Trash2 className="size-4" /> Zerar tudo</Button>
        </div>
      </Sheet>
    </div>
  )
}
