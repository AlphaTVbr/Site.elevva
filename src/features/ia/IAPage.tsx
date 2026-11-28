import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, CircleAlert, ImagePlus, RotateCcw, SendHorizontal, Sparkles, X } from 'lucide-react'
import { api } from '../../lib/api'
import { Button, Card, cx, toast } from '../../components/ui'
import type { IaItemResultado, IaMensagem, IaProposta } from '../../lib/api/ia'

interface Msg {
  id: string
  papel: 'usuario' | 'ia'
  texto: string
  anexos?: string[]
  previews?: string[]
  erro?: boolean
  modelo?: string | null
  proposta?: IaProposta
  estado?: 'pendente' | 'confirmando' | 'feita' | 'cancelada'
  resultado?: IaItemResultado[]
}

const CHAVE = 'elevva-ia-conversa'
const SUGESTOES = [
  'Aumente 10% os preços da categoria …, terminando em ,90',
  'Quanto fica o frete para o CEP 20040-020?',
  'Quais pedidos estão aguardando pagamento?',
  'Quanto vendemos este mês?',
  'Cadastre este produto (anexe a foto): …, R$ …, categoria …',
  'Registre o pedido deste print (anexe o print)',
  'Cancele o pedido #… (cliente desistiu)',
  'Crie a meta de R$ 50 mil para dezembro',
  'Feche a loja no dia 25/12 (Natal)',
]
const novoId = () => Math.random().toString(36).slice(2)

function ler(): Msg[] {
  try {
    const ms = JSON.parse(sessionStorage.getItem(CHAVE) ?? '[]') as Msg[]
    // prévia que estava "confirmando" quando a página fechou: o resultado fica no Histórico
    return ms.map((m) => ({ ...m, previews: undefined, estado: m.estado === 'confirmando' ? 'cancelada' : m.estado }))
  } catch { return [] }
}

/** O que vai para o assistente: o texto de cada mensagem e, nas prévias, o que aconteceu com ela. */
function paraApi(ms: Msg[]): IaMensagem[] {
  return ms.filter((m) => !m.erro).map((m) => {
    let texto = m.texto
    if (m.proposta) {
      const st = m.estado === 'feita' ? 'confirmada e executada' : m.estado === 'cancelada' ? 'cancelada pelo usuário' : 'aguardando confirmação'
      texto += `\n[Prévia "${m.proposta.titulo}": ${st}]`
    }
    return { papel: m.papel, texto, ...(m.anexos?.length ? { anexos: m.anexos } : {}) }
  })
}

export function IAPage() {
  const [msgs, setMsgs] = useState<Msg[]>(ler)
  const [texto, setTexto] = useState('')
  const [anexos, setAnexos] = useState<{ id: string; url: string }[]>([])
  const [enviando, setEnviando] = useState(false)
  const [subindo, setSubindo] = useState(0)
  const fim = useRef<HTMLDivElement>(null)
  const arquivo = useRef<HTMLInputElement>(null)
  const campo = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    try { sessionStorage.setItem(CHAVE, JSON.stringify(msgs.map(({ previews, ...m }) => m))) } catch { /* sem armazenamento */ }
    fim.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [msgs, enviando])

  const atualizar = (id: string, mudar: Partial<Msg>) => setMsgs((ms) => ms.map((m) => (m.id === id ? { ...m, ...mudar } : m)))

  async function enviar(t = texto) {
    const conteudo = t.trim()
    if ((!conteudo && !anexos.length) || enviando || subindo) return
    const minha: Msg = { id: novoId(), papel: 'usuario', texto: conteudo, anexos: anexos.map((a) => a.id), previews: anexos.map((a) => a.url) }
    const lista = [...msgs, minha]
    setMsgs(lista); setTexto(''); setAnexos([]); setEnviando(true)
    try {
      const r = await api.ia.conversar(paraApi(lista))
      setMsgs((ms) => [...ms, { id: novoId(), papel: 'ia', texto: r.texto, modelo: r.modelo ?? null, ...(r.proposta ? { proposta: r.proposta, estado: 'pendente' as const } : {}) }])
    } catch (e) {
      setMsgs((ms) => [...ms, { id: novoId(), papel: 'ia', texto: (e as Error).message || 'Não consegui responder agora.', erro: true }])
    } finally {
      setEnviando(false)
      campo.current?.focus()
    }
  }

  async function anexar(files: FileList | null) {
    for (const f of Array.from(files ?? []).slice(0, 4)) {
      if (!f.type.startsWith('image/')) { toast.err(new Error('Envie só imagens (print ou foto).')); continue }
      setSubindo((n) => n + 1)
      try {
        const id = await api.ia.enviarImagem(f)
        setAnexos((as) => [...as, { id, url: URL.createObjectURL(f) }])
      } catch (e) { toast.err(e) } finally { setSubindo((n) => n - 1) }
    }
    if (arquivo.current) arquivo.current.value = ''
  }

  async function confirmar(m: Msg) {
    atualizar(m.id, { estado: 'confirmando' })
    try {
      const resultado = await api.ia.confirmar(m.proposta!.id)
      atualizar(m.id, { estado: 'feita', resultado })
      const falhas = resultado.filter((r) => !r.ok).length
      if (falhas) toast.err(new Error(`${falhas} item(ns) não foram alterados. Veja os detalhes.`))
      else toast.ok(resultado.find((r) => r.info)?.info ?? 'Alteração feita')
    } catch (e) {
      atualizar(m.id, { estado: 'cancelada' })
      toast.err(e)
    }
  }
  async function cancelar(m: Msg) {
    atualizar(m.id, { estado: 'cancelada' })
    try { await api.ia.cancelar(m.proposta!.id) } catch { /* já não vale mais */ }
  }

  function teclas(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar() }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-16rem)] max-w-3xl flex-col lg:min-h-[calc(100dvh-4rem)]">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl"><Sparkles className="size-5 text-cyan-300" /> PK Assistente</h1>
          <p className="text-sm text-white/50">Peça ao PK em poucas palavras. Nada muda no site sem você confirmar a prévia.</p>
        </div>
        {msgs.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setMsgs([])} disabled={enviando}><RotateCcw className="size-4" /> Nova conversa</Button>
        )}
      </div>

      <div className="flex-1 space-y-3 pb-3" aria-live="polite">
        {msgs.length === 0 && (
          <Card className="mt-2">
            <p className="mb-3 text-sm text-white/70">Exemplos do que dá para pedir:</p>
            <div className="flex flex-wrap gap-2">
              {SUGESTOES.map((s) => (
                <button key={s} onClick={() => { setTexto(s); campo.current?.focus() }}
                  className="rounded-full bg-white/5 px-3 py-1.5 text-left text-sm text-white/80 ring-1 ring-white/10 transition hover:bg-cyan-400/10 hover:text-cyan-200 hover:ring-cyan-400/30">
                  {s}
                </button>
              ))}
            </div>
          </Card>
        )}

        {msgs.map((m) => (
          <div key={m.id} className={cx('flex', m.papel === 'usuario' ? 'justify-end' : 'justify-start')}>
            <div className={cx('max-w-[88%] space-y-2', m.papel === 'usuario' && 'items-end')}>
              {!!m.previews?.length && (
                <div className="flex flex-wrap justify-end gap-2">
                  {m.previews.map((u) => <img key={u} src={u} alt="Imagem enviada" className="h-24 rounded-xl object-cover ring-1 ring-white/10" />)}
                </div>
              )}
              {!m.previews?.length && !!m.anexos?.length && <p className="text-right text-xs text-white/40">📎 {m.anexos.length} imagem(ns)</p>}
              {m.texto && (
                <div className={cx('whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed',
                  m.papel === 'usuario' ? 'rounded-br-md bg-cyan-400/15 text-white ring-1 ring-cyan-400/25'
                    : m.erro ? 'rounded-bl-md bg-rose-500/10 text-rose-100 ring-1 ring-rose-400/25' : 'glass rounded-bl-md text-white/90')}>
                  {m.erro && <CircleAlert className="mr-1.5 inline size-4 -translate-y-px" />}
                  {m.texto}
                </div>
              )}
              {m.proposta && <Previa m={m} onConfirmar={() => confirmar(m)} onCancelar={() => cancelar(m)} />}
              {m.modelo && <p className="px-1 text-xs text-white/30">respondido por {m.modelo.replace(/:free$/, '')}</p>}
            </div>
          </div>
        ))}

        {enviando && (
          <div className="flex justify-start">
            <div className="glass flex items-center gap-1.5 rounded-2xl rounded-bl-md px-4 py-3" aria-label="O PK Assistente está pensando">
              {[0, 1, 2].map((i) => <span key={i} className="size-2 animate-bounce rounded-full bg-cyan-300/70" style={{ animationDelay: `${i * 0.15}s` }} />)}
            </div>
          </div>
        )}
        <div ref={fim} />
      </div>

      {/* fica preso embaixo da tela, acima da barra de navegação do celular */}
      <div className="sticky bottom-[calc(4.6rem+env(safe-area-inset-bottom))] z-30 mt-2 rounded-2xl bg-[#160a1f]/95 p-2 shadow-[0_-12px_30px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10 backdrop-blur focus-within:ring-cyan-400/50 lg:bottom-4">
        {(anexos.length > 0 || subindo > 0) && (
          <div className="mb-2 flex flex-wrap gap-2 px-1 pt-1">
            {anexos.map((a) => (
              <div key={a.id} className="relative">
                <img src={a.url} alt="Anexo" className="size-16 rounded-lg object-cover ring-1 ring-white/10" />
                <button onClick={() => setAnexos((as) => as.filter((x) => x.id !== a.id))} aria-label="Remover imagem"
                  className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-black/80 ring-1 ring-white/20"><X className="size-3" /></button>
              </div>
            ))}
            {subindo > 0 && <div className="grid size-16 place-items-center rounded-lg bg-white/5 text-xs text-white/50 ring-1 ring-white/10">enviando…</div>}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={arquivo} type="file" accept="image/*" multiple hidden onChange={(e) => anexar(e.target.files)} />
          <button onClick={() => arquivo.current?.click()} disabled={enviando} aria-label="Anexar print ou foto" title="Anexar print ou foto"
            className="grid size-10 shrink-0 place-items-center rounded-xl text-white/60 transition hover:bg-white/10 hover:text-white disabled:opacity-40">
            <ImagePlus className="size-5" />
          </button>
          <textarea ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={teclas} rows={1}
            placeholder="Ex.: aumente 5% os preços de atacado da categoria Kits" aria-label="Mensagem para o PK Assistente"
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent py-2 text-[15px] outline-none placeholder:text-white/30 [field-sizing:content]" />
          <Button size="sm" className="size-10 shrink-0 !px-0" onClick={() => enviar()} disabled={(!texto.trim() && !anexos.length) || subindo > 0} loading={enviando} aria-label="Enviar">
            {!enviando && <SendHorizontal className="size-4" />}
          </Button>
        </div>
      </div>
    </div>
  )
}

function Previa({ m, onConfirmar, onCancelar }: { m: Msg; onConfirmar: () => void; onCancelar: () => void }) {
  const p = m.proposta!
  const res = new Map(m.resultado?.map((r, i) => [i, r]))
  const vencida = m.estado === 'pendente' && new Date(p.expira_em).getTime() < Date.now()
  // cadastro e pedido novo: não há "antes", a coluna sai
  const comAntes = p.itens.some((it) => it.antes && it.antes !== '—')
  return (
    <div className="overflow-hidden rounded-2xl bg-[#120818] ring-1 ring-cyan-400/30">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
        <p className="text-sm font-semibold text-cyan-200">{p.titulo}</p>
        {m.estado === 'feita' && <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-200 ring-1 ring-emerald-400/30">Feito</span>}
        {m.estado === 'cancelada' && <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-xs text-white/50 ring-1 ring-white/10">Cancelada</span>}
      </div>
      <div className="scroll-discreto max-h-80 overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-[#120818] text-left text-xs uppercase tracking-wider text-white/40">
            <tr><th className="px-4 py-2 font-medium">Item</th>{comAntes && <th className="px-2 py-2 font-medium">Antes</th>}<th className="px-4 py-2 font-medium">{comAntes ? 'Depois' : 'Valor'}</th></tr>
          </thead>
          <tbody>
            {p.itens.map((it, i) => {
              const r = res.get(i)
              return (
                <tr key={i} className={cx('border-t border-white/5 align-top', it.rotulo.startsWith('⚠') && 'bg-amber-500/10 [&_td]:!text-amber-200')}>
                  <td className="px-4 py-2 text-white/85">
                    {r && (r.ok ? <Check className="mr-1 inline size-3.5 text-emerald-300" /> : <X className="mr-1 inline size-3.5 text-rose-300" />)}
                    {it.rotulo}
                    {r?.erro && <span className="block text-xs text-rose-300">{r.erro}</span>}
                    {r?.info && <span className="block text-xs text-emerald-300">{r.info}</span>}
                  </td>
                  {comAntes && <td className="px-2 py-2 text-white/45 line-through decoration-white/20">{it.antes}</td>}
                  <td className="px-4 py-2 font-medium text-cyan-200">
                    {it.depois}
                    {!!it.imagens?.length && (
                      <span className="mt-1.5 flex flex-wrap gap-1.5">
                        {it.imagens.map((u) => <img key={u} src={u} alt="Foto do produto" className="size-14 rounded-lg object-cover ring-1 ring-white/10" />)}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {(m.estado === 'pendente' || m.estado === 'confirmando') && (
        <div className="flex items-center justify-end gap-2 border-t border-white/10 px-3 py-2.5">
          {vencida && <span className="mr-auto text-xs text-white/40">Prévia vencida, peça de novo.</span>}
          <Button variant="ghost" size="sm" onClick={onCancelar} disabled={m.estado === 'confirmando'}>Cancelar</Button>
          <Button size="sm" onClick={onConfirmar} loading={m.estado === 'confirmando'} disabled={vencida}>
            <Check className="size-4" /> Confirmar
          </Button>
        </div>
      )}
    </div>
  )
}
