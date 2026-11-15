import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { brl } from '../../lib/format'
import { Select, Spinner } from '../../components/ui'
import { useMe } from '../staff/StaffLayout'
import { DailyBars, ExportButtons, GoalBar, Kpi, Panel, PeriodPicker, Table, initialPeriod, type Period } from './parts'
import type { GoalProgress, ProductReportRow, Profile, ReportSummary, SellerReportRow } from '../../lib/types'

/** ADM: lucro, ranking e vendas por vendedor. Vendedor: "Meus números" (sem custo/lucro). */
export function ReportsPage() {
  const me = useMe()
  const adm = me.role === 'admin'
  const [period, setPeriod] = useState<Period>(initialPeriod('30d'))
  const [seller, setSeller] = useState<string>('')
  const [staff, setStaff] = useState<Profile[]>([])
  const [sum, setSum] = useState<ReportSummary | null>(null)
  const [prods, setProds] = useState<ProductReportRow[]>([])
  const [sellers, setSellers] = useState<SellerReportRow[]>([])
  const [goals, setGoals] = useState<GoalProgress[]>([])

  useEffect(() => { if (adm) api.listStaff().then(setStaff) }, [adm])
  useEffect(() => {
    const s = seller || null
    setSum(null)
    Promise.all([
      api.reportSummary(period.from, period.to, s), api.reportProducts(period.from, period.to, s),
      api.reportSellers(period.from, period.to), api.goalsProgress(true),
    ]).then(([a, b, c, d]) => { setSum(a); setProds(b); setSellers(c); setGoals(d) })
  }, [period, seller])

  const tag = `${period.from}_a_${period.to}`
  const margem = sum?.lucro != null && sum.faturamento ? (sum.lucro / sum.faturamento) * 100 : null
  const ticket = sum && sum.pedidos ? sum.faturamento / sum.pedidos : 0
  const myGoals = adm ? goals : goals.filter((g) => g.seller_id === me.id || g.seller_id === null)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl">{adm ? 'Relatórios' : 'Meus números'}</h1>
          <p className="text-sm text-white/50">Só pedidos pagos, pela data do pagamento. Frete não entra.</p>
        </div>
        {adm && (
          <div className="w-52">
            <Select className="h-10 text-sm" value={seller} onChange={(e) => setSeller(e.target.value)} aria-label="Filtrar por vendedor">
              <option value="">Todos os vendedores</option>
              {staff.filter((s) => !s.removido_em).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </Select>
          </div>
        )}
      </div>
      <PeriodPicker value={period} onChange={setPeriod} />

      {!sum ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Faturamento" value={brl(sum.faturamento)} hint={`${sum.pedidos} pedido(s) · ${sum.itens} item(ns)`} />
            {adm ? (
              <>
                <Kpi label="Custo" value={brl(sum.custo)} tone="plain" />
                <Kpi label="Lucro bruto" value={brl(sum.lucro)} tone="emerald" />
                <Kpi label="Margem" value={margem != null ? `${margem.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'} hint={`Ticket médio ${brl(ticket)}`} tone="violet" />
              </>
            ) : (
              <>
                <Kpi label="Pedidos pagos" value={String(sum.pedidos)} tone="violet" />
                <Kpi label="Itens vendidos" value={String(sum.itens)} tone="plain" />
                <Kpi label="Ticket médio" value={brl(ticket)} tone="emerald" />
              </>
            )}
          </div>

          {myGoals.length > 0 && (
            <Panel title="Metas em andamento">
              <div className="flex flex-col gap-4">{myGoals.map((g) => <GoalBar key={g.id} g={g} />)}</div>
            </Panel>
          )}

          <Panel title="Faturamento por dia" right={<ExportButtons name={`faturamento_${tag}`} sheet="Por dia" rows={sum.serie}
            columns={[
              { label: 'Dia', value: (r) => r.dia, width: 12 },
              { label: 'Faturamento', value: (r) => r.faturamento, money: true },
              ...(adm ? [{ label: 'Lucro', value: (r: any) => r.lucro, money: true }] : []),
            ]} />}>
            <DailyBars data={sum.serie} showProfit={adm} />
          </Panel>

          <Panel title={adm ? 'Lucro por produto · mais vendidos' : 'Meus produtos mais vendidos'} right={<ExportButtons name={`produtos_${tag}`} sheet="Produtos" rows={prods}
            columns={[
              { label: 'Produto', value: (r) => r.nome, width: 32 },
              { label: 'Quantidade', value: (r) => r.qtd, width: 12 },
              { label: 'Faturamento', value: (r) => r.faturamento, money: true },
              ...(adm ? [
                { label: 'Custo', value: (r: ProductReportRow) => r.custo, money: true },
                { label: 'Lucro', value: (r: ProductReportRow) => r.lucro, money: true },
              ] : []),
            ]} />}>
            <Table rows={prods} cols={[
              { label: '#', cell: (r) => <span className="text-white/40">{prods.indexOf(r) + 1}</span> },
              { label: 'Produto', cell: (r) => r.nome },
              { label: 'Qtd', num: true, cell: (r) => r.qtd },
              { label: 'Faturamento', num: true, cell: (r) => brl(r.faturamento) },
              ...(adm ? [
                { label: 'Custo', num: true, cell: (r: ProductReportRow) => <span className="text-white/60">{brl(r.custo)}</span> },
                { label: 'Lucro', num: true, cell: (r: ProductReportRow) => <b className="text-emerald-300">{brl(r.lucro)}</b> },
                { label: 'Margem', num: true, cell: (r: ProductReportRow) => r.faturamento ? `${Math.round(((r.lucro ?? 0) / r.faturamento) * 100)}%` : '—' },
              ] : []),
            ]} />
          </Panel>

          {adm && (
            <Panel title="Vendas por vendedor" right={<ExportButtons name={`vendedores_${tag}`} sheet="Vendedores" rows={sellers}
              columns={[
                { label: 'Vendedor', value: (r) => r.nome, width: 24 },
                { label: 'Pedidos', value: (r) => r.pedidos, width: 10 },
                { label: 'Itens', value: (r) => r.itens, width: 10 },
                { label: 'Faturamento', value: (r) => r.faturamento, money: true },
                { label: 'Vendas do site', value: (r) => r.faturamento_site ?? 0, money: true },
                { label: 'Vendas WhatsApp/link', value: (r) => r.faturamento_outros ?? 0, money: true },
                { label: 'Lucro', value: (r) => r.lucro, money: true },
              ]} />}>
              <p className="mb-2 text-[11px] text-white/40">Vendas do site contam para a responsável atribuída pelo centro. Para comparar vendedores com justiça, olhe a coluna "WhatsApp/link".</p>
              <Table rows={sellers} cols={[
                { label: 'Vendedor', cell: (r) => r.nome },
                { label: 'Pedidos', num: true, cell: (r) => r.pedidos },
                { label: 'Itens', num: true, cell: (r) => r.itens },
                { label: 'Site', num: true, cell: (r) => <span className="text-white/70">{brl(r.faturamento_site ?? 0)}</span> },
                { label: 'WhatsApp/link', num: true, cell: (r) => brl(r.faturamento_outros ?? 0) },
                { label: 'Faturamento', num: true, cell: (r) => brl(r.faturamento) },
                { label: 'Lucro', num: true, cell: (r) => <b className="text-emerald-300">{brl(r.lucro)}</b> },
              ]} />
            </Panel>
          )}
        </>
      )}
    </div>
  )
}
