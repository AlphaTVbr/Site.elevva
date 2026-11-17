import { useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertTriangle, Clock, Hand, MessageCircleOff, Package, Search, SlidersHorizontal, UserX, X } from 'lucide-react'
import { MotoIcon } from '../../components/BrandIcons'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { brl, dateTime, digits, ENTREGA_LABEL, STATUS_LABEL, timeLeft } from '../../lib/format'
import { Card, Empty, Select, Spinner, StatusBadge, cx, toast } from '../../components/ui'
import { useMe } from './StaffLayout'
import { OrderDetail } from './OrderDetail'
import { proximoPasso } from './proximoPasso'
import type { Channel, Delivery, Order, OrderStatus, Profile, ShippingCenter } from '../../lib/types'

const ACTIVE: OrderStatus[] = ['recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento', 'pago', 'aguardando_entrega', 'em_entrega', 'enviado']
const RESERVA: OrderStatus[] = ['recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento']
const CANAL: Record<Channel, string> = { site: 'Site', link: 'Link', vendedor: 'Painel' }
const minutesSince = (iso: string) => (Date.now() - Date.parse(iso)) / 60000

/** Pedido do site ainda sem o primeiro contato (o WhatsApp não foi aberto pelo painel) */
const semContato = (o: Order) => o.canal === 'site' && !o.primeiro_contato_em && RESERVA.includes(o.status)
const reservaPerto = (o: Order) => !!o.reservado_ate && RESERVA.includes(o.status) && Date.parse(o.reservado_ate) - Date.now() < 60 * 60_000
/** Pedido do site esperando alguém assumir */
const semResponsavel = (o: Order) => o.status === 'aguardando_atendimento'

export function OrdersPage() {
  const me = useMe()
  const isAdmin = me.role === 'admin'
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [staff, setStaff] = useState<Profile[]>([])
  const [centers, setCenters] = useState<ShippingCenter[]>([])
  const [aba, setAba] = useState<'aguardando' | 'meus' | 'todos'>('aguardando')
  const [assumindo, setAssumindo] = useState<string | null>(null)

  async function assumir(id: string) {
    setAssumindo(id)
    try {
      await api.assumeOrder(id)
      toast.ok('Pedido assumido: agora ele é seu')
      await refresh()
      setParams({ id })
    } catch (e) {
      toast.err(e)
      refresh()
    } finally {
      setAssumindo(null)
    }
  }

  const [status, setStatus] = useState<'ativos' | 'todos' | OrderStatus>('ativos')
  const [resp, setResp] = useState('')
  const [centro, setCentro] = useState('')
  const [canal, setCanal] = useState<'' | Channel>('')
  const [modal, setModal] = useState<'' | Delivery>('')
  const [q, setQ] = useState('')
  const [filtrosAbertos, setFiltrosAbertos] = useState(false)
  const filtrosAtivos =
    (status !== 'ativos' ? 1 : 0) +
    (resp ? 1 : 0) +
    (centro ? 1 : 0) +
    (canal ? 1 : 0) +
    (modal ? 1 : 0)

  const limparFiltros = () => {
    setStatus('ativos')
    setResp('')
    setCentro('')
    setCanal('')
    setModal('')
  }

  const [params, setParams] = useSearchParams()
  const openId = params.get('id')

  const refresh = useCallback(
    () => api.listOrders().then(setOrders).catch(() => setOrders([])),
    [],
  )

  useEffect(() => {
    refresh()
    api.listStaff().then(setStaff).catch(() => {})
    api.listCenters().then(setCenters).catch(() => {})
    const off = api.subscribeOrders(refresh)
    const t = setInterval(refresh, 60_000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [refresh])

  const mine = useCallback(
    (o: Order) => o.responsavel_id === me.id || o.seller_id === me.id,
    [me.id],
  )

  const list = useMemo(() => {
    let l = orders ?? []

    if (aba === 'aguardando') {
      return l
        .filter(semResponsavel)
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    }

    if (aba === 'meus') l = l.filter(mine)

    if (status === 'ativos') l = l.filter((o) => ACTIVE.includes(o.status))
    else if (status !== 'todos') l = l.filter((o) => o.status === status)

    if (resp === '__none') l = l.filter((o) => !o.responsavel_id)
    else if (resp) l = l.filter((o) => o.responsavel_id === resp)

    if (centro) l = l.filter((o) => o.envio_centro_id === centro)
    if (canal) l = l.filter((o) => o.canal === canal)
    if (modal) l = l.filter((o) => o.entrega === modal)

    if (q.trim()) {
      const s = q.toLowerCase()
      const d = digits(q)
      l = l.filter(
        (o) =>
          o.codigo.toLowerCase().includes(s) ||
          o.cliente_nome.toLowerCase().includes(s) ||
          (d && o.cliente_telefone.includes(d)),
      )
    }

    // prioridade: sem responsável, sem contato há mais tempo, reserva perto de vencer, depois os mais novos
    const peso = (o: Order) =>
      (semResponsavel(o) ? 3 : 0) +
      (semContato(o) ? 2 : 0) +
      (reservaPerto(o) ? 1 : 0)

    return [...l].sort(
      (a, b) =>
        peso(b) - peso(a) ||
        (semContato(a) && semContato(b)
          ? Date.parse(a.created_at) - Date.parse(b.created_at)
          : Date.parse(b.created_at) - Date.parse(a.created_at)),
    )
  }, [orders, aba, mine, status, resp, centro, canal, modal, q])

  const open = orders?.find((o) => o.id === openId) ?? null
  const alertas = useMemo(() => {
    const base = (orders ?? []).filter((o) => aba !== 'meus' || mine(o))
    return {
      semResp: (orders ?? []).filter(semResponsavel).length,
      semContato: base.filter((o) => semContato(o) && !semResponsavel(o)).length,
      reserva: base.filter(reservaPerto).length,
    }
  }, [orders, aba, mine])

  if (!orders) return <Spinner />

  const nome = (id: string | null | undefined) =>
    staff.find((s) => s.id === id)?.nome ?? '—'

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl">Pedidos</h1>
        <div className="flex rounded-xl bg-white/5 p-1 ring-1 ring-white/10">
          {(['aguardando', 'meus', 'todos'] as const).map((a) => (
            <button
              key={a}
              onClick={() => setAba(a)}
              className={cx(
                'rounded-lg px-3 py-1.5 text-sm transition',
                aba === a ? 'btn-neon' : 'text-white/60',
              )}
            >
              {a === 'aguardando'
                ? `Aguardando${alertas.semResp ? ` · ${alertas.semResp}` : ''}`
                : a === 'meus'
                  ? 'Meus pedidos'
                  : isAdmin
                    ? 'Todos'
                    : 'Todos os meus'}
            </button>
          ))}
        </div>
      </div>

      {(alertas.semResp > 0 || alertas.semContato > 0 || alertas.reserva > 0) && (
        <div className="mb-3 flex flex-wrap gap-2 text-xs">
          {alertas.semResp > 0 && (
            <button
              onClick={() => setAba('aguardando')}
              className="flex items-center gap-1 rounded-full bg-orange-400/15 px-3 py-1 text-orange-200 ring-1 ring-orange-400/40"
            >
              <UserX className="size-3.5" /> {alertas.semResp} aguardando atendimento
            </button>
          )}
          {alertas.semContato > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-amber-400/15 px-3 py-1 text-amber-200 ring-1 ring-amber-400/40">
              <MessageCircleOff className="size-3.5" /> {alertas.semContato} sem contato
            </span>
          )}
          {alertas.reserva > 0 && (
            <span className="flex items-center gap-1 rounded-full bg-orange-400/15 px-3 py-1 text-orange-200 ring-1 ring-orange-400/40">
              <Clock className="size-3.5" /> {alertas.reserva} reserva vencendo
            </span>
          )}
        </div>
      )}

      {aba !== 'aguardando' && (
        <>
          <div className="mb-3 flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-white/40" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Código, nome ou telefone"
                className="h-11 w-full rounded-xl bg-white/5 pl-11 pr-4 outline-none ring-1 ring-white/10 focus:ring-cyan-400/60"
              />
            </div>
            <button
              onClick={() => setFiltrosAbertos((v) => !v)}
              aria-expanded={filtrosAbertos}
              className={cx(
                'flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm ring-1 md:hidden',
                filtrosAtivos
                  ? 'bg-cyan-400/15 text-cyan-100 ring-cyan-300/50'
                  : 'bg-white/5 text-white/80 ring-white/10',
              )}
            >
              <SlidersHorizontal className="size-4" /> Filtros
              {filtrosAtivos > 0 && (
                <span className="grid size-5 place-items-center rounded-full bg-cyan-300 text-[11px] font-bold text-ink">
                  {filtrosAtivos}
                </span>
              )}
            </button>
          </div>

          {filtrosAtivos > 0 && (
            <button
              onClick={limparFiltros}
              className="mb-3 flex items-center gap-1 text-xs text-cyan-200 underline-offset-2 hover:underline md:hidden"
            >
              <X className="size-3.5" /> Limpar filtros
            </button>
          )}

          <div
            className={cx(
              'mb-4 grid-cols-2 gap-2 text-sm md:grid md:grid-cols-5',
              filtrosAbertos ? 'grid' : 'hidden',
            )}
          >
            <Select value={status} onChange={(e) => setStatus(e.target.value as any)}>
              <option value="ativos">Em andamento</option>
              <option value="todos">Todos os status</option>
              {(Object.keys(STATUS_LABEL) as OrderStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>

            <Select value={resp} onChange={(e) => setResp(e.target.value)}>
              <option value="">Quem atende: todas</option>
              <option value="__none">Sem responsável</option>
              {staff
                .filter((s) => s.ativo && !s.removido_em)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nome}
                  </option>
                ))}
            </Select>

            <Select value={centro} onChange={(e) => setCentro(e.target.value)}>
              <option value="">Centro: todos</option>
              {centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </Select>

            <Select value={canal} onChange={(e) => setCanal(e.target.value as any)}>
              <option value="">Canal: todos</option>
              <option value="site">Site</option>
              <option value="vendedor">Painel</option>
              <option value="link">Link</option>
            </Select>

            <Select
              value={modal}
              onChange={(e) => setModal(e.target.value as any)}
              className="col-span-2 md:col-span-1"
            >
              <option value="">Frete: todos</option>
              <option value="motoboy">Motoboy</option>
              <option value="sedex">Sedex</option>
              <option value="a_combinar">A definir</option>
            </Select>
          </div>
        </>
      )}

      {list.length === 0 ? (
        <Empty
          title={
            aba === 'aguardando'
              ? 'Nenhum pedido aguardando atendimento'
              : 'Nenhum pedido aqui'
          }
        />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
          {list.map((o, i) => {
            const sr = semResponsavel(o)
            const sc = semContato(o)
            const rp = reservaPerto(o)

            return (
              <motion.button
                key={o.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.3) }}
                onClick={() => setParams({ id: o.id })}
                className="block w-full min-w-0 text-left"
              >
                <Card
                  className={cx(
                    'w-full min-w-0 transition hover:ring-1 hover:ring-cyan-400/40',
                    sr && 'ring-1 ring-orange-400/60',
                    !sr && sc && 'ring-1 ring-amber-400/40',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-display text-sm text-cyan-200">#{o.codigo}</div>
                      <div className="truncate font-medium">{o.cliente_nome}</div>
                      <div className="text-xs text-white/50">
                        {dateTime(o.created_at)} · {CANAL[o.canal]}
                        {o.envio_centro_nome ? ` · ${o.envio_centro_nome}` : ''}
                      </div>
                      <div className="mt-0.5 text-xs text-white/60">
                        Resp.:{' '}
                        {o.responsavel_id ? (
                          nome(o.responsavel_id)
                        ) : (
                          <span className="text-orange-300">ninguém ainda</span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="font-display font-bold">{brl(o.total)}</div>
                      <div className="flex items-center justify-end gap-1 text-[11px] text-white/50">
                        {o.entrega === 'motoboy' ? (
                          <MotoIcon className="size-3.5" />
                        ) : o.entrega === 'sedex' ? (
                          <Package className="size-3.5" />
                        ) : null}
                        {o.entrega === 'sedex'
                          ? o.frete_sedex_servico ?? 'Sedex'
                          : ENTREGA_LABEL[o.entrega]}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={o.status} />
                      {(() => {
                        const p = proximoPasso(o, me.role === 'admin')
                        return p && !sr ? (
                          <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-200 ring-1 ring-cyan-400/30">
                            → {p}
                          </span>
                        ) : null
                      })()}
                    </div>

                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {sr && (
                        <span className="flex items-center gap-1 text-orange-300">
                          <AlertTriangle className="size-3.5" /> aguardando há{' '}
                          {Math.round(minutesSince(o.created_at))} min
                        </span>
                      )}
                      {sc && (
                        <span className="flex items-center gap-1 text-amber-300">
                          <MessageCircleOff className="size-3.5" /> sem contato há{' '}
                          {Math.round(minutesSince(o.created_at))} min
                        </span>
                      )}
                      {o.reservado_ate && RESERVA.includes(o.status) && (
                        <span className={cx('flex items-center gap-1', rp ? 'text-orange-300' : 'text-white/50')}>
                          <Clock className="size-3.5" /> {timeLeft(o.reservado_ate)}
                        </span>
                      )}
                      {o.status === 'enviado' && !o.rastreio && (
                        <span className="text-sky-300">sem rastreio</span>
                      )}
                    </div>
                  </div>

                  {sr && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (!assumindo) assumir(o.id)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.stopPropagation()
                          assumir(o.id)
                        }
                      }}
                      className="btn-neon mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold"
                    >
                      <Hand className="size-4" />
                      {assumindo === o.id ? 'Assumindo…' : 'Assumir pedido'}
                    </span>
                  )}
                </Card>
              </motion.button>
            )
          })}
        </div>
      )}

      <OrderDetail
        order={open}
        staff={staff}
        centers={centers}
        me={me}
        onClose={() => setParams({})}
        onChanged={refresh}
      />
    </div>
  )
}
