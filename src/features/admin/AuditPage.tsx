import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { ACTION_LABEL, brl, dateTime } from '../../lib/format'
import { Button, Card, Empty, Select, Spinner } from '../../components/ui'
import type { AuditEntry } from '../../lib/types'

function describe(a: AuditEntry) {
  const d = a.depois ?? {}, b = a.antes ?? {}
  switch (a.acao) {
    case 'alterar_preco': return `${b.nome ?? ''}: ${brl(b.preco_venda)} → ${brl(d.preco_venda)}`
    case 'alterar_estoque': return `${b.nome ?? ''}: ${b.estoque} → ${d.estoque}`
    case 'alterar_custo': return `${brl(b.custo)} → ${brl(d.custo)}`
    case 'confirmar_pagamento': return `Pedido #${a.entidade_id}: recebido ${brl(d.valor_recebido)} via ${d.forma}`
    case 'liberar_desconto': return `Pedido #${a.entidade_id}: ${d.desconto_pct}% (total ${brl(b.total)} → ${brl(d.total)})`
    case 'cancelar_pedido': return `Pedido #${a.entidade_id}`
    case 'estender_reserva': return `Pedido #${a.entidade_id}: +${d.horas} h`
    case 'remover_vendedor': return `${b.nome ?? ''} (${b.email ?? ''})`
    case 'adicionar_vendedor': return `${d.nome} (${d.email}) como ${d.role}`
    default: return a.entidade_id ?? ''
  }
}

const LOTE = 300

/** Nome da ação: o rótulo em português, ou o código "desembrulhado" se ainda não houver rótulo. */
function rotulo(acao: string) {
  if (ACTION_LABEL[acao]) return ACTION_LABEL[acao]
  const t = acao.replace(/_/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export function AuditPage() {
  const [list, setList] = useState<AuditEntry[] | null>(null)
  const [limite, setLimite] = useState(LOTE)
  const [carregando, setCarregando] = useState(false)
  const [f, setF] = useState('')
  const [u, setU] = useState('')
  useEffect(() => {
    let vivo = true
    setCarregando(true)
    api.listAudit(limite).then((r) => { if (vivo) setList(r) }).catch(() => { if (vivo) setList((l) => l ?? []) }).finally(() => { if (vivo) setCarregando(false) })
    return () => { vivo = false }
  }, [limite])
  if (!list) return <Spinner />
  const temMais = list.length >= limite
  const acoes = [...new Set([...Object.keys(ACTION_LABEL), ...list.map((a) => a.acao)])]
  const users = [...new Set(list.map((a) => a.ator_nome ?? 'sistema'))].sort()
  const shown = list.filter((a) => (!f || a.acao === f) && (!u || (a.ator_nome ?? 'sistema') === u))
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-1 font-display text-2xl">Histórico de ações</h1>
      <p className="mb-4 text-sm text-white/50">Ações sensíveis com quem fez e quando.</p>
      <div className="mb-4 grid grid-cols-2 gap-2">
        <Select value={u} onChange={(e) => setU(e.target.value)} aria-label="Filtrar por usuário">
          <option value="">Todos os usuários</option>
          {users.map((n) => <option key={n} value={n}>{n}</option>)}
        </Select>
        <Select value={f} onChange={(e) => setF(e.target.value)} aria-label="Filtrar por ação">
          <option value="">Todas as ações</option>
          {acoes.map((k) => <option key={k} value={k}>{rotulo(k)}</option>)}
        </Select>
      </div>
      {shown.length === 0 ? <Empty title="Nada registrado ainda" /> : (
        <div className="flex flex-col gap-2">
          {shown.map((a) => (
            <Card key={a.id} className="p-3 text-sm">
              <div className="flex justify-between gap-2"><b>{rotulo(a.acao)}</b><span className="text-xs text-white/40">{dateTime(a.created_at)}</span></div>
              <div className="text-white/70">{describe(a)}</div>
              <div className="text-xs text-cyan-300/80">por {a.ator_nome ?? 'sistema'}</div>
            </Card>
          ))}
        </div>
      )}
      <p className="mt-4 text-center text-xs text-white/40">
        {temMais ? `Mostrando os ${list.length} registros mais recentes.` : `Todos os ${list.length} registros estão na tela.`}
      </p>
      {temMais && (
        <div className="mt-2 flex justify-center">
          <Button variant="soft" loading={carregando} onClick={() => setLimite((l) => l + LOTE)}>Carregar mais {LOTE}</Button>
        </div>
      )}
    </div>
  )
}
