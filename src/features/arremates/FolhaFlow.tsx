import { AlertTriangle, Check, Eye, EyeOff, Image as ImageIcon, Loader2, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { brl } from '../../lib/format'
import { Button, Card, Input, Select, cx, toast } from '../../components/ui'
import type { ArremateFolha, ArremateItem, ArremateLinha } from '../../lib/types'
import { parseBRL, toInputBRL } from './money'

type Fase = 'lendo' | 'previa' | 'corrigir' | 'erro'
let seq = 0
const LIVRE = '__livre__'

/** Campo de valor em R$ que aceita "450,50" enquanto a pessoa digita. */
function ValorInput({ value, onChange, className }: { value: number | null | undefined; onChange: (n: number | null) => void; className?: string }) {
  const [txt, setTxt] = useState(value ? toInputBRL(value) : '')
  return (
    <div className={cx('relative', className)}>
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-white/45">R$</span>
      <Input className="h-10 w-full pl-9" inputMode="decimal" placeholder="0,00" aria-label="Valor total da linha" value={txt}
        onChange={(e) => { const t = e.target.value.replace(/[^\d,.]/g, ''); setTxt(t); const n = parseBRL(t); onChange(Number.isFinite(n) && n > 0 ? n : null) }}
        onBlur={() => { const n = parseBRL(txt); if (Number.isFinite(n) && n > 0) setTxt(toInputBRL(n)) }} />
    </div>
  )
}

const novaLinha =(): ArremateLinha => ({ ref: `M${Date.now().toString(36)}${(seq++).toString(36)}`, cliente: '', produto_lido: '', qtd: 1, item_id: null, confianca: 'alta' })

/**
 * Leitura → prévia → (corrigir) → confirmar. Nada é salvo como venda antes de "Confirmar".
 * `file` só existe logo após anexar a foto; ao reabrir uma folha, usa a leitura guardada.
 */
export function FolhaFlow({ folha, file, itens, vendidoPorItem, onClose, onSaved }: {
  folha: ArremateFolha; file?: File | null; itens: ArremateItem[]; vendidoPorItem: Record<string, number>
  onClose: () => void; onSaved: () => void
}) {
  const [fase, setFase] = useState<Fase>('lendo')
  const [linhas, setLinhas] = useState<ArremateLinha[]>([])
  const [obs, setObs] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [fotoUrl, setFotoUrl] = useState<string | null>(null)
  const [verFoto, setVerFoto] = useState(false)
  /** linhas que a pessoa começou a acertar na prévia: o editor continua aberto enquanto digita */
  const [editando, setEditando] = useState<Set<string>>(new Set())
  const itemDe = (id: string | null) => itens.find((i) => i.id === id) ?? null

  async function ler() {
    if (!file) return
    setFase('lendo'); setErro('')
    try {
      const r = await api.arremates.lerFolha(folha, file)
      setObs(r.observacao ?? '')
      if (!r.legivel || !r.linhas.length) { setErro(r.observacao || 'Não consegui ler as linhas desta foto.'); setFase('erro'); return }
      setLinhas(r.linhas); setFase('previa')
    } catch (e: any) { setErro(e?.message ?? String(e)); setFase('erro') }
  }

  useEffect(() => {
    if (folha.foto_path) api.arremates.urlFoto(folha.foto_path).then(setFotoUrl)
    if (folha.origem === 'manual') { setLinhas(folha.leitura?.linhas?.length ? folha.leitura.linhas : [novaLinha()]); setFase('corrigir'); return }
    if (file) { ler(); return }
    if (folha.leitura?.linhas?.length) { setLinhas(folha.leitura.linhas); setObs(folha.leitura.observacao ?? ''); setFase('previa'); return }
    setErro(folha.erro || 'A leitura desta folha não foi concluída.'); setFase('erro')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folha.id])

  const ativas = linhas.filter((l) => !l.ignorar)
  const valorDe = (l: ArremateLinha) => (l.livre ? l.valor ?? 0 : (itemDe(l.item_id)?.preco ?? 0) * (l.qtd || 0))
  const total = ativas.reduce((s, l) => s + valorDe(l), 0)
  const pendentes = ativas.filter((l) => !l.cliente.trim() || !(l.qtd >= 1) || (l.livre ? !((l.valor ?? 0) > 0) : !l.item_id))
  const excedidos = useMemo(() => itens.map((it) => {
    const nesta = ativas.filter((l) => !l.livre && l.item_id === it.id).reduce((s, l) => s + (l.qtd || 0), 0)
    const ja = vendidoPorItem[it.id] ?? 0
    return { it, nesta, ja, passa: nesta > 0 && nesta + ja > it.qtd_disponivel }
  }).filter((x) => x.passa), [itens, ativas, vendidoPorItem])

  const set = (ref: string, patch: Partial<ArremateLinha>) => setLinhas((ls) => ls.map((l) => (l.ref === ref ? { ...l, ...patch } : l)))
  const escolher = (ref: string, v: string) => set(ref, v === LIVRE ? { livre: true, item_id: null, confianca: 'alta' } : { livre: false, item_id: v || null, confianca: 'alta' })

  async function confirmar() {
    if (!ativas.length) return toast.err(new Error('Nenhuma linha para salvar. Corrija ou descarte a folha.'))
    if (pendentes.length) return toast.err(new Error('Há linhas sem cliente, quantidade ou valor. Escolha o item, digite o valor ou ignore a linha.'))
    setSalvando(true)
    try {
      const r = await api.arremates.confirmarFolha(folha.id, linhas)
      toast.ok(`${r.linhas} ${r.linhas === 1 ? 'venda salva' : 'vendas salvas'} · ${brl(r.total)}`)
      onSaved()
    } catch (e) { toast.err(e) } finally { setSalvando(false) }
  }

  const opcoesItem = (
    <>{itens.map((i) => <option key={i.id} value={i.id}>{i.nome} — {brl(i.preco)}</option>)}<option value={LIVRE}>Sem produto (digitar valor)</option></>
  )

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/95 backdrop-blur-sm">
      <div className="mx-auto max-w-2xl px-4 pb-32 pt-[calc(env(safe-area-inset-top)+16px)]">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-xl">
            {fase === 'lendo' ? 'Lendo a folha…' : fase === 'previa' ? 'Prévia das vendas' : fase === 'corrigir' ? (folha.origem === 'manual' ? 'Digitar linhas' : 'Corrigir linhas') : 'Leitura não concluída'}
          </h2>
          <button onClick={onClose} aria-label="Fechar" className="grid size-10 place-items-center rounded-full ring-1 ring-white/15"><X className="size-5" /></button>
        </div>

        {fotoUrl && (
          <button onClick={() => setVerFoto((v) => !v)} className="mb-3 flex items-center gap-2 text-xs text-cyan-200">
            <ImageIcon className="size-4" /> {verFoto ? 'Esconder a foto' : 'Ver a foto da folha para conferir'}
          </button>
        )}
        {verFoto && fotoUrl && <img src={fotoUrl} alt="Foto da folha" className="mb-4 max-h-[60vh] w-full rounded-2xl object-contain ring-1 ring-white/10" />}

        {fase === 'lendo' && (
          <Card className="flex flex-col items-center gap-3 py-12 text-center text-sm text-white/60">
            <Loader2 className="size-8 animate-spin text-cyan-300" />
            Lendo cliente, produto e quantidade de cada linha. Isso leva alguns segundos.
            <span className="text-xs text-white/40">Nada é salvo antes da sua confirmação.</span>
          </Card>
        )}

        {fase === 'erro' && (
          <Card className="flex flex-col gap-4 text-sm">
            <p className="flex items-start gap-2 text-amber-100"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-300" /> {erro}</p>
            <p className="text-white/55">Você pode digitar as linhas da folha. Elas passam pela mesma prévia e confirmação.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => { setLinhas(linhas.length ? linhas : [novaLinha()]); setFase('corrigir') }}><Pencil className="size-4" /> Digitar as linhas</Button>
              {file && <Button variant="ghost" onClick={ler}><RotateCcw className="size-4" /> Tentar ler de novo</Button>}
            </div>
          </Card>
        )}

        {fase === 'previa' && (
          <>
            {obs && <p className="mb-3 rounded-xl bg-white/[.04] p-3 text-xs text-white/60 ring-1 ring-white/10">Leitura: {obs}</p>}
            <div className="flex flex-col gap-2">
              {linhas.map((l, k) => {
                const it = l.livre ? null : itemDe(l.item_id)
                const ok = l.livre ? (l.valor ?? 0) > 0 : !!it
                return (
                  <Card key={l.ref} className={cx('p-3 text-sm', l.ignorar && 'opacity-45', !l.ignorar && !ok && 'ring-1 ring-amber-400/50')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className={cx('font-medium', l.ignorar && 'line-through')}>
                          <span className="mr-1 text-white/35">{k + 1}.</span>{l.cliente || <span className="text-rose-300">sem nome</span>}
                          {l.grupo && <span className="ml-1.5 rounded bg-violet-400/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-violet-200">{l.grupo}</span>}
                        </div>
                        {l.obs && <div className="text-[11px] text-cyan-200/80">obs.: {l.obs}</div>}
                        {l.livre ? <div className="text-white/70">{l.produto_lido?.trim() || 'Sem produto'} <span className="text-[11px] text-white/40">· valor digitado</span></div>
                          : it ? <div className="text-white/70">{it.nome}</div> : !l.ignorar && <div className="text-amber-200">Produto não reconhecido{l.produto_lido ? `: "${l.produto_lido}"` : ''}</div>}
                        {it && l.produto_lido && l.produto_lido.toLowerCase() !== it.nome.toLowerCase() && <div className="text-[11px] text-white/35">na folha: "{l.produto_lido}"</div>}
                        {l.confianca === 'baixa' && !l.ignorar && <div className="mt-0.5 text-[11px] text-amber-300">letra difícil: confira esta linha</div>}
                        {l.riscada && <div className="mt-0.5 text-[11px] text-rose-300">riscada na folha{l.ignorar ? ': não será salva' : ''}</div>}
                        {l.marcada === false && !l.riscada && !l.ignorar && <div className="mt-0.5 text-[11px] text-amber-300">sem ✓ na folha: confira se a venda vale</div>}                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-white/50">{l.livre ? `${l.qtd} un.` : `${l.qtd} × ${it ? brl(it.preco) : '—'}`}</div>
                        <div className="font-display text-base">{ok && !l.ignorar ? brl(valorDe(l)) : '—'}</div>
                      </div>
                    </div>
                    {!l.ignorar && (!ok || editando.has(l.ref)) && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Select className="h-10 min-w-0 flex-1" value={l.livre ? LIVRE : ''} onChange={(e) => { setEditando((s) => new Set(s).add(l.ref)); escolher(l.ref, e.target.value) }}>
                          <option value="">Escolher o item…</option>{opcoesItem}
                        </Select>
                        {l.livre && <ValorInput className="w-32" value={l.valor} onChange={(n) => set(l.ref, { valor: n })} />}
                        <Button size="sm" variant="ghost" onClick={() => set(l.ref, { ignorar: true })}><EyeOff className="size-4" /> Ignorar</Button>
                      </div>
                    )}
                    {l.ignorar && <button onClick={() => set(l.ref, { ignorar: false })} className="mt-1 flex items-center gap-1 text-xs text-cyan-200"><Eye className="size-3.5" /> Não ignorar</button>}
                  </Card>
                )
              })}
            </div>

            {excedidos.length > 0 && (
              <div className="mt-3 rounded-xl bg-amber-400/10 p-3 text-xs text-amber-100 ring-1 ring-amber-400/30">
                <b>Atenção:</b> {excedidos.map((x) => `${x.it.nome}: ${x.nesta + x.ja} vendidos de ${x.it.qtd_disponivel} disponíveis`).join(' · ')}. Você pode confirmar mesmo assim.
              </div>
            )}

            <Card className="mt-3 flex items-center justify-between">
              <span className="text-sm text-white/60">{ativas.length} {ativas.length === 1 ? 'linha' : 'linhas'}{linhas.length - ativas.length ? ` · ${linhas.length - ativas.length} ignorada(s)` : ''}</span>
              <span className="text-right"><span className="block text-[11px] text-white/45">Total</span><b className="font-display text-xl text-gold">{brl(total)}</b></span>
            </Card>
            {pendentes.length > 0 && <p className="mt-2 text-xs text-amber-200">{pendentes.length} linha(s) incompleta(s): escolha o item, ou “Sem produto” e digite o valor, ou toque em Ignorar.</p>}

            <div className="fixed inset-x-0 bottom-0 z-10 border-t border-white/10 bg-[#120818] px-4 pt-3 safe-bottom">
              <div className="mx-auto flex max-w-2xl gap-2">
                <Button variant="ghost" className="flex-1" onClick={() => setFase('corrigir')} disabled={salvando}><Pencil className="size-4" /> Não, corrigir</Button>
                <Button className="flex-1" loading={salvando} disabled={!!pendentes.length || !ativas.length} onClick={confirmar}><Check className="size-4" /> Confirmar</Button>
              </div>
            </div>
          </>
        )}

        {fase === 'corrigir' && (
          <>
            <p className="mb-3 text-xs text-white/50">Todos os campos podem ser editados. Com item escolhido, vale o preço da dinâmica. Sem produto, escolha “Sem produto” e digite o valor total da linha.</p>
            <div className="flex flex-col gap-2">
              {linhas.map((l, k) => (
                <Card key={l.ref} className={cx('flex flex-col gap-2 p-3', l.ignorar && 'opacity-50')}>
                  <div className="flex items-center gap-2">
                    <span className="w-6 shrink-0 text-center text-xs text-white/40">{k + 1}</span>
                    <Input className="h-10 min-w-0 flex-1" placeholder="Nome do cliente" value={l.cliente} onChange={(e) => set(l.ref, { cliente: e.target.value })} />
                    <Input className="h-10 w-16! shrink-0 px-2 text-center" inputMode="numeric" aria-label="Quantidade" value={String(l.qtd || '')}
                      onChange={(e) => set(l.ref, { qtd: Math.max(0, parseInt(e.target.value.replace(/\D/g, '') || '0', 10)) })} />
                  </div>
                  <div className="flex items-center gap-2 pl-8">
                    <Select className="h-10 min-w-0 flex-1" value={l.livre ? LIVRE : l.item_id ?? ''} onChange={(e) => escolher(l.ref, e.target.value)}>
                      <option value="">{l.produto_lido ? `Não reconhecido: "${l.produto_lido}"` : 'Escolher o item…'}</option>{opcoesItem}
                    </Select>
                    <button title={l.ignorar ? 'Não ignorar' : 'Ignorar linha'} aria-label={l.ignorar ? 'Não ignorar' : 'Ignorar linha'} onClick={() => set(l.ref, { ignorar: !l.ignorar })}
                      className={cx('grid size-10 shrink-0 place-items-center rounded-xl ring-1', l.ignorar ? 'bg-amber-400/15 text-amber-200 ring-amber-400/40' : 'text-white/60 ring-white/10')}>
                      {l.ignorar ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                    </button>
                    <button title="Remover linha" aria-label="Remover linha" onClick={() => setLinhas((ls) => ls.filter((x) => x.ref !== l.ref))}
                      className="grid size-10 shrink-0 place-items-center rounded-xl text-rose-300 ring-1 ring-white/10"><Trash2 className="size-4" /></button>
                  </div>
                  {l.livre && (
                    <div className="flex items-center gap-2 pl-8">
                      <ValorInput className="w-36 shrink-0" value={l.valor} onChange={(n) => set(l.ref, { valor: n })} />
                      <Input className="h-10 min-w-0 flex-1 text-sm" placeholder="Descrição (opcional)" aria-label="Descrição do produto" value={l.produto_lido ?? ''} onChange={(e) => set(l.ref, { produto_lido: e.target.value })} />
                    </div>
                  )}
                  <div className="flex items-center gap-2 pl-8">
                    <Input className="h-9 w-20! shrink-0 px-2 text-center text-sm" placeholder="Coluna" aria-label="Coluna da folha" value={l.grupo ?? ''} onChange={(e) => set(l.ref, { grupo: e.target.value })} />
                    <Input className="h-9 min-w-0 flex-1 text-sm" placeholder="Observação (opcional)" value={l.obs ?? ''} onChange={(e) => set(l.ref, { obs: e.target.value })} />
                  </div>
                </Card>
              ))}
            </div>
            <button onClick={() => setLinhas((ls) => [...ls, novaLinha()])} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl py-3 text-sm text-cyan-200 ring-1 ring-dashed ring-cyan-400/30">
              <Plus className="size-4" /> Adicionar linha
            </button>
            <div className="fixed inset-x-0 bottom-0 z-10 border-t border-white/10 bg-[#120818] px-4 pt-3 safe-bottom">
              <div className="mx-auto flex max-w-2xl gap-2">
                <Button variant="ghost" className="flex-1" onClick={onClose}>Cancelar</Button>
                <Button className="flex-1" disabled={!linhas.length} onClick={() => setFase('previa')}><Eye className="size-4" /> Ver prévia</Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
