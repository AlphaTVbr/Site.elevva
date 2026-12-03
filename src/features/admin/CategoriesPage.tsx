import { ArrowDown, ArrowUp, Check, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { slugDe } from '../../../convex/lib/regras'
import { Button, Card, Field, Input, Sheet, Spinner, cx, toast } from '../../components/ui'
import { ICONS, ICON_NAMES } from '../../components/ProductVisual'
import type { Category, Product } from '../../lib/types'

type Draft = Partial<Category> & { nome: string; icone: string; ativo: boolean }

/** Mensagem clara quando o nome já existe (o endereço da categoria é feito a partir do nome). */
const erroAmigavel = (e: unknown) => {
  const m = String((e as any)?.message ?? e)
  return /duplicate|unique|slug/i.test(m) ? new Error('Já existe uma categoria com esse nome. Escolha outro.') : e
}

export function CategoriesPage() {
  const [list, setList] = useState<Category[] | null>(null)
  const [produtos, setProdutos] = useState<Product[]>([])
  const reload = useCatalog((s) => s.load)
  const [edit, setEdit] = useState<Draft | null>(null)
  const [excluir, setExcluir] = useState<Category | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    const [cats, prods] = await Promise.all([api.listCategories(true), api.listProducts(true)])
    setList([...cats].sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome))); setProdutos(prods); reload()
  }
  useEffect(() => { refresh().catch(toast.err) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const qtd = (id: string) => produtos.filter((p) => p.category_id === id).length

  async function salvar(d: Draft) {
    const nome = d.nome.trim().replace(/\s+/g, ' ')
    if (nome.length < 2) return toast.err(new Error('Informe o nome da categoria.'))
    setBusy(true)
    try {
      await api.saveCategory({ ...d, nome, slug: slugDe(nome), ordem: d.ordem ?? (list?.length ?? 0) + 1 })
      await refresh(); setEdit(null); toast.ok(d.id ? 'Categoria atualizada' : 'Categoria criada')
    } catch (e) { toast.err(erroAmigavel(e)) } finally { setBusy(false) }
  }

  async function confirmarExclusao() {
    if (!excluir) return
    setBusy(true)
    try { await api.deleteCategory(excluir.id); await refresh(); toast.ok(`"${excluir.nome.trim()}" excluída`); setExcluir(null) }
    catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  async function mover(c: Category, dir: -1 | 1) {
    if (!list) return
    const i = list.findIndex((x) => x.id === c.id), j = i + dir
    if (j < 0 || j >= list.length) return
    const outro = list[j]
    try {
      await Promise.all([api.saveCategory({ id: c.id, ordem: j + 1 }), api.saveCategory({ id: outro.id, ordem: i + 1 })])
      await refresh()
    } catch (e) { toast.err(e) }
  }

  if (!list) return <Spinner />
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl">Categorias</h1>
        <Button size="sm" onClick={() => setEdit({ nome: '', icone: 'package', ativo: true })}><Plus className="size-4" /> Nova categoria</Button>
      </div>
      <p className="mb-4 text-xs text-white/45">Toque em uma categoria para mudar o nome, o ícone ou ocultá-la do site. As setas mudam a ordem no catálogo.</p>

      {list.length === 0 && <Card className="py-8 text-center text-sm text-white/50">Nenhuma categoria ainda. Toque em <b>Nova categoria</b>.</Card>}

      <div className="flex flex-col gap-2">
        {list.map((c, i) => {
          const Icon = ICONS[c.icone]
          const n = qtd(c.id)
          return (
            <Card key={c.id} className={cx('flex items-center gap-2 p-2.5', !c.ativo && 'opacity-60')}>
              <button onClick={() => setEdit({ ...c, nome: c.nome.trim() })} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-left active:bg-white/5" aria-label={`Editar ${c.nome.trim()}`}>
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-cyan-400/10 text-cyan-300 ring-1 ring-cyan-400/25">
                  {Icon ? <Icon className="size-5" /> : null}
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{c.nome.trim()}</span>
                  <span className="flex items-center gap-1.5 text-xs text-white/45">
                    {n} {n === 1 ? 'produto' : 'produtos'}
                    {!c.ativo && <span className="flex items-center gap-1 text-amber-300"><EyeOff className="size-3" /> oculta no site</span>}
                  </span>
                </span>
              </button>
              <div className="flex shrink-0 items-center">
                <IconBtn label="Subir" disabled={i === 0} onClick={() => mover(c, -1)}><ArrowUp className="size-4" /></IconBtn>
                <IconBtn label="Descer" disabled={i === list.length - 1} onClick={() => mover(c, 1)}><ArrowDown className="size-4" /></IconBtn>
                <IconBtn label={`Editar ${c.nome.trim()}`} onClick={() => setEdit({ ...c, nome: c.nome.trim() })}><Pencil className="size-4" /></IconBtn>
                <IconBtn label={`Excluir ${c.nome.trim()}`} danger onClick={() => setExcluir(c)}><Trash2 className="size-4" /></IconBtn>
              </div>
            </Card>
          )
        })}
      </div>

      {/* criar / editar */}
      <Sheet open={!!edit} onClose={() => !busy && setEdit(null)} title={edit?.id ? 'Editar categoria' : 'Nova categoria'}>
        {edit && (
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); salvar(edit) }}>
            <Field label="Nome">
              <Input autoFocus value={edit.nome} maxLength={40} placeholder="Ex.: Emagrecimento" onChange={(e) => setEdit({ ...edit, nome: e.target.value })} />
            </Field>
            <div>
              <div className="mb-2 text-xs uppercase tracking-wider text-white/50">Ícone</div>
              <div className="grid grid-cols-6 gap-2 sm:grid-cols-9">
                {ICON_NAMES.map((nome) => {
                  const I = ICONS[nome]
                  const ativo = edit.icone === nome
                  return (
                    <button type="button" key={nome} aria-label={nome} aria-pressed={ativo} onClick={() => setEdit({ ...edit, icone: nome })}
                      className={cx('relative grid aspect-square place-items-center rounded-xl ring-1 transition', ativo ? 'bg-cyan-400/20 text-cyan-100 ring-cyan-300' : 'bg-white/[.03] text-white/70 ring-white/10')}>
                      <I className="size-5" />
                      {ativo && <Check className="absolute right-1 top-1 size-3 text-cyan-200" strokeWidth={3} />}
                    </button>
                  )
                })}
              </div>
            </div>
            <label className="flex items-center justify-between gap-3 rounded-xl bg-white/[.03] p-3 ring-1 ring-white/10">
              <span className="text-sm">
                Mostrar no site
                <span className="block text-xs text-white/45">Desligada, a categoria some do catálogo, mas os produtos continuam cadastrados.</span>
              </span>
              <input type="checkbox" className="size-5 accent-[#e9b949]" checked={edit.ativo} onChange={(e) => setEdit({ ...edit, ativo: e.target.checked })} />
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" className="flex-1" onClick={() => setEdit(null)} disabled={busy}>Cancelar</Button>
              <Button type="submit" className="flex-1" loading={busy}>{edit.id ? 'Salvar' : 'Criar categoria'}</Button>
            </div>
            {edit.id && (
              <button type="button" onClick={() => { const c = list.find((x) => x.id === edit.id); setEdit(null); if (c) setExcluir(c) }}
                className="flex items-center justify-center gap-1.5 text-sm text-rose-300">
                <Trash2 className="size-4" /> Excluir esta categoria
              </button>
            )}
          </form>
        )}
      </Sheet>

      {/* confirmar exclusão */}
      <Sheet open={!!excluir} onClose={() => !busy && setExcluir(null)} title="Excluir categoria?">
        {excluir && (
          <div className="flex flex-col gap-4 text-sm">
            <p>A categoria <b>{excluir.nome.trim()}</b> será excluída.</p>
            {qtd(excluir.id) > 0
              ? <p className="rounded-xl bg-amber-400/10 p-3 text-amber-100 ring-1 ring-amber-400/30">
                  {qtd(excluir.id)} {qtd(excluir.id) === 1 ? 'produto está' : 'produtos estão'} nela. Eles <b>não serão apagados</b>: ficam sem categoria e continuam no catálogo.
                </p>
              : <p className="text-white/55">Nenhum produto está nela.</p>}
            <div className="flex gap-2">
              <Button variant="ghost" className="flex-1" onClick={() => setExcluir(null)} disabled={busy}>Cancelar</Button>
              <Button variant="danger" className="flex-1" loading={busy} onClick={confirmarExclusao}>Excluir</Button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  )
}

function IconBtn({ children, onClick, label, danger, disabled }: { children: React.ReactNode; onClick: () => void; label: string; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={cx('grid size-9 place-items-center rounded-lg transition hover:bg-white/10 disabled:opacity-25', danger ? 'text-rose-300' : 'text-white/60')}>
      {children}
    </button>
  )
}
