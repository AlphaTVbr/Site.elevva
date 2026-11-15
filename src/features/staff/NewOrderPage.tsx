import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Loader2, MapPin } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { brl, digits, maskCep } from '../../lib/format'
import { fetchViaCep } from '../../lib/geo'
import { Button, Card, Input, Sheet } from '../../components/ui'
import { CheckoutForm, type CheckoutResult } from '../checkout/CheckoutForm'
import { useMe } from './StaffLayout'
import { ProductPicker } from './ProductPicker'
import { NovoPedidoAdm } from './NovoPedidoAdm'
import type { CartLine, Profile } from '../../lib/types'

/** ADM: fluxo novo (cotação → registrar → dados → pagamento recebido → etiqueta e mensagem). Vendedor: fluxo de sempre. */
export function NewOrderPage() {
  const me = useMe()
  const [staff, setStaff] = useState<Profile[]>([])
  useEffect(() => { if (me.role === 'admin') api.listStaff().then(setStaff) }, [me.role])
  return me.role === 'admin' ? <NovoPedidoAdm me={me} staff={staff} /> : <NovoPedidoVendedor me={me} />
}

/** Caixa: o vendedor lança um pedido que chegou pelo WhatsApp. Primeiro o CEP (para já saber a entrega), depois os produtos. */
function NovoPedidoVendedor({ me }: { me: Profile }) {
  const nav = useNavigate()
  const { load } = useCatalog()
  const [lines, setLines] = useState<CartLine[]>([])
  const staff: Profile[] = []
  const [done, setDone] = useState<CheckoutResult | null>(null)
  const [k, setK] = useState(0)
  const [cep, setCep] = useState('')
  const [local, setLocal] = useState<{ texto: string } | { erro: string } | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [semCep, setSemCep] = useState(false)

  // mostra a cidade do CEP logo ao digitar (confirmação rápida para quem lança)
  useEffect(() => {
    setLocal(null)
    if (cep.length !== 8) return
    let vivo = true
    setBuscando(true)
    fetchViaCep(cep).then((r) => {
      if (!vivo) return
      setBuscando(false)
      setLocal(r ? { texto: [r.bairro, `${r.localidade}/${r.uf}`].filter(Boolean).join(' · ') } : { erro: 'CEP não encontrado. Confira os números.' })
    })
    return () => { vivo = false; setBuscando(false) }
  }, [cep])

  const cepOk = cep.length === 8 && !!local && 'texto' in local
  // depois que os produtos aparecem, não somem se o CEP for corrigido (não perde o que já foi preenchido)
  const [liberado, setLiberado] = useState(false)
  useEffect(() => { if (cepOk) setLiberado(true) }, [cepOk])
  const mostrarProdutos = liberado || semCep

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-1 font-display text-2xl">Novo pedido</h1>
      <p className="mb-4 text-sm text-white/50">Lance aqui a venda feita pelo WhatsApp. O estoque é reservado na hora.</p>

      <Card className="mb-4">
        <h2 className="mb-2 flex items-center gap-2 font-display text-sm tracking-wider text-white/80"><MapPin className="size-4" /> CEP do cliente</h2>
        <Input inputMode="numeric" autoComplete="off" placeholder="00000-000" aria-label="CEP do cliente" autoFocus
          value={maskCep(cep)} onChange={(e) => setCep(digits(e.target.value).slice(0, 8))} />
        <div className="mt-2 min-h-5 text-xs">
          {buscando && <span className="flex items-center gap-1.5 text-white/50"><Loader2 className="size-3.5 animate-spin" /> Buscando o endereço…</span>}
          {!buscando && local && 'texto' in local && <span className="flex items-center gap-1.5 text-emerald-200"><CheckCircle2 className="size-3.5" /> {local.texto}</span>}
          {!buscando && local && 'erro' in local && <span className="text-rose-300">{local.erro}</span>}
          {!buscando && !local && !semCep && (
            <span className="text-white/45">Com o CEP, o frete aparece assim que escolher os produtos.{' '}
              <button type="button" onClick={() => setSemCep(true)} className="text-cyan-200 underline">Seguir sem CEP</button>
            </span>
          )}
        </div>
      </Card>

      {/* ordem do painel: CEP → entrega (opções por centro) → endereço → produtos → pagamento */}
      {mostrarProdutos && (
        <CheckoutForm key={k} lines={lines} mode="caixa" me={me} staff={me.role === 'admin' ? staff : undefined}
          cep={cep} onCepChange={setCep}
          produtos={(
            <Card>
              <h2 className="mb-2 font-display text-sm tracking-wider text-white/80">Produtos</h2>
              <ProductPicker lines={lines} onChange={setLines} />
            </Card>
          )}
          onCreated={(r) => { setDone(r); setLines([]); setCep(''); setSemCep(false); setLiberado(false); setK((x) => x + 1); load() }} />
      )}
      <Sheet open={!!done} onClose={() => setDone(null)} title={`Pedido #${done?.order.codigo ?? ''} lançado`}>
        {done && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-white/70">Total {brl(done.order.total)} · aguardando pagamento.</p>
            <a href={done.waUrl} target="_blank" rel="noreferrer"><Button className="w-full"><WhatsAppIcon className="size-4" /> Enviar resumo ao cliente</Button></a>
            <Button variant="ghost" onClick={() => nav(`/painel/pedidos?id=${done.order.id}`)}>Abrir pedido</Button>
          </div>
        )}
      </Sheet>
    </div>
  )
}
