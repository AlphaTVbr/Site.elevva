import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChevronsDown, ChevronsUp, Check, ImagePlus, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { brl, precoPorUnidade, slugify } from '../../lib/format'
import { Button, Card, Field, Input, Select, Sheet, Spinner, Textarea, cx, toast } from '../../components/ui'
import { ProductVisual } from '../../components/ProductVisual'
import { Foto } from '../../components/Foto'
import { hasDims, type Category, type Product } from '../../lib/types'

type Draft = Partial<Product> & { custo?: number }
/** número positivo ou vazio (vazio = sem medida cadastrada) */
const pos = (v: unknown) => (Number(v) > 0 ? Number(v) : null)

export function ProductsPage() {
  const [list, setList] = useState<Product[] | null>(null)
  const [cats, setCats] = useState<Category[]>([])
  const [edit, setEdit] = useState<Draft | null>(null)
  const [ordenando, setOrdenando] = useState(false)
  const reloadCatalog = useCatalog((s) => s.load)

  const refresh = useCallback(async () => {
    const [p, c] = await Promise.all([api.listProducts(true), api.listCategories(true)])
    setList(p); setCats(c); reloadCatalog()
  }, [reloadCatalog])
  useEffect(() => { refresh() }, [refresh])

  if (!list) return <Spinner />
  const proxOrdem = list.reduce((m, p) => Math.max(m, p.ordem ?? 0), 0) + 1
  if (ordenando) return <ReorderList list={list} cats={cats} onDone={() => { setOrdenando(false); refresh() }} />
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl">Produtos <span className="text-base text-white/40">({list.filter((p) => p.ativo).length} ativos)</span></h1>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOrdenando(true)}><ArrowUpDown className="size-4" /> Ordenar</Button>
          <Button size="sm" onClick={() => setEdit({ ativo: true, destaque: false, estoque: 0, preco_venda: 0, custo: 0, cor: '#8b5cf6', category_id: cats[0]?.id, peso_g: null, altura_cm: null, largura_cm: null, comprimento_cm: null, ordem: proxOrdem })}>
            <Plus className="size-4" /> Novo
          </Button>
        </div>
      </div>
      {list.some((p) => p.ativo && !hasDims(p)) && (
        <div className="mb-3 flex items-center gap-2 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100 ring-1 ring-amber-400/30">
          <AlertTriangle className="size-4 shrink-0" />
          {list.filter((p) => p.ativo && !hasDims(p)).length} produto(s) sem peso ou medidas da embalagem. Sem isso o Sedex não é cotado e o pedido entra com frete a definir.
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {list.map((p) => {
          const margin = p.custo != null && p.preco_venda ? ((p.preco_venda - p.custo) / p.preco_venda) * 100 : null
          return (
            <button key={p.id} onClick={() => setEdit({ ...p })} className="w-full min-w-0 text-left">
              <Card className={cx('flex gap-3 p-3 hover:ring-1 hover:ring-cyan-400/40', !p.ativo && 'opacity-50')}>
                <div className="size-16 shrink-0 overflow-hidden rounded-xl"><ProductVisual product={p} icon={cats.find((c) => c.id === p.category_id)?.icone} sizes="64px" /></div>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="truncate font-medium">{p.nome}</div>
                  <div className="text-white/50">{cats.find((c) => c.id === p.category_id)?.nome ?? 'Sem categoria'}{!p.ativo && ' · inativo'}</div>
                  {!hasDims(p) && <div className="text-[11px] text-amber-300">sem peso/medidas para o frete</div>}
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                    <span>Venda <b>{brl(p.preco_venda)}</b></span>
                    <span className="text-white/50">Custo {brl(p.custo)}</span>
                    {margin != null && <span className="text-emerald-300">{margin.toFixed(0)}%</span>}
                  </div>
                </div>
                <div className={cx('self-center font-display text-lg', p.estoque === 0 ? 'text-rose-300' : p.estoque <= 2 ? 'text-amber-300' : '')}>{p.estoque}</div>
              </Card>
            </button>
          )
        })}
      </div>
      <ProductEditor draft={edit} cats={cats} products={list} onClose={() => setEdit(null)} onSaved={refresh} />
    </div>
  )
}

/** Ordem dos produtos no catálogo: setas, topo/fim ou digitar a posição. Cada mudança é salva na hora. */
function ReorderList({ list, cats, onDone }: { list: Product[]; cats: Category[]; onDone: () => void }) {
  const [items, setItems] = useState<Product[]>(() => [...list].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || a.nome.localeCompare(b.nome, 'pt-BR')))
  const [salvando, setSalvando] = useState(false)
  const [destaqueId, setDestaqueId] = useState<string | null>(null)

  async function aplicar(nova: Product[], movido: string) {
    const antes = items
    setItems(nova); setDestaqueId(movido)
    // só grava quem ficou numa posição diferente da que tem salva
    const mudou = nova.map((p, i) => ({ id: p.id, ordem: i + 1, antes: p.ordem ?? 0 })).filter((x) => x.antes !== x.ordem).map(({ id, ordem }) => ({ id, ordem }))
    if (!mudou.length) return
    setSalvando(true)
    try {
      await api.setProductOrder(mudou)
      setItems((cur) => cur.map((p, i) => ({ ...p, ordem: i + 1 })))
    } catch (e) { toast.err(e); setItems(antes) } finally { setSalvando(false) }
  }
  const mover = (de: number, para: number) => {
    const alvo = Math.max(0, Math.min(items.length - 1, para))
    if (alvo === de) return
    const nova = [...items]; const [p] = nova.splice(de, 1); nova.splice(alvo, 0, p)
    aplicar(nova, p.id)
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl">Ordem no catálogo</h1>
        <Button size="sm" onClick={onDone}><Check className="size-4" /> Pronto</Button>
      </div>
      <p className="mb-4 text-xs text-white/45">
        O primeiro da lista aparece primeiro no site. Use as setas, mande para o topo ou para o fim, ou toque no número e digite a posição.
        {salvando ? <span className="ml-1 text-cyan-300">Salvando…</span> : <span className="ml-1 text-emerald-300">Salvo automaticamente.</span>}
      </p>
      <div className="flex flex-col gap-1.5">
        {items.map((p, i) => (
          <div key={p.id} className={cx('flex items-center gap-2 rounded-2xl bg-white/[.03] p-2 ring-1 transition', destaqueId === p.id ? 'ring-cyan-300/60 bg-cyan-400/[.06]' : 'ring-white/10', !p.ativo && 'opacity-50')}>
            <input aria-label={`Posição de ${p.nome}`} inputMode="numeric" defaultValue={i + 1} key={`${p.id}-${i}`}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
              onBlur={(e) => { const n = parseInt(e.currentTarget.value, 10); if (Number.isFinite(n) && n - 1 !== i) mover(i, n - 1); else e.currentTarget.value = String(i + 1) }}
              className="h-9 w-10 shrink-0 rounded-lg bg-white/5 text-center text-sm font-semibold outline-none ring-1 ring-white/10 focus:ring-cyan-400/60" />
            <div className="size-10 shrink-0 overflow-hidden rounded-lg"><ProductVisual product={p} icon={cats.find((c) => c.id === p.category_id)?.icone} sizes="64px" /></div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{p.nome}</div>
              <div className="truncate text-[11px] text-white/45">{cats.find((c) => c.id === p.category_id)?.nome ?? 'Sem categoria'}{p.destaque ? ' · destaque' : ''}{!p.ativo ? ' · inativo' : ''}</div>
            </div>
            <div className="flex shrink-0 items-center">
              <OrdBtn label="Mandar para o topo" disabled={i === 0} onClick={() => mover(i, 0)}><ChevronsUp className="size-4" /></OrdBtn>
              <OrdBtn label="Subir" disabled={i === 0} onClick={() => mover(i, i - 1)}><ArrowUp className="size-4" /></OrdBtn>
              <OrdBtn label="Descer" disabled={i === items.length - 1} onClick={() => mover(i, i + 1)}><ArrowDown className="size-4" /></OrdBtn>
              <OrdBtn label="Mandar para o fim" disabled={i === items.length - 1} onClick={() => mover(i, items.length - 1)}><ChevronsDown className="size-4" /></OrdBtn>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function OrdBtn({ children, onClick, label, disabled }: { children: React.ReactNode; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className="grid size-8 place-items-center rounded-lg text-white/70 transition hover:bg-white/10 disabled:opacity-20 sm:size-9">
      {children}
    </button>
  )
}

function ProductEditor({ draft, cats, products, onClose, onSaved }: { draft: Draft | null; cats: Category[]; products: Product[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const [d, setD] = useState<Draft>({})
  const [busy, setBusy] = useState(false)
  // oferta progressiva: 3 linhas digitadas (texto); o servidor valida quantidades e preços ao salvar
  const [oferta, setOferta] = useState<{ ativa: boolean; linhas: { qtd: string; preco: string }[] }>({ ativa: false, linhas: [] })
  useEffect(() => {
    if (!draft) return
    setD(draft)
    const o = draft.oferta_progressiva
    setOferta(o?.length
      ? { ativa: true, linhas: [...o].sort((a, b) => a.qtd - b.qtd).map((x) => ({ qtd: String(x.qtd), preco: String(x.preco_total) })) }
      : { ativa: false, linhas: [{ qtd: '1', preco: '' }, { qtd: '2', preco: '' }, { qtd: '3', preco: '' }] })
  }, [draft])
  const up = (k: keyof Draft, v: any) => setD((s) => ({ ...s, [k]: v }))
  const current = products.find((p) => p.id === d.id)

  async function save() {
    if (!d.nome?.trim()) return toast.err('Informe o nome')
    if (!(Number(d.preco_venda) > 0)) return toast.err('Informe o preço de venda')
    if (oferta.ativa && oferta.linhas.some((l) => !(Number(l.qtd) > 0) || !(Number(l.preco.replace(',', '.')) > 0)))
      return toast.err('Preencha as 3 opções da oferta (quantidade e preço total)')
    setBusy(true)
    try {
      const { images, ...rest } = d
      await api.saveProduct({
        ...rest, slug: d.slug || slugify(d.nome), preco_venda: Number(d.preco_venda), custo: Number(d.custo ?? 0),
        oferta_progressiva: oferta.ativa ? oferta.linhas.map((l) => ({ qtd: Number(l.qtd), preco_total: Number(l.preco.replace(',', '.')) })) : null,
        apresentacao: d.apresentacao?.trim() || null,
        estoque_minimo: Math.max(0, Math.floor(Number(d.estoque_minimo ?? 1))),
        qtd_atacado: d.qtd_atacado && Number(d.qtd_atacado) >= 2 && d.preco_atacado ? Math.floor(Number(d.qtd_atacado)) : null,
        preco_atacado: d.qtd_atacado && Number(d.qtd_atacado) >= 2 && d.preco_atacado ? Number(d.preco_atacado) : null,
        estoque: Math.max(0, Math.floor(Number(d.estoque ?? 0))),
        peso_g: pos(d.peso_g), altura_cm: pos(d.altura_cm), largura_cm: pos(d.largura_cm), comprimento_cm: pos(d.comprimento_cm),
      })
      await onSaved()
      if (!hasDims({ peso_g: pos(d.peso_g), altura_cm: pos(d.altura_cm), largura_cm: pos(d.largura_cm), comprimento_cm: pos(d.comprimento_cm) }))
        toast.err('Produto salvo, mas sem peso/medidas: o Sedex não será cotado para ele')
      else toast.ok('Produto salvo')
      onClose()
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  async function upload(files: FileList | null) {
    if (!files || !d.id) return
    setBusy(true)
    try { for (const f of Array.from(files)) await api.uploadProductImage(d.id, f); await onSaved(); toast.ok('Foto enviada') }
    catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  return (
    <Sheet open={!!draft} onClose={onClose} title={d.id ? 'Editar produto' : 'Novo produto'} wide>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Nome" className="col-span-2"><Input value={d.nome ?? ''} onChange={(e) => up('nome', e.target.value)} /></Field>
        <Field label="Categoria"><Select value={d.category_id ?? ''} onChange={(e) => up('category_id', e.target.value || null)}>
          <option value="">Sem categoria</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </Select></Field>
        <Field label="Cor do visual (sem foto)"><Input type="color" className="p-1" value={d.cor ?? '#8b5cf6'} onChange={(e) => up('cor', e.target.value)} /></Field>
        <Field label="Preço de venda (fixo)"><Input inputMode="decimal" value={d.preco_venda ?? ''} onChange={(e) => up('preco_venda', e.target.value.replace(',', '.'))} /></Field>
        <Field label="Valor de custo" hint="Nunca aparece para o cliente"><Input inputMode="decimal" value={d.custo ?? ''} onChange={(e) => up('custo', e.target.value.replace(',', '.'))} /></Field>
        <Field label="Apresentação" className="col-span-2" hint='Ex.: "Caixa com 4 unidades", "Pote 900 g"'><Input value={d.apresentacao ?? ''} onChange={(e) => up('apresentacao', e.target.value)} /></Field>
        <Field label="Preço por quantidade: a partir de" hint="Deixe vazio se não houver"><Input inputMode="numeric" placeholder="ex.: 3" value={d.qtd_atacado ?? ''} onChange={(e) => up('qtd_atacado', e.target.value)} /></Field>
        <Field label="…cada unidade sai por (R$)"><Input inputMode="decimal" value={d.preco_atacado ?? ''} onChange={(e) => up('preco_atacado', e.target.value.replace(',', '.'))} /></Field>
        <div className="col-span-2 rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={oferta.ativa} onChange={(e) => setOferta((s) => ({ ...s, ativa: e.target.checked }))} />
            Oferta progressiva (3 opções de compra)
          </label>
          {oferta.ativa && (
            <>
              <p className="mt-2 text-xs text-white/50">Cada opção é um pacote com preço total. Cada unidade precisa sair mais barata que na opção anterior. Com a oferta ativa, ela vale no lugar do preço por quantidade acima.</p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {oferta.linhas.map((l, i) => (
                  <div key={i} className="flex flex-col gap-1">
                    <Field label={`Opção ${i + 1}: unidades`}><Input inputMode="numeric" value={l.qtd} onChange={(e) => setOferta((s) => ({ ...s, linhas: s.linhas.map((x, j) => (j === i ? { ...x, qtd: e.target.value } : x)) }))} /></Field>
                    <Field label="Preço total (R$)"><Input inputMode="decimal" value={l.preco} onChange={(e) => setOferta((s) => ({ ...s, linhas: s.linhas.map((x, j) => (j === i ? { ...x, preco: e.target.value } : x)) }))} /></Field>
                    <span className="text-[11px] text-white/50">
                      {Number(l.qtd) > 0 && Number(l.preco.replace(',', '.')) > 0 ? `${brl(precoPorUnidade(Number(l.preco.replace(',', '.')), Number(l.qtd)))} por unidade` : 'por unidade: —'}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <Field label="Estoque disponível" hint="Alterações ficam no histórico"><Input inputMode="numeric" value={d.estoque ?? 0} onChange={(e) => up('estoque', e.target.value)} /></Field>
        <Field label="Estoque mínimo" hint="Push de estoque baixo ao chegar nesse número"><Input inputMode="numeric" value={d.estoque_minimo ?? 1} onChange={(e) => up('estoque_minimo', e.target.value)} /></Field>
        <Field label="Status"><Select value={d.ativo ? '1' : '0'} onChange={(e) => up('ativo', e.target.value === '1')}><option value="1">Ativo (no site)</option><option value="0">Inativo</option></Select></Field>
        <Field label="Descrição" className="col-span-2"><Textarea value={d.descricao ?? ''} onChange={(e) => up('descricao', e.target.value)} /></Field>
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={!!d.destaque} onChange={(e) => up('destaque', e.target.checked)} /> Destaque no catálogo</label>
        <details open className={cx('col-span-2 rounded-xl p-3 text-sm', hasDims(d as Product) ? 'bg-white/5' : 'bg-amber-400/10 ring-1 ring-amber-400/30')}>
          <summary className="cursor-pointer text-white/70">Peso e medidas da embalagem (obrigatório para cotar o Sedex)</summary>
          <div className="mt-3 grid grid-cols-4 gap-2">
            <Field label="Peso g"><Input inputMode="numeric" value={d.peso_g ?? ''} onChange={(e) => up('peso_g', e.target.value)} /></Field>
            <Field label="Alt. cm"><Input inputMode="decimal" value={d.altura_cm ?? ''} onChange={(e) => up('altura_cm', e.target.value)} /></Field>
            <Field label="Larg. cm"><Input inputMode="decimal" value={d.largura_cm ?? ''} onChange={(e) => up('largura_cm', e.target.value)} /></Field>
            <Field label="Comp. cm"><Input inputMode="decimal" value={d.comprimento_cm ?? ''} onChange={(e) => up('comprimento_cm', e.target.value)} /></Field>
          </div>
        </details>

        <div className="col-span-2">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-white/50">Fotos</span>
          {!d.id ? <p className="text-xs text-white/40">Salve o produto para adicionar fotos.</p> : (
            <div className="flex flex-wrap gap-2">
              {current?.images.map((im) => (
                <div key={im.id} className="relative size-20 overflow-hidden rounded-xl">
                  <Foto src={im.url} largura={256} sizes="80px" max={256} className="h-full w-full object-cover" alt="" />
                  <button className="absolute right-1 top-1 rounded-full bg-black/70 p-1" onClick={async () => { await api.deleteProductImage(d.id!, im.id); await onSaved() }}><Trash2 className="size-3" /></button>
                </div>
              ))}
              <label className="grid size-20 cursor-pointer place-items-center rounded-xl border border-dashed border-white/20 text-white/50 hover:bg-white/5">
                <ImagePlus className="size-6" />
                <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
              </label>
            </div>
          )}
        </div>
      </div>
      <div className="mt-5 flex gap-2">
        <Button className="flex-1" loading={busy} onClick={save}>Salvar</Button>
        {d.id && <Button variant="danger" onClick={async () => {
          if (!confirm('Excluir produto? Se já tiver vendas, ele será apenas desativado.')) return
          try { await api.deleteProduct(d.id!); await onSaved(); onClose() } catch (e) { toast.err(e) }
        }}><Trash2 className="size-4" /></Button>}
      </div>
    </Sheet>
  )
}
