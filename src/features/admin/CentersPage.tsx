import { CheckCircle2, MapPin, Pencil, Plus, Power, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { digits, maskCep } from '../../lib/format'
import { fetchViaCep } from '../../lib/geo'
import { Button, Card, Field, Input, Select, Sheet, Spinner, cx, toast } from '../../components/ui'
import type { Profile, Settings, ShippingCenter } from '../../lib/types'

const EMPTY: Partial<ShippingCenter> = { nome: '', cep: '', ativo: true, ordem: 1, raio_motoboy_km: 40, responsavel_id: null, substituta_id: null }

/** Centros de envio (RJ e SP): endereço, coordenadas, responsável, substituta e raio do motoboy. */
export function CentersPage() {
  const reload = useCatalog((s) => s.load)
  const [list, setList] = useState<ShippingCenter[] | null>(null)
  const [staff, setStaff] = useState<Profile[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [edit, setEdit] = useState<Partial<ShippingCenter> | null>(null)
  const [cepOriginal, setCepOriginal] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = () => api.listCenters().then(setList).catch((e) => { toast.err(e); setList([]) })
  useEffect(() => { refresh(); api.listStaff().then(setStaff); api.getSettings().then(setSettings) }, [])

  if (!list || !settings) return <Spinner />
  const admins = staff.filter((p) => p.role === 'admin' && p.ativo && !p.removido_em)
  const nome = (id?: string | null) => staff.find((p) => p.id === id)?.nome
  const ausente = (id?: string | null) => !!staff.find((p) => p.id === id)?.ausente

  async function setPadrao(id: string) {
    try { await api.saveSettings({ centro_padrao_id: id || null }); setSettings({ ...settings!, centro_padrao_id: id || null }); reload(); toast.ok('Centro padrão salvo') }
    catch (e) { toast.err(e) }
  }

  async function onCep(v: string) {
    const d = digits(v)
    setEdit((s) => ({ ...s!, cep: d }))
    if (d.length === 8) {
      const r = await fetchViaCep(d)
      if (r) setEdit((s) => ({ ...s!, logradouro: r.logradouro || s!.logradouro, bairro: r.bairro || s!.bairro, cidade: r.localidade, uf: r.uf }))
      else toast.err('CEP não encontrado. Confira os números.')
    }
  }

  async function save() {
    if (!edit) return
    if (!edit.nome?.trim()) return toast.err('Informe o nome do centro')
    if (digits(edit.cep ?? '').length !== 8) return toast.err('Informe o CEP com 8 números')
    setBusy(true)
    try {
      const manual = edit.lat != null && edit.lng != null && String(edit.lat) !== '' && String(edit.lng) !== ''
      const recalcular = !manual || digits(edit.cep!) !== cepOriginal
      const row = { ...edit, lat: manual && !recalcular ? Number(edit.lat) : edit.lat ?? null, lng: manual && !recalcular ? Number(edit.lng) : edit.lng ?? null,
        raio_motoboy_km: Number(edit.raio_motoboy_km || 40), ordem: Number(edit.ordem || 1),
        responsavel_id: edit.responsavel_id || null, substituta_id: edit.substituta_id || null }
      const r = await api.saveCenter(row, recalcular)
      if (r.aviso) toast.err(r.aviso)
      else toast.ok(recalcular ? 'Centro salvo e coordenadas calculadas pelo CEP' : 'Centro salvo')
      setEdit(null); refresh()
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl">Centros de envio</h1>
          <p className="text-xs text-white/50">De onde saem os envios. O site cota o frete a partir de todos os centros ativos; quem assume o pedido escolhe o centro.</p>
        </div>
        <Button size="sm" onClick={() => { setEdit({ ...EMPTY, ordem: list.length + 1 }); setCepOriginal('') }}><Plus className="size-4" /> Novo centro</Button>
      </div>

      <Card className="mb-4">
        <Field label="Centro padrão" hint="Já vem marcado no pedido quando ainda não há centro escolhido. Quem atende só confirma ou troca.">
          <Select value={settings.centro_padrao_id ?? ''} onChange={(e) => setPadrao(e.target.value)}>
            <option value="">— nenhum —</option>
            {list.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </Select>
        </Field>
      </Card>

      {list.length === 0 && <p className="text-sm text-white/50">Nenhum centro cadastrado. Cadastre o do Rio de Janeiro e o de São Paulo.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((c) => (
          <Card key={c.id} className={cx('relative', !c.ativo && 'opacity-60')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 font-display text-lg">
                  {c.nome} {settings.centro_padrao_id === c.id && <Star className="size-4 text-cyan-300" aria-label="Centro padrão" />}
                </div>
                <div className="text-xs text-white/50">{maskCep(c.cep)} · {c.cidade ?? '—'}/{c.uf ?? ''}</div>
              </div>
              <span className={cx('rounded-full px-2 py-0.5 text-[11px] ring-1', c.ativo ? 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/30' : 'bg-white/5 text-white/50 ring-white/10')}>{c.ativo ? 'ativo' : 'inativo'}</span>
            </div>
            <div className="mt-3 space-y-1 text-sm">
              <p className="flex items-center gap-2"><MapPin className="size-4 text-white/40" /> Raio do motoboy: {c.raio_motoboy_km ?? 40} km</p>
              <p className="text-xs text-white/60">Novo pedido no painel: {c.jadlog_painel ? 'Sedex + Jadlog' : 'só Sedex'} (o site do cliente: só Sedex)</p>
              <p className="flex items-center gap-2 text-xs">
                {c.lat != null ? <><CheckCircle2 className="size-4 text-emerald-300" /> Coordenadas ok ({Number(c.lat).toFixed(4)}, {Number(c.lng).toFixed(4)}){c.geocode_fonte ? ` · ${c.geocode_fonte}` : ''}</>
                  : <span className="text-rose-300">Sem coordenadas: o motoboy não é avaliado para este centro</span>}
              </p>
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="soft" onClick={() => { setEdit(c); setCepOriginal(c.cep) }}><Pencil className="size-4" /> Editar</Button>
              <Button size="sm" variant="ghost" onClick={async () => {
                try { await api.saveCenter({ ...c, ativo: !c.ativo }, false); toast.ok(c.ativo ? 'Centro desativado' : 'Centro ativado'); refresh() } catch (e) { toast.err(e) }
              }}><Power className="size-4" /> {c.ativo ? 'Desativar' : 'Ativar'}</Button>
            </div>
          </Card>
        ))}
      </div>
      <p className="mt-4 text-xs text-white/40">Centro inativo não entra na cotação. O estoque continua único para todos os centros.</p>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Editar ${edit.nome}` : 'Novo centro'}>
        {edit && (
          <div className="grid grid-cols-6 gap-3">
            <Field label="Nome" className="col-span-6"><Input value={edit.nome ?? ''} placeholder="Ex.: Rio de Janeiro" onChange={(e) => setEdit({ ...edit, nome: e.target.value })} /></Field>
            <Field label="CEP" className="col-span-3"><Input inputMode="numeric" value={maskCep(edit.cep ?? '')} onChange={(e) => onCep(e.target.value)} /></Field>
            <Field label="Número" className="col-span-3"><Input value={edit.numero ?? ''} onChange={(e) => setEdit({ ...edit, numero: e.target.value })} /></Field>
            <Field label="Rua" className="col-span-6"><Input value={edit.logradouro ?? ''} onChange={(e) => setEdit({ ...edit, logradouro: e.target.value })} /></Field>
            <Field label="Bairro" className="col-span-3"><Input value={edit.bairro ?? ''} onChange={(e) => setEdit({ ...edit, bairro: e.target.value })} /></Field>
            <Field label="Cidade/UF" className="col-span-3"><Input value={edit.cidade ? `${edit.cidade}/${edit.uf ?? ''}` : ''} readOnly placeholder="pelo CEP" /></Field>
            <Field label="Complemento" className="col-span-6"><Input value={edit.complemento ?? ''} onChange={(e) => setEdit({ ...edit, complemento: e.target.value })} /></Field>
            <Field label="Raio do motoboy (km)" className="col-span-3"><Input inputMode="decimal" value={edit.raio_motoboy_km ?? 40} onChange={(e) => setEdit({ ...edit, raio_motoboy_km: e.target.value as any })} /></Field>
            <Field label="Ordem" className="col-span-3" hint="Desempate e listagem"><Input inputMode="numeric" value={edit.ordem ?? 1} onChange={(e) => setEdit({ ...edit, ordem: e.target.value as any })} /></Field>
            <Field label="Latitude" className="col-span-3" hint="Vazio = calcular pelo CEP"><Input inputMode="decimal" value={edit.lat ?? ''} onChange={(e) => setEdit({ ...edit, lat: e.target.value === '' ? null : (e.target.value as any) })} /></Field>
            <Field label="Longitude" className="col-span-3"><Input inputMode="decimal" value={edit.lng ?? ''} onChange={(e) => setEdit({ ...edit, lng: e.target.value === '' ? null : (e.target.value as any) })} /></Field>
            <label className="col-span-6 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!edit.ativo} onChange={(e) => setEdit({ ...edit, ativo: e.target.checked })} /> Centro ativo (entra na cotação de frete)
            </label>
            <label className="col-span-6 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={!!edit.jadlog_painel} onChange={(e) => setEdit({ ...edit, jadlog_painel: e.target.checked })} />
              <span>Oferecer Jadlog no Novo pedido do painel<span className="block text-[11px] text-white/40">O site do cliente continua só com Sedex e motoboy.</span></span>
            </label>
            <Button className="col-span-6" loading={busy} onClick={save}>Salvar centro</Button>
            <p className="col-span-6 text-[11px] text-white/40">Ao salvar com CEP novo, as coordenadas são calculadas automaticamente.</p>
          </div>
        )}
      </Sheet>
    </div>
  )
}
