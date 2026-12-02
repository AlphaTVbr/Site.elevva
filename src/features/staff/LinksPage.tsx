import { Copy, Link2, Share2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { dateTime, timeLeft } from '../../lib/format'
import { Button, Card, Field, Select, cx, toast } from '../../components/ui'
import { ProductPicker } from './ProductPicker'
import type { CartLine, OrderLink, PayMethod } from '../../lib/types'
import { CONFIG_PADRAO } from '../../../convex/lib/configuracoes'
import { copiar } from '../../lib/copiar'

export function LinksPage() {
  const { products, settings } = useCatalog()
  const [modo, setModo] = useState<'livre' | 'pre'>('livre')
  const [lines, setLines] = useState<CartLine[]>([])
  const [forma, setForma] = useState<'' | PayMethod>('')
  const [parcelas, setParcelas] = useState(1)
  const [links, setLinks] = useState<OrderLink[]>([])
  const [busy, setBusy] = useState(false)

  const refresh = () => api.listOrderLinks().then(setLinks).catch(() => {})
  useEffect(() => { refresh() }, [])

  const url = (t: string) => `${location.origin}/f/${t}`
  async function share(t: string) {
    const u = url(t)
    if (navigator.share) { try { await navigator.share({ title: 'Seu pedido', url: u }); return } catch { /* cancelado */ } }
    try { await copiar(u); toast.ok('Link copiado') } catch (e) { toast.err(e) }
  }

  async function create() {
    if (modo === 'pre' && !lines.length) return toast.err('Escolha os produtos')
    setBusy(true)
    try {
      const t = await api.createOrderLink(modo === 'pre' ? lines : null, modo === 'pre' && forma ? forma : null, modo === 'pre' && forma === 'credito' ? parcelas : null)
      await refresh(); setLines([]); share(t)
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-1 font-display text-2xl">Link de pedido</h1>
      <p className="mb-4 text-sm text-white/50">O link leva seu nome, vale 24 horas e pode ser usado uma vez. Depois é só conferir e confirmar em Pedidos.</p>
      <Card>
        <div className="mb-4 grid grid-cols-2 gap-2">
          {(['livre', 'pre'] as const).map((m) => (
            <button key={m} onClick={() => setModo(m)} className={cx('rounded-xl p-3 text-sm ring-1', modo === m ? 'bg-cyan-400/15 ring-cyan-300' : 'bg-white/5 ring-white/10 text-white/60')}>
              {m === 'livre' ? 'Cliente escolhe tudo' : 'Eu pré-preencho'}
            </button>
          ))}
        </div>
        {modo === 'pre' && (
          <div className="mb-4 flex flex-col gap-3">
            <ProductPicker lines={lines} onChange={setLines} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Pagamento"><Select value={forma} onChange={(e) => setForma(e.target.value as any)}><option value="">Cliente escolhe</option><option value="pix">Pix</option><option value="credito">Crédito</option></Select></Field>
              {forma === 'credito' && <Field label="Parcelas"><Select value={parcelas} onChange={(e) => setParcelas(Number(e.target.value))}>{Array.from({ length: settings?.max_parcelas ?? CONFIG_PADRAO.max_parcelas }, (_, i) => <option key={i} value={i + 1}>{i + 1}x</option>)}</Select></Field>}
            </div>
          </div>
        )}
        <Button className="w-full" loading={busy} onClick={create}><Link2 className="size-4" /> Gerar e compartilhar link</Button>
      </Card>

      <h2 className="mb-2 mt-6 font-display text-sm tracking-wider text-white/60">Links recentes</h2>
      <div className="flex flex-col gap-2">
        {links.map((l) => {
          const st = l.usado_em ? 'Usado' : l.expira_em < new Date().toISOString() ? 'Expirado' : `Ativo · ${timeLeft(l.expira_em)}`
          return (
            <Card key={l.token} className="flex items-center justify-between gap-2 p-3 text-sm">
              <div className="min-w-0">
                <div className={cx('text-xs', l.usado_em ? 'text-emerald-300' : st === 'Expirado' ? 'text-white/40' : 'text-cyan-300')}>{st}</div>
                <div className="truncate text-white/70">{l.itens_prefill ? l.itens_prefill.map((i) => `${i.qtd}x ${products.find((p) => p.id === i.product_id)?.nome ?? '?'}`).join(', ') : 'Cliente escolhe'}</div>
                <div className="text-[11px] text-white/40">{dateTime(l.created_at)}</div>
              </div>
              {!l.usado_em && st !== 'Expirado' && (
                <div className="flex gap-1">
                  <button className="rounded-lg p-2 hover:bg-white/10" onClick={() => copiar(url(l.token)).then(() => toast.ok('Copiado'), toast.err)}><Copy className="size-4" /></button>
                  <button className="rounded-lg p-2 hover:bg-white/10" onClick={() => share(l.token)}><Share2 className="size-4" /></button>
                </div>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
