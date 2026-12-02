import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { brl } from '../../lib/format'
import { ROTULO_PAGAMENTO } from '../../../convex/lib/pedido'
import { Spinner } from '../../components/ui'
import { ExportButtons, Kpi, Panel, Table, today } from './parts'
import type { CashRow } from '../../lib/types'

/** 2.5 Conferência de caixa: pagamentos confirmados no dia, por vendedor e forma. */
export function CashPage() {
  const [day, setDay] = useState(today())
  const [rows, setRows] = useState<CashRow[] | null>(null)
  const [erro, setErro] = useState(false)
  useEffect(() => {
    let alive = true   // clicar rápido nas setas: só a resposta do dia atual vale
    setRows(null); setErro(false)
    api.reportCash(day).then((r) => { if (alive) setRows(r) }).catch(() => { if (alive) setErro(true) })
    return () => { alive = false }
  }, [day])
  const move = (n: number) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); setDay(d.toLocaleDateString('sv-SE')) }

  const total = (rows ?? []).reduce((s, r) => s + r.valor_recebido, 0)
  const acoes = (rows ?? []).filter((r) => !r.forma).reduce((s, r) => s + r.valor_recebido, 0)
  const by = (f: 'pix' | 'credito') => (rows ?? []).filter((r) => r.forma === f).reduce((s, r) => s + r.valor_recebido, 0)
  const count = (rows ?? []).reduce((s, r) => s + r.pagamentos, 0)
  const frete = (rows ?? []).reduce((s, r) => s + (r.frete_repasse ?? 0), 0)

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="font-display text-2xl">Conferência de caixa</h1>
        <p className="text-sm text-white/50">Pagamentos confirmados no dia, por vendedor e forma de pagamento, e as ações no grupo.</p>
      </div>
      <div className="flex items-center gap-2">
        <button onClick={() => move(-1)} className="rounded-xl p-2 ring-1 ring-white/10 hover:bg-white/5" aria-label="Dia anterior"><ChevronLeft className="size-4" /></button>
        <input type="date" value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)}
          className="h-10 rounded-xl bg-white/5 px-3 text-sm outline-none ring-1 ring-white/10 [color-scheme:dark]" />
        <button onClick={() => move(1)} disabled={day >= today()} className="rounded-xl p-2 ring-1 ring-white/10 hover:bg-white/5 disabled:opacity-30" aria-label="Próximo dia"><ChevronRight className="size-4" /></button>
        {day !== today() && <button onClick={() => setDay(today())} className="text-xs text-cyan-300 underline">Hoje</button>}
      </div>
      {erro ? <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">Não consegui carregar o caixa deste dia. Confira a conexão e tente de novo.</p>
      : !rows ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Kpi label="Total recebido" value={brl(total)} hint={`${count} pagamento(s)`} />
            <Kpi label="Pix" value={brl(by('pix'))} tone="emerald" />
            <Kpi label="Crédito" value={brl(by('credito'))} tone="violet" />
            <Kpi label="Ações no grupo" value={brl(acoes)} tone="violet" />
            <Kpi label="Frete Sedex (repasse)" value={brl(frete)} hint="Fora do faturamento" tone="plain" />
          </div>
          <Panel title="Detalhe" right={<ExportButtons name={`caixa_${day}`} sheet={`Caixa ${day}`} rows={rows}
            columns={[
              { label: 'Vendedor', value: (r) => r.vendedor, width: 22 },
              { label: 'Forma', value: (r) => r.forma ? ROTULO_PAGAMENTO[r.forma] : 'Ações', width: 18 },
              { label: 'Pagamentos', value: (r) => r.pagamentos, width: 12 },
              { label: 'Recebido (produtos)', value: (r) => r.valor_recebido, money: true },
              { label: 'Frete (repasse)', value: (r) => r.frete_repasse ?? 0, money: true },
              { label: 'Confirmado por', value: (r) => r.confirmado_por, width: 24 },
            ]} />}>
            <Table rows={rows} empty="Nenhum pagamento confirmado neste dia" cols={[
              { label: 'Vendedor', cell: (r) => r.vendedor },
              { label: 'Forma', cell: (r) => r.forma ? ROTULO_PAGAMENTO[r.forma] : <span className="text-fuchsia-200">Ações</span> },
              { label: 'Pagamentos', num: true, cell: (r) => r.pagamentos },
              { label: 'Produtos', num: true, cell: (r) => <b>{brl(r.valor_recebido)}</b> },
              { label: 'Frete', num: true, cell: (r) => <span className="text-white/60">{brl(r.frete_repasse ?? 0)}</span> },
              { label: 'Ok de', cell: (r) => <span className="text-white/60">{r.confirmado_por}</span> },
            ]} footer={rows.length ? (
              <tfoot><tr className="text-sm font-semibold"><td className="pt-3" colSpan={2}>Total</td><td className="pt-3 text-right tabular-nums">{count}</td><td className="pt-3 text-right tabular-nums">{brl(total)}</td><td className="pt-3 text-right tabular-nums text-white/60">{brl(frete)}</td><td /></tr></tfoot>
            ) : undefined} />
          </Panel>
        </>
      )}
    </div>
  )
}
