import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { Button, Field, Input, Select, Sheet, Spinner, toast } from '../../components/ui'
import { GoalBar, Panel, today } from './parts'
import type { Goal, GoalProgress, Profile } from '../../lib/types'

/** 2.3 Metas: ADM cadastra por vendedor ou geral, por dia / semana / mês. */
export function GoalsPage() {
  const [current, setCurrent] = useState<GoalProgress[] | null>(null)
  const [all, setAll] = useState<GoalProgress[]>([])
  const [staff, setStaff] = useState<Profile[]>([])
  const [form, setForm] = useState<Goal | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = () => Promise.all([api.goalsProgress(true), api.goalsProgress(false)]).then(([c, a]) => { setCurrent(c); setAll(a) })
  useEffect(() => { refresh(); api.listStaff().then(setStaff) }, [])

  const blank = (): Goal => ({ seller_id: null, periodo: 'mes', metrica: 'faturamento', inicio: today().slice(0, 8) + '01', valor_meta: 10000 })

  async function save() {
    if (!form || !(Number(form.valor_meta) > 0)) return toast.err('Informe o valor da meta')
    setBusy(true)
    try { await api.saveGoal({ ...form, valor_meta: Number(form.valor_meta) }); toast.ok('Meta salva'); setForm(null); refresh() }
    catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  if (!current) return <Spinner />
  const past = all.filter((g) => !current.some((c) => c.id === g.id))
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl">Metas</h1>
          <p className="text-sm text-white/50">Quando uma meta é batida, todos os ADMs recebem um push.</p>
        </div>
        <Button size="sm" onClick={() => setForm(blank())}><Plus className="size-4" /> Nova meta</Button>
      </div>

      <Panel title="Em andamento">
        {current.length === 0 ? <p className="py-4 text-center text-sm text-white/40">Nenhuma meta para o período atual.</p> : (
          <div className="flex flex-col gap-5">
            {current.map((g) => (
              <div key={g.id} className="flex items-start gap-2">
                <div className="flex-1"><GoalBar g={g} /></div>
                <button className="p-1 text-white/30 hover:text-rose-300" aria-label="Remover meta"
                  onClick={async () => { if (confirm('Remover esta meta?')) { await api.deleteGoal(g.id); refresh() } }}><Trash2 className="size-4" /></button>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {past.length > 0 && (
        <Panel title="Outros períodos">
          <div className="flex flex-col gap-5 opacity-80">{past.map((g) => <GoalBar key={g.id} g={g} />)}</div>
        </Panel>
      )}

      <Sheet open={!!form} onClose={() => setForm(null)} title="Nova meta">
        {form && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Para quem" className="col-span-2">
              <Select value={form.seller_id ?? ''} onChange={(e) => setForm({ ...form, seller_id: e.target.value || null })}>
                <option value="">Loja (geral)</option>
                {staff.filter((s) => s.role === 'vendedor' && !s.removido_em).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </Select>
            </Field>
            <Field label="Período">
              <Select value={form.periodo} onChange={(e) => setForm({ ...form, periodo: e.target.value as Goal['periodo'] })}>
                <option value="dia">Dia</option><option value="semana">Semana (7 dias)</option><option value="mes">Mês</option>
              </Select>
            </Field>
            <Field label="Começa em" hint={form.periodo === 'mes' ? 'Vale até o fim desse mês' : form.periodo === 'semana' ? 'Vale por 7 dias' : 'Vale só nesse dia'}>
              <Input type="date" className="[color-scheme:dark]" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} />
            </Field>
            <Field label="Medida">
              <Select value={form.metrica} onChange={(e) => setForm({ ...form, metrica: e.target.value as Goal['metrica'] })}>
                <option value="faturamento">Faturamento (R$)</option><option value="quantidade">Itens vendidos</option>
              </Select>
            </Field>
            <Field label={form.metrica === 'quantidade' ? 'Meta (itens)' : 'Meta (R$)'}>
              <Input inputMode="decimal" value={form.valor_meta} onChange={(e) => setForm({ ...form, valor_meta: e.target.value.replace(',', '.') as any })} />
            </Field>
            <Button className="col-span-2 mt-2" loading={busy} onClick={save}>Salvar meta</Button>
          </div>
        )}
      </Sheet>
    </div>
  )
}
