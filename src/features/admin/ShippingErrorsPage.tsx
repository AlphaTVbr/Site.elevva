import { Link } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { dateTime, maskCep } from '../../lib/format'
import { Button, Card, Empty, Spinner, toast } from '../../components/ui'
import type { ShippingError } from '../../lib/types'

const ETAPA: Record<string, string> = {
  coordenadas: 'Localizar o CEP', cotacao: 'Cotação do Sedex', produto_sem_medidas: 'Produto sem medidas',
  configuracao: 'Configuração', pedido: 'Pedido com frete a definir', servidor: 'Servidor',
}

/** Registro de falhas de frete (ViaCEP, coordenadas, API do provedor, produto sem medidas). */
export function ShippingErrorsPage() {
  const [list, setList] = useState<ShippingError[] | null>(null)
  const refresh = () => api.listShippingErrors().then(setList).catch((e) => { toast.err(e); setList([]) })
  useEffect(() => { refresh() }, [])
  if (!list) return <Spinner />

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl">Erros de frete</h1>
          <p className="text-xs text-white/50">Nenhuma falha trava a venda: o pedido entra com "frete a definir" e a responsável resolve na conversa.</p>
        </div>
        {list.length > 0 && <Button size="sm" variant="ghost" onClick={async () => { if (confirm('Limpar todos os registros?')) { try { await api.clearShippingErrors(); refresh() } catch (e) { toast.err(e) } } }}><Trash2 className="size-4" /> Limpar</Button>}
      </div>
      {list.length === 0 ? <Empty title="Nenhum erro registrado" /> : (
        <div className="flex flex-col gap-2">
          {list.map((e) => (
            <Card key={e.id} className="p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-xs text-rose-200 ring-1 ring-rose-400/30">{ETAPA[e.etapa] ?? e.etapa}</span>
                <span className="text-xs text-white/40">{dateTime(e.created_at)}</span>
              </div>
              <p className="mt-1">{e.mensagem}</p>
              <p className="mt-1 text-xs text-white/50">
                {e.cep ? `CEP ${maskCep(e.cep)}` : ''}{e.provedor ? ` · ${e.provedor}` : ''}
                {e.order_id && <> · <Link className="text-cyan-300 underline" to={`/painel/pedidos?id=${e.order_id}`}>ver pedido</Link></>}
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
