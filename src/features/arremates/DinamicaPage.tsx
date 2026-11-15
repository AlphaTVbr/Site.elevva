import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Camera, CheckCircle2, ChevronRight, FileText, Keyboard, Lock, LockOpen, Pencil, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { brl, dateTime } from '../../lib/format'
import { Button, Card, Field, Input, Select, Sheet, Spinner, cx, toast } from '../../components/ui'
import type { ArremateDetalhe, ArremateFolha, ArremateVenda, Product } from '../../lib/types'
import { FolhaFlow } from './FolhaFlow'
import { dataBR } from './ArrematesPage'
import { parseBRL, toInputBRL } from './money'

type ItemDraft = { id?: string; product_id: string; nome: string; apelidos: string; qtd: string; preco: string; ordem?: number }
const STATUS_FOLHA: Record<ArremateFolha['status'], { label: string; cls: string }> = {
  enviada: { label: 'aguardando leitura', cls: 'text-white/50' },
  lida: { label: 'aguardando confirmação', cls: 'text-amber-200' },
  falhou: { label: 'leitura falhou: digitar', cls: 'text-rose-300' },
  confirmada: { label: 'confirmada', cls: 'text-emerald-300' },
}

export function DinamicaPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const [d, setD] = useState<ArremateDetalhe | null>(null)
  const [produtos, setProdutos] = useState<Product[]>([])
  const [item, setItem] = useState<ItemDraft | null>(null)
  const [fluxo, setFluxo] = useState<{ folha: ArremateFolha; file?: File | null } | null>(null)
  const [excluirVenda, setExcluirVenda] = useState<ArremateVenda | null>(null)
  const [editNome, setEditNome] = useState<{ nome: string; data: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => api.arremates.getDinamica(id!).then(setD).catch((e) => toast.err(e)), [id])
  useEffect(() => { refresh(); api.listProducts(true).then(setProdutos).catch(() => {}) }, [refresh])

  const vendidoPorItem = useMemo(() => {
    const m: Record<string, number> = {}
    for (const v of d?.vendas ?? []) if (v.item_id) m[v.item_id] = (m[v.item_id] ?? 0) + v.qtd
    return m
  }, [d])

  if (!d) return <Spinner />
  const { dinamica, itens, folhas, vendas } = d
  const total = vendas.reduce((s, v) => s + v.valor, 0)
  const aberta = dinamica.status === 'aberta'

  async function salvarItem() {
    if (!item) return
    const prod = produtos.find((p) => p.id === item.product_id)
    const preco = parseBRL(item.preco), qtd = parseInt(item.qtd, 10)
    if (!prod) return toast.err(new Error('Escolha o produto do catálogo.'))
    if (!(preco >= 0)) return toast.err(new Error('Informe o preço da ação (ex.: 450,00).'))
    if (!(qtd >= 0)) return toast.err(new Error('Informe a quantidade disponível.'))
    setBusy(true)
    try {
      await api.arremates.saveItem({ id: item.id, dinamica_id: dinamica.id, product_id: prod.id, nome: item.nome.trim() || prod.nome, apelidos: item.apelidos.split(','), qtd_disponivel: qtd, preco, ordem: item.ordem ?? itens.length + 1 })
      setItem(null); await refresh(); toast.ok('Item salvo')
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  async function anexar(file: File | undefined) {
    if (!file) return
    if (!itens.length) return toast.err(new Error('Cadastre os itens da dinâmica antes de anexar a folha.'))
    setBusy(true)
    try { const folha = await api.arremates.enviarFoto(dinamica.id, file); setFluxo({ folha, file }); refresh() }
    catch (e) { toast.err(e) } finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }
  async function digitar() {
    try { const folha = await api.arremates.criarFolhaManual(dinamica.id); setFluxo({ folha }); refresh() } catch (e) { toast.err(e) }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <Link to="/painel/arremates" className="mb-3 inline-flex items-center gap-1 text-sm text-white/55"><ArrowLeft className="size-4" /> Dinâmicas</Link>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate font-display text-2xl">{dinamica.nome}</h1>
          <div className="text-xs text-white/45">{dataBR(dinamica.data)} · {aberta ? 'aberta' : 'encerrada'}</div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-white/45">Confirmado</div>
          <div className="font-display text-xl text-gold">{brl(total)}</div>
        </div>
      </div>
      <div className="mb-5 flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={() => setEditNome({ nome: dinamica.nome, data: dinamica.data })}><Pencil className="size-4" /> Editar</Button>
        <Button size="sm" variant="ghost" onClick={async () => { await api.arremates.saveDinamica({ ...dinamica, status: aberta ? 'encerrada' : 'aberta' }); refresh() }}>
          {aberta ? <><Lock className="size-4" /> Encerrar</> : <><LockOpen className="size-4" /> Reabrir</>}
        </Button>
      </div>

      {/* ---------- itens ---------- */}
      <section className="mb-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-display text-sm tracking-wider text-white/70">ITENS DA DINÂMICA</h2>
          <Button size="sm" onClick={() => setItem({ product_id: '', nome: '', apelidos: '', qtd: '1', preco: '' })}><Plus className="size-4" /> Item</Button>
        </div>
        {itens.length === 0 ? <Card className="py-6 text-center text-sm text-white/50">Cadastre os produtos desta dinâmica com o preço da ação.</Card> : (
          <div className="flex flex-col gap-1.5">
            {itens.map((it) => {
              const vendido = vendidoPorItem[it.id] ?? 0
              return (
                <Card key={it.id} className="flex items-center gap-3 p-3">
                  <button className="min-w-0 flex-1 text-left" onClick={() => setItem({ id: it.id, product_id: it.product_id ?? '', nome: it.nome, apelidos: it.apelidos.join(', '), qtd: String(it.qtd_disponivel), preco: toInputBRL(it.preco), ordem: it.ordem })}>
                    <div className="truncate text-sm font-medium">{it.nome}</div>
                    <div className="text-xs text-white/45">
                      <span className={cx(vendido > it.qtd_disponivel && 'text-amber-300')}>{vendido}/{it.qtd_disponivel} vendidos</span>
                      {it.apelidos.length > 0 && <> · na folha: {it.apelidos.join(', ')}</>}
                    </div>
                  </button>
                  <b className="font-display">{brl(it.preco)}</b>
                  <button aria-label={`Excluir ${it.nome}`} className="grid size-9 place-items-center text-rose-300" onClick={async () => {
                    if (!confirm(`Excluir o item "${it.nome}"?`)) return
                    try { await api.arremates.deleteItem(it.id); refresh() } catch (e) { toast.err(e) }
                  }}><Trash2 className="size-4" /></button>
                </Card>
              )
            })}
          </div>
        )}
      </section>

      {/* ---------- folhas ---------- */}
      <section className="mb-6">
        <h2 className="mb-2 font-display text-sm tracking-wider text-white/70">FOLHAS</h2>
        <div className="mb-2 grid grid-cols-2 gap-2">
          <Button onClick={() => fileRef.current?.click()} loading={busy}><Camera className="size-4" /> Anexar foto</Button>
          <Button variant="ghost" onClick={digitar}><Keyboard className="size-4" /> Digitar linhas</Button>
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif,image/*" className="hidden" onChange={(e) => anexar(e.target.files?.[0])} />
        <p className="mb-2 text-[11px] text-white/40">JPG, PNG ou HEIC (foto do iPhone). A foto original fica guardada com o registro.</p>
        {folhas.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {folhas.map((f) => {
              const st = STATUS_FOLHA[f.status]
              const vs = vendas.filter((v) => v.folha_id === f.id)
              return (
                <Card key={f.id} className="flex items-center gap-3 p-3">
                  <span className={cx('grid size-9 shrink-0 place-items-center rounded-lg ring-1', f.status === 'confirmada' ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30' : 'bg-white/5 text-white/60 ring-white/10')}>
                    {f.status === 'confirmada' ? <CheckCircle2 className="size-4" /> : f.origem === 'foto' ? <Camera className="size-4" /> : <FileText className="size-4" />}
                  </span>
                  <button className="min-w-0 flex-1 text-left" disabled={f.status === 'confirmada' && !f.foto_path}
                    onClick={async () => {
                      if (f.status !== 'confirmada') return setFluxo({ folha: f })
                      const url = f.foto_path ? await api.arremates.urlFoto(f.foto_path) : null
                      if (url) window.open(url, '_blank')
                    }}>
                    <div className="text-sm">{f.origem === 'foto' ? 'Foto da folha' : 'Linhas digitadas'} <span className="text-white/40">· {dateTime(f.created_at)}</span></div>
                    <div className={cx('text-xs', st.cls)}>{st.label}{f.status === 'confirmada' ? ` · ${vs.length} vendas · ${brl(vs.reduce((s, v) => s + v.valor, 0))}` : ''}</div>
                  </button>
                  {f.status !== 'confirmada' ? (
                    <>
                      <ChevronRight className="size-4 text-white/30" />
                      <button aria-label="Descartar folha" className="grid size-9 place-items-center text-rose-300" onClick={async () => {
                        if (!confirm('Descartar esta folha? Nada foi salvo como venda.')) return
                        try { await api.arremates.descartarFolha(f); refresh() } catch (e) { toast.err(e) }
                      }}><Trash2 className="size-4" /></button>
                    </>
                  ) : f.foto_path && <span className="text-[11px] text-cyan-200">ver foto</span>}
                </Card>
              )
            })}
          </div>
        )}
      </section>

      {/* ---------- vendas confirmadas ---------- */}
      <section>
        <h2 className="mb-2 font-display text-sm tracking-wider text-white/70">VENDAS CONFIRMADAS</h2>
        {vendas.length === 0 ? <Card className="py-6 text-center text-sm text-white/50">Nenhuma venda confirmada ainda.</Card> : (
          <Card className="divide-y divide-white/5 p-0">
            {vendas.map((v) => (
              <div key={v.id} className="flex items-center gap-2 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate">
                    {v.cliente}
                    {v.grupo && <span className="ml-1.5 rounded bg-violet-400/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-violet-200">{v.grupo}</span>}
                  </div>
                  <div className="truncate text-xs text-white/45">{v.qtd} × {v.produto_nome} · {brl(v.preco_unit)}{v.obs ? ` · ${v.obs}` : ''}</div>
                </div>
                <b className="font-display">{brl(v.valor)}</b>
                <button aria-label={`Excluir venda de ${v.cliente}`} className="grid size-8 place-items-center text-white/35 hover:text-rose-300" onClick={() => setExcluirVenda(v)}><Trash2 className="size-4" /></button>
              </div>
            ))}
            <div className="flex items-center justify-between px-3 py-3"><span className="text-white/60">Total</span><b className="font-display text-lg text-gold">{brl(total)}</b></div>
          </Card>
        )}
        {vendas.length === 0 && folhas.length === 0 && (
          <button className="mt-6 flex w-full items-center justify-center gap-1.5 text-xs text-rose-300/80" onClick={async () => {
            if (!confirm(`Excluir a dinâmica "${dinamica.nome}"?`)) return
            try { await api.arremates.deleteDinamica(dinamica.id); nav('/painel/arremates') } catch (e) { toast.err(e) }
          }}><Trash2 className="size-3.5" /> Excluir esta dinâmica</button>
        )}
      </section>

      {/* item */}
      <Sheet open={!!item} onClose={() => !busy && setItem(null)} title={item?.id ? 'Editar item' : 'Novo item'}>
        {item && (
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); salvarItem() }}>
            <Field label="Produto do catálogo">
              <Select value={item.product_id} onChange={(e) => { const p = produtos.find((x) => x.id === e.target.value); setItem({ ...item, product_id: e.target.value, nome: p?.nome ?? item.nome }) }}>
                <option value="">Escolher…</option>
                {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}{!p.ativo ? ' (inativo)' : ''}</option>)}
              </Select>
            </Field>
            <Field label="Como aparece na folha (opcional)" hint="Apelidos separados por vírgula, ex.: TG 1, Tirz 1. Ajuda a leitura a reconhecer o produto.">
              <Input value={item.apelidos} placeholder="TG 1, T.G" onChange={(e) => setItem({ ...item, apelidos: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Qtd disponível"><Input inputMode="numeric" value={item.qtd} onChange={(e) => setItem({ ...item, qtd: e.target.value.replace(/\D/g, '') })} /></Field>
              <Field label="Preço na ação (R$)"><Input inputMode="decimal" placeholder="450,00" value={item.preco} onChange={(e) => setItem({ ...item, preco: e.target.value })} /></Field>
            </div>
            <p className="text-[11px] text-white/40">O valor da venda usa este preço, nunca o do catálogo. O estoque do catálogo não muda.</p>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setItem(null)} disabled={busy}>Cancelar</Button>
              <Button type="submit" className="flex-1" loading={busy}>Salvar item</Button>
            </div>
          </form>
        )}
      </Sheet>

      {/* editar dinâmica */}
      <Sheet open={!!editNome} onClose={() => setEditNome(null)} title="Editar dinâmica">
        {editNome && (
          <form className="flex flex-col gap-4" onSubmit={async (e) => { e.preventDefault(); try { await api.arremates.saveDinamica({ ...dinamica, ...editNome }); setEditNome(null); refresh() } catch (er) { toast.err(er) } }}>
            <Field label="Nome"><Input value={editNome.nome} maxLength={80} onChange={(e) => setEditNome({ ...editNome, nome: e.target.value })} /></Field>
            <Field label="Data" hint={vendas.length ? 'Vendas já confirmadas mantêm a data em que foram salvas.' : undefined}><Input type="date" value={editNome.data} onChange={(e) => setEditNome({ ...editNome, data: e.target.value })} /></Field>
            <Button type="submit">Salvar</Button>
          </form>
        )}
      </Sheet>

      {/* excluir venda confirmada */}
      <Sheet open={!!excluirVenda} onClose={() => !busy && setExcluirVenda(null)} title="Excluir venda?">
        {excluirVenda && (
          <div className="flex flex-col gap-4 text-sm">
            <p><b>{excluirVenda.cliente}</b> · {excluirVenda.qtd} × {excluirVenda.produto_nome} · <b>{brl(excluirVenda.valor)}</b></p>
            <p className="text-white/55">A venda sai do total e do dashboard. A exclusão fica registrada no histórico de ações.</p>
            <div className="flex gap-2">
              <Button variant="ghost" className="flex-1" onClick={() => setExcluirVenda(null)}>Cancelar</Button>
              <Button variant="danger" className="flex-1" loading={busy} onClick={async () => {
                setBusy(true)
                try { await api.arremates.excluirVenda(excluirVenda.id); setExcluirVenda(null); refresh(); toast.ok('Venda excluída') }
                catch (e) { toast.err(e) } finally { setBusy(false) }
              }}>Excluir</Button>
            </div>
          </div>
        )}
      </Sheet>

      {fluxo && (
        <FolhaFlow folha={fluxo.folha} file={fluxo.file} itens={itens} vendidoPorItem={vendidoPorItem}
          onClose={() => { setFluxo(null); refresh() }} onSaved={() => { setFluxo(null); refresh() }} />
      )}
    </div>
  )
}

