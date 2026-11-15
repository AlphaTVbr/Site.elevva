import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, ChevronRight, Gavel, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { brl } from '../../lib/format'
import { Button, Card, Field, Input, Select, Sheet, Spinner, cx, toast } from '../../components/ui'
import type { ArremateDinamica, ArrematePadrao } from '../../lib/types'

export const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
export const dataBR = (iso: string) => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}` }

/** Lista das dinâmicas de arremate (só ADM). */
export function ArrematesPage() {
  const nav = useNavigate()
  const [list, setList] = useState<ArremateDinamica[] | null>(null)
  const [nova, setNova] = useState<{ nome: string; data: string; padrao_id: string | null } | null>(null)
  const [padroes, setPadroes] = useState<ArrematePadrao[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.arremates.listDinamicas().then(setList).catch((e) => { toast.err(e); setList([]) })
    api.arremates.listPadroes().then(setPadroes).catch(() => {})
  }, [])

  async function criar() {
    if (!nova || nova.nome.trim().length < 2) return toast.err(new Error('Dê um nome para a dinâmica.'))
    setBusy(true)
    try { const id = await api.arremates.saveDinamica(nova); nav(`/painel/arremates/${id}`) }
    catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  if (!list) return <Spinner />
  const hoje = hojeSP()
  const totalHoje = list.filter((d) => d.data === hoje).reduce((s, d) => s + (d.total ?? 0), 0)

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl">Ações no grupo</h1>
        <Button size="sm" onClick={() => setNova({ nome: '', data: hoje, padrao_id: padroes[0]?.id ?? null })}><Plus className="size-4" /> Nova dinâmica</Button>
      </div>
      <p className="mb-4 text-xs text-white/45">Dinâmicas do grupo do WhatsApp. O valor é sempre o preço da dinâmica e o estoque do catálogo não muda.</p>

      {totalHoje > 0 && (
        <Card className="mb-3 flex items-center justify-between text-sm">
          <span className="text-white/60">Ações confirmadas hoje</span>
          <b className="font-display text-lg text-gold">{brl(totalHoje)}</b>
        </Card>
      )}

      {list.length === 0 ? (
        <Card className="py-10 text-center text-sm text-white/50">
          <Gavel className="mx-auto mb-2 size-8 text-white/25" />
          Nenhuma dinâmica ainda. Toque em <b>Nova dinâmica</b> para começar.
        </Card>
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((d) => (
            <Link key={d.id} to={`/painel/arremates/${d.id}`}>
              <Card className="flex items-center gap-3 p-3 active:bg-white/5">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-cyan-400/10 text-cyan-300 ring-1 ring-cyan-400/25"><Gavel className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{d.nome}</span>
                  <span className="flex items-center gap-1.5 text-xs text-white/45">
                    <CalendarDays className="size-3.5" /> {dataBR(d.data)} · {d.linhas ?? 0} {d.linhas === 1 ? 'venda' : 'vendas'}
                    {d.status === 'encerrada' && <span className="text-white/35">· encerrada</span>}
                  </span>
                </span>
                <span className={cx('font-display text-base', (d.total ?? 0) > 0 ? 'text-gold' : 'text-white/35')}>{brl(d.total ?? 0)}</span>
                <ChevronRight className="size-4 text-white/30" />
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Sheet open={!!nova} onClose={() => !busy && setNova(null)} title="Nova dinâmica">
        {nova && (
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); criar() }}>
            <Field label="Nome"><Input autoFocus maxLength={80} placeholder="Ex.: Ação de sexta" value={nova.nome} onChange={(e) => setNova({ ...nova, nome: e.target.value })} /></Field>
            <Field label="Data" hint="As vendas confirmadas entram no dashboard deste dia."><Input type="date" value={nova.data} onChange={(e) => setNova({ ...nova, data: e.target.value })} /></Field>
            {padroes.length > 0 && (
              <Field label="Padrão de anotação da folha" hint={padroes.find((p) => p.id === nova.padrao_id)?.descricao}>
                <Select value={nova.padrao_id ?? ''} onChange={(e) => setNova({ ...nova, padrao_id: e.target.value || null })}>
                  {padroes.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </Select>
              </Field>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setNova(null)} disabled={busy}>Cancelar</Button>
              <Button type="submit" className="flex-1" loading={busy}>Criar e cadastrar itens</Button>
            </div>
          </form>
        )}
      </Sheet>
    </div>
  )
}
