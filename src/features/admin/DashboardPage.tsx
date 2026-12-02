import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertTriangle, Banknote, Gavel, PackageOpen, Receipt, ShoppingCart, TrendingUp, Users, Wallet } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { ROTULO_ENTREGA, STATUS_ABERTOS, STATUS_DESFEITOS, STATUS_PAGOS } from '../../../convex/lib/pedido'
import { BotaoSaldo, MASCARA, SaldoProvider, useSaldoOculto } from '../../lib/saldo'
import { Spinner, cx } from '../../components/ui'
import { PushCard } from './PushCard'
import type { OrderStatus, DashboardAcoes, DashboardService, DashboardStats, GoalProgress, Product, ProductReportRow, ReportSummary, SellerReportRow } from '../../lib/types'
import { PeriodPicker, fmtDay, initialPeriod, type Period } from '../reports/parts'
import { AreaChart, ChartCard, Donut, GoalRing, HBars, SERIES, Sparkline, short as shortReais } from './dashCharts'
import { brl as brlReal } from '../../lib/format'
import { estoqueBaixo } from '../../../convex/lib/regras'

const PERIODO_META: Record<string, string> = { dia: 'Hoje', semana: 'Semana', mes: 'Mês' }
const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`)

/** Todos os dias do período (dias sem venda entram com zero, para a linha não "pular"). */
function fillDays(from: string, to: string, serie: ReportSummary['serie']) {
  const map = new Map(serie.map((s) => [s.dia, s]))
  const out: { label: string; faturamento: number; lucro: number | null }[] = []
  const d = new Date(from + 'T12:00:00'), end = new Date(to + 'T12:00:00')
  for (let i = 0; d <= end && i < 400; i++) {
    const k = d.toLocaleDateString('sv-SE')
    const s = map.get(k)
    out.push({ label: fmtDay(k), faturamento: s?.faturamento ?? 0, lucro: s ? s.lucro : 0 })
    d.setDate(d.getDate() + 1)
  }
  return out
}

export function DashboardPage() {
  const [s, setS] = useState<DashboardStats | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [goals, setGoals] = useState<GoalProgress[]>([])
  const [period, setPeriod] = useState<Period>(() => initialPeriod('30d'))
  const [sum, setSum] = useState<ReportSummary | null>(null)
  const [top, setTop] = useState<ProductReportRow[]>([])
  const [sellers, setSellers] = useState<SellerReportRow[]>([])
  const [svc, setSvc] = useState<DashboardService | null>(null)
  const [acoes, setAcoes] = useState<DashboardAcoes | null>(null)
  const [oculto, alternarSaldo] = useSaldoOculto()
  // todos os valores em reais desta tela passam por aqui: com o saldo oculto viram "R$ ••••"
  const brl = (v: number | null | undefined) => (oculto ? MASCARA : brlReal(v))
  const short = (v: number) => (oculto ? MASCARA : shortReais(v))

  const refresh = useCallback(() => {
    api.dashboard().then(setS).catch(() => {})
    api.listProducts(true).then(setProducts).catch(() => {})
    api.goalsProgress(true).then(setGoals).catch(() => {})
  }, [])
  const loadPeriod = useCallback(() => {
    api.reportSummary(period.from, period.to).then(setSum).catch(() => setSum(null))
    api.reportProducts(period.from, period.to).then(setTop).catch(() => setTop([]))
    api.reportSellers(period.from, period.to).then(setSellers).catch(() => setSellers([]))
    api.dashboardService(period.from, period.to).then(setSvc).catch(() => setSvc(null))
    api.arremates.resumo(period.from, period.to).then(setAcoes).catch(() => setAcoes(null))
  }, [period])
  useEffect(() => { refresh(); return api.subscribeOrders(() => { refresh(); loadPeriod() }) }, [refresh, loadPeriod])
  useEffect(() => { loadPeriod() }, [loadPeriod])

  // faturamento por dia = pedidos pagos (site e painel) + vendas das ações no grupo; o lucro segue só dos pedidos
  const days = useMemo(() => {
    const porDia = new Map<string, { dia: string; faturamento: number; lucro: number | null; pedidos: number; itens: number }>()
    for (const x of sum?.serie ?? []) porDia.set(x.dia, { ...(x as any) })
    for (const a of acoes?.por_dia ?? []) {
      const atual = porDia.get(a.dia)
      if (atual) atual.faturamento += a.total
      else porDia.set(a.dia, { dia: a.dia, faturamento: a.total, lucro: 0, pedidos: 0, itens: 0 })
    }
    return fillDays(period.from, period.to, [...porDia.values()] as any)
  }, [period, sum, acoes])

  if (!s) return <Spinner />
  const st = s.por_status
  const n = (k: readonly OrderStatus[]) => k.reduce((a, x) => a + (st[x] ?? 0), 0)
  const slices = [
    { label: 'Em aberto', value: n(STATUS_ABERTOS), color: SERIES.gold },
    { label: 'Pago / em entrega', value: n(STATUS_PAGOS.filter((x) => x !== 'entregue')), color: SERIES.violet },
    { label: 'Entregue', value: n(['entregue']), color: SERIES.teal },
    { label: 'Cancelado / expirado', value: n(STATUS_DESFEITOS), color: SERIES.coral },
  ]
  // período: pedidos pagos + ações no grupo
  const fatPedidos = sum?.faturamento ?? 0
  const fatAcoes = acoes?.total ?? 0
  const faturamentoTotal = fatPedidos + fatAcoes
  const vendas = (sum?.pedidos ?? 0) + (acoes?.clientes ?? 0)   // cada pedido pago e cada cliente das ações conta como uma venda
  const ticket = vendas ? faturamentoTotal / vendas : 0
  const itensTotal = (sum?.itens ?? 0) + (acoes?.itens ?? 0)
  const origem = (a: string, b: string) => (
    <div className="space-y-0.5 text-[11px] text-white/55">
      <div className="flex justify-between gap-2"><span>Pedidos pagos</span><span>{a}</span></div>
      <Link to="/painel/arremates" className="flex justify-between gap-2 text-cyan-200"><span>Ações no grupo</span><span>{b}</span></Link>
    </div>
  )
  const activeProducts = products.filter((p) => p.ativo).sort((a, b) => a.estoque - b.estoque)
  const maxStock = Math.max(1, ...activeProducts.map((p) => p.estoque))

  return (
    <SaldoProvider value={oculto}>
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl">Dashboard</h1>
          <p className="text-xs text-white/55">Atualiza sozinho a cada pedido novo.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <BotaoSaldo oculto={oculto} onClick={alternarSaldo} />
          <PeriodPicker value={period} onChange={setPeriod} />
        </div>
      </div>
      <PushCard compact />

      {/* ALERTAS DE ATENDIMENTO E FRETE */}
      {(() => {
        const alerts = [
          { n: svc?.sem_responsavel ?? 0, label: 'pedido(s) do site aguardando atendimento', to: '/painel/pedidos', cls: 'bg-orange-400/15 text-orange-100 ring-orange-400/40' },
          { n: s.frete_pendentes ?? 0, label: 'pedido(s) com frete a definir', to: '/painel/pedidos', cls: 'bg-amber-400/15 text-amber-100 ring-amber-400/40' },
          { n: svc?.sem_rastreio ?? 0, label: 'Sedex enviado(s) sem rastreio', to: '/painel/pedidos', cls: 'bg-sky-400/15 text-sky-100 ring-sky-400/40' },
          { n: s.produtos_sem_medidas ?? 0, label: 'produto(s) sem peso/medidas', to: '/painel/produtos', cls: 'bg-amber-400/15 text-amber-100 ring-amber-400/40' },
          { n: s.erros_frete_24h ?? 0, label: 'erro(s) de frete nas últimas 24 h', to: '/painel/erros-frete', cls: 'bg-white/5 text-white/80 ring-white/15' },
        ].filter((a) => a.n > 0) as { n: number | string; label: string; to: string; cls: string }[]
        if ((svc?.diferenca_frete ?? 0) > 0) alerts.push({ n: brl(svc!.diferenca_frete), label: 'de frete pago pela loja no período (centro mais caro)', to: '/painel/pedidos', cls: 'bg-amber-400/10 text-amber-100 ring-amber-400/30' })
        return alerts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {alerts.map((a) => (
              <Link key={a.label} to={a.to} className={cx('flex items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 transition hover:brightness-125', a.cls)}>
                <AlertTriangle className="size-4" /><b>{a.n}</b> {a.label}
              </Link>
            ))}
          </div>
        )
      })()}

      {/* HOJE */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {/* site + arremates (dinâmicas do WhatsApp), com a origem separada para conferência */}
        <Kpi icon={<TrendingUp />} label="Vendas do dia" value={brl(s.vendido_hoje + (s.arremate_hoje ?? 0))} tone="gold"
          spark={(s.arremate_hoje ?? 0) > 0 ? (
            <div className="space-y-0.5 text-[11px] text-white/55">
              <div className="flex justify-between gap-2"><span>Site e WhatsApp</span><span>{brl(s.vendido_hoje)}</span></div>
              <Link to="/painel/arremates" className="flex justify-between gap-2 text-cyan-200"><span>Ações no grupo ({s.arremate_linhas_hoje})</span><span>{brl(s.arremate_hoje ?? 0)}</span></Link>
            </div>
          ) : undefined} />
        <Kpi icon={<ShoppingCart />} label="Pedidos hoje" value={String(s.pedidos_hoje)} tone="violet" />
        <Kpi icon={<Banknote />} label={`Recebido hoje (produtos)${s.frete_hoje ? ` · + ${brl(s.frete_hoje)} de frete` : ''}`} value={brl(s.recebido_hoje)} tone="teal" className="col-span-2 md:col-span-1" />
      </div>

      {/* PERÍODO */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={<Wallet />} label="Faturamento no período" value={brl(faturamentoTotal)} tone="gold"
          spark={fatAcoes > 0 ? origem(brl(fatPedidos), brl(fatAcoes)) : <Sparkline values={days.map((d) => d.faturamento)} />} />
        <Kpi icon={<TrendingUp />} label="Lucro no período" value={sum?.lucro != null ? brl(sum.lucro) : '—'} tone="violet"
          spark={fatAcoes > 0
            ? <p className="text-[11px] text-white/45">Só dos pedidos pagos (as ações não têm custo lançado).</p>
            : <Sparkline values={days.map((d) => d.lucro ?? 0)} color={SERIES.violet} />} />
        <Kpi icon={<Receipt />} label="Ticket médio" value={brl(ticket)} tone="teal" />
        <Kpi icon={<PackageOpen />} label="Itens vendidos" value={String(itensTotal)} tone="coral"
          spark={(acoes?.itens ?? 0) > 0 ? origem(String(sum?.itens ?? 0), String(acoes!.itens)) : undefined} />
      </div>

      <ChartCard title={fatAcoes > 0 ? 'Faturamento por dia (pedidos + ações)' : 'Faturamento por dia'} right={<Link to="/painel/relatorios" className="text-xs text-cyan-300">Relatórios</Link>}>
        <AreaChart data={days} showProfit={sum?.lucro != null} />
      </ChartCard>

      {/* AÇÕES NO GRUPO (dinâmicas do WhatsApp) + total geral, com a origem separada */}
      {acoes && (() => {
        const site = sum?.faturamento ?? 0
        const geral = site + acoes.total
        const nomeCurto = (n: string) => n.replace(/\s+—\s+1 ampola de 15 mg$/i, '')
        const coresGrupo = [SERIES.violet, SERIES.gold, SERIES.teal, SERIES.coral, '#c99bff', '#7dd3c0']
        const diasAcoes = fillDays(period.from, period.to, acoes.por_dia.map((d) => ({ dia: d.dia, faturamento: d.total, lucro: null, pedidos: 0, itens: 0 })) as any)
        const ticketCliente = acoes.clientes ? acoes.total / acoes.clientes : 0
        return (
          <>
            <div className="mt-2 flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-display text-lg"><Gavel className="size-5 text-cyan-300" /> Ações no grupo</h2>
              <Link to="/painel/arremates" className="text-xs text-cyan-300">Ver dinâmicas</Link>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <ChartCard title="Total geral no período">
                <div className="mb-4">
                  <div className="font-display text-3xl font-bold text-gold">{brl(geral)}</div>
                  <div className="text-xs text-white/45">site e WhatsApp (pagos) + ações no grupo</div>
                </div>
                <Donut centerLabel="total" format={brl} centerFormat={short} slices={[
                  { label: 'Site e WhatsApp', value: site, color: SERIES.gold },
                  { label: 'Ações no grupo', value: acoes.total, color: SERIES.violet },
                ]} />
              </ChartCard>
              <ChartCard title="Ações por lista">
                {acoes.por_grupo.length === 0 ? <p className="py-6 text-center text-sm text-white/40">Nenhuma ação confirmada no período.</p> : (
                  <Donut centerLabel="em ações" format={brl} centerFormat={short}
                    slices={acoes.por_grupo.map((g, i) => ({ label: `${g.grupo} · ${g.clientes} ${g.clientes === 1 ? 'nome' : 'nomes'} · ${g.itens} itens`, value: g.total, color: coresGrupo[i % coresGrupo.length] }))} />
                )}
              </ChartCard>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon={<Gavel />} label="Total em ações" value={brl(acoes.total)} tone="violet"
                spark={<Sparkline values={diasAcoes.map((d) => d.faturamento)} color={SERIES.violet} />} />
              <Kpi icon={<PackageOpen />} label="Itens nas ações" value={String(acoes.itens)} tone="gold" />
              <Kpi icon={<Users />} label="Clientes nas ações" value={String(acoes.clientes)} tone="teal" />
              <Kpi icon={<Receipt />} label="Média por cliente" value={brl(ticketCliente)} tone="coral" />
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <ChartCard title="Ações: produtos">
                <HBars color={SERIES.violet} empty="Nenhuma ação confirmada no período."
                  rows={acoes.por_produto.map((p) => ({ label: nomeCurto(p.produto), value: p.total, sub: `${p.un} un.` }))} />
              </ChartCard>
              <ChartCard title="Ações: clientes que mais compraram">
                <HBars color={SERIES.teal} empty="Nenhuma ação confirmada no período."
                  rows={acoes.top_clientes.map((c) => ({ label: c.cliente, value: c.total, sub: `${c.itens} ${c.itens === 1 ? 'item' : 'itens'}` }))} />
              </ChartCard>
            </div>

            {acoes.por_dia.length > 0 && (
              <ChartCard title="Ações por dia">
                <AreaChart data={diasAcoes.map((d) => ({ ...d, lucro: null }))} showProfit={false} />
              </ChartCard>
            )}
          </>
        )
      })()}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title={s.por_status_dias ? `Pedidos por situação (últimos ${s.por_status_dias} dias)` : 'Pedidos por situação'} right={<Link to="/painel/pedidos" className="text-xs text-cyan-300">Ver pedidos</Link>}>
          <Donut slices={slices} centerLabel="pedidos" />
        </ChartCard>
        <ChartCard title="Produtos mais vendidos">
          <HBars color={SERIES.gold} empty="Nenhuma venda no período."
            rows={top.slice(0, 6).map((r) => ({ label: r.nome, value: r.faturamento, sub: `${r.qtd} un.` }))} />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Vendas por vendedor">
          <HBars color={SERIES.violet} empty="Nenhuma venda no período."
            rows={sellers.slice(0, 6).map((r) => ({ label: r.nome, value: r.faturamento,
              sub: `site ${brl(r.faturamento_site ?? 0)} · WhatsApp/link ${brl(r.faturamento_outros ?? 0)} · ${r.pedidos} ${r.pedidos === 1 ? 'pedido' : 'pedidos'}` }))} />
        </ChartCard>
        <ChartCard title="Metas" right={<Link to="/painel/metas" className="text-xs text-cyan-300">Gerenciar</Link>}>
          {goals.length === 0 ? (
            <p className="py-6 text-center text-sm text-white/40">Nenhuma meta ativa. <Link to="/painel/metas" className="text-cyan-300 underline">Criar meta</Link></p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {goals.map((g) => (
                <GoalRing key={g.id} pct={g.pct}
                  title={`${g.vendedor || 'Loja'} · ${PERIODO_META[g.periodo] ?? g.periodo}`}
                  sub={g.metrica === 'faturamento' ? `${brl(g.realizado)} de ${brl(g.valor_meta)}` : `${g.realizado} de ${g.valor_meta} itens`} />
              ))}
            </div>
          )}
        </ChartCard>
      </div>

      {/* ATENDIMENTO (Fase 2) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Tempo até o 1º contato (site, horário comercial)">
          <HBars color={SERIES.teal} empty="Nenhum pedido do site no período." format={(m) => fmtMin(m)}
            rows={(svc?.primeiro_contato ?? []).map((r) => ({
              label: r.responsavel, value: r.media_min ?? 0,
              sub: `${r.pedidos} ${r.pedidos === 1 ? 'pedido' : 'pedidos'}${r.sem_contato ? ` · ${r.sem_contato} sem contato` : ''}${r.media_min == null ? ' · sem contatos registrados' : ''}`,
            }))} />
          <p className="mt-3 text-[11px] text-white/40">Conta do pedido até o clique em "Chamar no WhatsApp", só dentro do horário de atendimento.</p>
        </ChartCard>
        <ChartCard title="Pedidos por modalidade">
          <Donut centerLabel="pedidos" slices={(['motoboy', 'sedex', 'a_combinar'] as const).map((m, i) => ({
            label: m === 'sedex' ? 'Sedex / Jadlog' : ROTULO_ENTREGA[m], value: svc?.por_modalidade.find((x) => x.modalidade === m)?.pedidos ?? 0,
            color: [SERIES.teal, SERIES.violet, SERIES.gold][i],
          }))} />
        </ChartCard>
      </div>
      <ChartCard title="Pedidos por centro de envio" right={<Link to="/painel/centros" className="text-xs text-cyan-300">Centros</Link>}>
        <HBars color={SERIES.gold} empty="Nenhum pedido no período." format={(v) => `${v} ${v === 1 ? 'pedido' : 'pedidos'}`}
          rows={(svc?.por_centro ?? []).map((c) => ({ label: c.centro, value: c.pedidos }))} />
      </ChartCard>

      <ChartCard title="Estoque atual" right={<Link to="/painel/produtos" className="text-xs text-cyan-300">Editar</Link>}>
        {activeProducts.length === 0 ? (
          <p className="py-6 text-center text-sm text-white/40">Nenhum produto cadastrado. <Link to="/painel/produtos" className="text-cyan-300 underline">Cadastrar produto</Link></p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {activeProducts.map((p) => (
              <div key={p.id} className="flex items-center gap-3 text-sm">
                <span className="w-36 shrink-0 truncate sm:w-56">{p.nome}</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/5">
                  <motion.div initial={{ width: 0 }} animate={{ width: `${(p.estoque / maxStock) * 100}%` }} transition={{ duration: 0.8 }}
                    className={cx('h-full rounded-full', p.estoque === 0 ? 'bg-rose-500' : estoqueBaixo(p) ? 'bg-amber-400' : 'bg-cyan-400')} />
                </div>
                <span className={cx('w-8 text-right font-display', p.estoque === 0 && 'text-rose-300')}>{p.estoque}</span>
                {p.estoque === 0 && <AlertTriangle className="size-4 text-rose-300" aria-label="Sem estoque" />}
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-[11px] text-white/40">Estoque disponível (já descontadas as reservas de pedidos não pagos).</p>
      </ChartCard>
    </div>
    </SaldoProvider>
  )
}

function Kpi({ icon, label, value, tone, className, spark }: {
  icon: ReactNode; label: string; value: string; tone: 'gold' | 'violet' | 'teal' | 'coral'; className?: string; spark?: ReactNode
}) {
  const c = { gold: '#e9b949', violet: SERIES.violet, teal: SERIES.teal, coral: SERIES.coral }[tone]
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
      className={cx('glass border-glow relative overflow-hidden rounded-2xl p-4', className)}>
      <div className="pointer-events-none absolute -right-8 -top-8 size-24 rounded-full blur-2xl" style={{ background: c + '40' }} />
      <div className="relative mb-2 [&>svg]:size-5" style={{ color: c }}>{icon}</div>
      <div className="relative text-xs text-white/50">{label}</div>
      <div className="relative font-display text-xl font-bold">{value}</div>
      {spark && <div className="relative mt-2">{spark}</div>}
    </motion.div>
  )
}
