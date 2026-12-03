import { ArrowDown, BadgeCheck, Ban, CheckCircle2, ChevronDown, Clock, Hand, Lock, PackageCheck, Percent, Repeat, Timer, Truck } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { brl, dateTime, diasUteis, maskCep, maskPhone, MOTIVO_LABEL, timeLeft } from '../../lib/format'
import { estaAberto, estaAEnviar, estaEncerrado, podeTrocarCentro, ROTULO_CANAL, ROTULO_ENTREGA, ROTULO_PAGAMENTO, ROTULO_STATUS } from '../../../convex/lib/pedido'
import { totalLinha } from '../../../convex/lib/regras'
import { contactMessage, mensagemConfirmacao, waLink } from '../../lib/whatsapp'
import { EtiquetaBlock } from './EtiquetaBlock'
import { proximoPasso } from './proximoPasso'
import { Button, Field, Input, Select, Sheet, StatusBadge, cx, toast } from '../../components/ui'
import type { Order, PayMethod, Profile, ShippingCenter } from '../../lib/types'


/**
 * Pedido no painel, organizado por prioridade:
 * 1) "Próximo passo": só a ação que o pedido pede agora  2) informações para consulta
 * 3) "Mais ações" recolhido (reserva, desconto, frete combinado, reatribuir, cancelar)  4) histórico.
 * As regras e permissões são as mesmas de antes (o banco confere tudo).
 */
export function OrderDetail({ order: o, staff, centers, me, onClose, onChanged }: {
  order: Order | null; staff: Profile[]; centers: ShippingCenter[]; me: Profile; onClose: () => void; onChanged: () => void
}) {
  const { settings } = useCatalog()
  const [busy, setBusy] = useState<string | null>(null)
  const [valor, setValor] = useState('')
  const [ciente, setCiente] = useState(false)   // ciente da diferença entre o valor recebido e o total do pedido
  const [forma, setForma] = useState<PayMethod>('pix')
  const [desc, setDesc] = useState('')
  const [freteV, setFreteV] = useState('')
  const [freteM, setFreteM] = useState('')
  const [rastreio, setRastreio] = useState('')
  const [reUser, setReUser] = useState('')
  const [reCenter, setReCenter] = useState('')
  const [reMotivo, setReMotivo] = useState('')
  const [maisAberto, setMaisAberto] = useState(false)

  useEffect(() => {
    if (!o) return
    setValor(o.total.toFixed(2)); setCiente(false); setForma(o.forma_pagamento); setDesc(String(o.desconto_pct || ''))
    setFreteV(o.frete_combinado_valor != null ? String(o.frete_combinado_valor) : ''); setFreteM(o.frete_combinado_meio ?? '')
    setRastreio(o.rastreio ?? ''); setReUser(o.responsavel_id ?? ''); setReCenter(o.envio_centro_id ?? ''); setReMotivo('')
  }, [o?.id, o?.total, o?.rastreio, o?.responsavel_id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMaisAberto(false) }, [o?.id])

  async function run(key: string, fn: () => Promise<void>, ok: string) {
    setBusy(key)
    try { await fn(); toast.ok(ok); onChanged() } catch (e) { toast.err(e) } finally { setBusy(null) }
  }

  const name = (id: string | null | undefined) => staff.find((s) => s.id === id)?.nome ?? (id === me.id ? me.nome : '—')
  const isAdmin = me.role === 'admin'
  // pagamento/reserva só depois de alguém assumir
  const pending = !!o && estaAberto(o.status) && o.status !== 'aguardando_atendimento'
  const closed = !!o && estaEncerrado(o.status)
  const paid = !!o && estaAEnviar(o.status)

  // pedido do site é assumido; quem assumiu escolhe o centro; qualquer ADM libera o envio (o banco confere)
  const aguardando = o?.status === 'aguardando_atendimento'
  const souResp = !!o && o.responsavel_id === me.id
  const canRelease = isAdmin || souResp
  const canChooseCenter = !!o && (isAdmin || souResp) && !aguardando && podeTrocarCentro(o.status)
    && !(o.entrega === 'motoboy' && o.envio_centro_id && !isAdmin)
  const [centroSel, setCentroSel] = useState<string>('')
  // sem centro escolhido: já deixa marcado o centro padrão (a escolha só vale ao tocar em "Confirmar centro")
  useEffect(() => { setCentroSel(o?.envio_centro_id ?? settings?.centro_padrao_id ?? '') }, [o?.id, o?.envio_centro_id, settings?.centro_padrao_id])

  function chamarWhatsApp() {
    if (!o) return
    const msg = contactMessage(settings?.mensagem_contato, o, me.nome)
    window.open(waLink(o.cliente_telefone, msg), '_blank', 'noopener')
    if (!o.primeiro_contato_em) api.registerFirstContact(o.id).then(onChanged).catch(() => {})
  }
  // confirmação do pedido pago, com todos os dados (e o rastreio, se já existir). Registra a abertura quando há rastreio.
  function enviarConfirmacao() {
    if (!o) return
    window.open(waLink(o.cliente_telefone, mensagemConfirmacao(o)), '_blank', 'noopener')
    if (o.rastreio) api.registrarMensagemRastreio(o.id).then(onChanged).catch(() => {})
    else if (!o.primeiro_contato_em) api.registerFirstContact(o.id).then(onChanged).catch(() => {})
  }
  const irPara = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })

  // só as cotações do mesmo serviço do pedido (Sedex x Jadlog); cotações antigas não têm "servico" = Sedex
  const servico = o?.frete_sedex_servico ?? 'Sedex'
  const cotacoes: any[] = (o?.frete_cotacao?.cotacoes ?? []).filter((x: any) => (x.servico ?? 'Sedex') === servico)
  // motoboy: o preço que a Uber cotou (sem a margem); só o ADM vê
  const uberBruto: number | null = o?.frete_cotacao?.uber?.valor_uber ?? o?.frete_cotacao?.motoboy?.uber?.valor_uber ?? null

  if (!o) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>

  const passo = proximoPasso(o, isAdmin)
  const etiquetaPronta = o.entrega !== 'sedex' || !isAdmin || (!!o.etiqueta_id && !['canceled', 'pending', 'gerando'].includes(String(o.etiqueta_status)))

  // ---------- PRÓXIMO PASSO (só a ação que o pedido pede agora) ----------
  const btnWhats = (variante: 'principal' | 'secundario') => (
    <Button className={variante === 'principal' ? 'w-full !bg-none bg-emerald-500/90 hover:bg-emerald-500' : 'w-full'} variant={variante === 'principal' ? undefined : 'soft'} onClick={chamarWhatsApp}>
      <WhatsAppIcon className="size-5" /> Chamar no WhatsApp
    </Button>
  )
  const contatoInfo = (
    <p className="text-[11px] text-white/45">
      {o.primeiro_contato_em ? `Primeiro contato: ${dateTime(o.primeiro_contato_em)} · ${name(o.primeiro_contato_por)}` : 'Ainda sem primeiro contato.'} O sistema registra que o WhatsApp foi aberto, não que a mensagem foi enviada.
    </p>
  )

  const liberarEnvio = (
    canRelease ? (
      <div className="flex flex-col gap-2">
        {o.entrega === 'sedex' && (
          <Field label="Código de rastreio" hint={o.etiqueta_id ? 'Veio da etiqueta. Confira antes de liberar.' : 'Pode ficar em branco e ser preenchido depois — o painel avisa enquanto estiver vazio.'}>
            <Input value={rastreio} onChange={(e) => setRastreio(e.target.value.toUpperCase())} placeholder="Ex.: AB123456789BR" />
          </Field>
        )}
        <Button className="w-full" loading={busy === 'rel'}
          onClick={() => run('rel', () => api.releaseShipment(o.id, rastreio || null), o.entrega === 'sedex' ? 'Envio liberado: enviado' : 'Envio liberado: em entrega')}>
          <Truck className="size-4" /> Liberar envio → {o.entrega === 'sedex' ? 'enviado' : 'em entrega'}
        </Button>
      </div>
    ) : <p className="flex items-center gap-2 text-xs text-white/50"><Lock className="size-3.5" /> Só uma ADM (ou quem atende o pedido) pode liberar o envio.</p>
  )

  let corpoPasso: ReactNode = null
  if (aguardando) {
    corpoPasso = (
      <>
        <p className="text-sm text-orange-100">Pedido do site esperando atendimento. Quem assumir vira a responsável e a venda conta para ela.</p>
        <Button className="w-full" loading={busy === 'assume'} onClick={() => run('assume', () => api.assumeOrder(o.id), 'Pedido assumido: agora ele é seu')}>
          <Hand className="size-5" /> Assumir pedido
        </Button>
      </>
    )
  } else if (o.status === 'recebido' || o.status === 'em_atendimento') {
    corpoPasso = (
      <>
        {btnWhats('principal')}
        <Button variant="soft" className="w-full" loading={busy === 'conf'} onClick={() => run('conf', () => api.setOrderStatus(o.id, 'aguardando_pagamento', 'Pedido conferido com o cliente'), 'Pedido conferido')}>
          <BadgeCheck className="size-4" /> Conferi com o cliente → aguardando pagamento
        </Button>
        {contatoInfo}
      </>
    )
  } else if (o.status === 'aguardando_pagamento') {
    corpoPasso = (
      <>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Valor total recebido"><Input inputMode="decimal" value={valor} onChange={(e) => { setValor(e.target.value.replace(',', '.')); setCiente(false) }} /></Field>
          <Field label="Forma"><Select value={forma} onChange={(e) => setForma(e.target.value as PayMethod)}><option value="pix">Pix</option><option value="credito">Crédito</option></Select></Field>
        </div>
        {o.entrega !== 'a_combinar' && o.frete_sedex_valor != null && Number(valor) > 0 && (
          <p className="text-xs text-white/60">O sistema separa: produtos {brl(Number(valor) - Math.min(o.frete_sedex_valor, Number(valor)))} + frete {brl(Math.min(o.frete_sedex_valor, Number(valor)))} (repasse, fora do faturamento).</p>
        )}
        {Math.abs(Number(valor) - o.total) > 0.009 && Number(valor) > 0 && (
          <div className="rounded-xl border border-amber-300/40 bg-amber-300/10 p-3 text-xs text-amber-200">
            <p className="font-semibold">Atenção: o valor recebido é {brl(Math.abs(Number(valor) - o.total))} {Number(valor) > o.total ? 'maior' : 'menor'} que o total do pedido ({brl(o.total)}).</p>
            <p className="mt-1 text-amber-100/80">O caixa conta o que você recebeu, mas os relatórios, as metas e o lucro contam só os itens do pedido. {Number(valor) > o.total ? 'Se o cliente levou mais alguma coisa, feche e adicione o item ao pedido antes de confirmar.' : 'Se foi desconto, use o botão de desconto do pedido.'}</p>
            <label className="mt-2 flex items-start gap-2 text-amber-100">
              <input type="checkbox" className="mt-0.5" checked={ciente} onChange={(e) => setCiente(e.target.checked)} />
              <span>Estou ciente da diferença e quero confirmar assim mesmo</span>
            </label>
          </div>
        )}
        <Button className="w-full" loading={busy === 'pay'} disabled={Number(valor) > 0 && Math.abs(Number(valor) - o.total) > 0.009 && !ciente} onClick={() => run('pay', () => api.confirmPayment(o.id, Number(valor), forma), 'Pagamento confirmado')}>
          <CheckCircle2 className="size-4" /> Confirmar pagamento
        </Button>
        {btnWhats('secundario')}
      </>
    )
  } else if (paid) {
    corpoPasso = !o.envio_centro_id ? (
      <>
        <p className="text-sm text-amber-200">Escolha de qual centro sai o envio.</p>
        <Button variant="soft" className="w-full" onClick={() => irPara('pd-envio')}><ArrowDown className="size-4" /> Escolher o centro</Button>
      </>
    ) : (
      <>
        {/* Sedex/Jadlog: 1º a etiqueta (ADM), depois liberar o envio com o rastreio dela */}
        {o.entrega === 'sedex' && isAdmin && <EtiquetaBlock o={o} onChanged={onChanged} />}
        {etiquetaPronta
          ? (
            <>
              <Button className="w-full !bg-none bg-emerald-500/90 hover:bg-emerald-500" onClick={enviarConfirmacao}>
                <WhatsAppIcon className="size-5" /> Enviar confirmação do pedido
              </Button>
              <p className="text-[11px] text-white/45">
                Abre o WhatsApp do cliente com a mensagem pronta: itens, valores, pagamento, endereço e {o.entrega === 'sedex' ? (o.rastreio ? `rastreio ${o.rastreio}` : 'aviso de que o rastreio vem depois') : 'entrega por motoboy'}. Você revisa e envia. "Liberar envio" fica em Mais ações.
              </p>
            </>
          )
          : <p className="text-[11px] text-white/45">Depois da etiqueta, o botão "Liberar envio" aparece aqui com o rastreio preenchido. Vai enviar sem etiqueta do painel? Use "Liberar sem etiqueta" em Mais ações.</p>}
      </>
    )
  } else if (o.status === 'enviado' || o.status === 'em_entrega') {
    corpoPasso = (
      <>
        {o.status === 'enviado' && (canRelease || isAdmin) && (
          <div className="flex gap-2">
            <Input value={rastreio} onChange={(e) => setRastreio(e.target.value.toUpperCase())} placeholder="Código de rastreio" aria-label="Código de rastreio" />
            <Button variant="soft" loading={busy === 'tr'} onClick={() => run('tr', () => api.setTracking(o.id, rastreio), 'Rastreio salvo')}>Salvar</Button>
          </div>
        )}
        <Button className="w-full" loading={busy === 'entregue'} onClick={() => run('entregue', () => api.setOrderStatus(o.id, 'entregue'), ROTULO_STATUS.entregue)}>
          <PackageCheck className="size-4" /> Confirmar entrega
        </Button>
        {o.status === 'enviado' && o.etiqueta_id && isAdmin && <EtiquetaBlock o={o} onChanged={onChanged} />}
      </>
    )
  }

  // ---------- MAIS AÇÕES (fora do caminho principal) ----------
  const temMais = !closed && !aguardando
  const maisAcoes = temMais && (
    <div className="flex flex-col gap-3">
      {o.status === 'aguardando_pagamento' || o.status === 'recebido' || o.status === 'em_atendimento' ? null : (o.status !== 'aguardando_atendimento' && btnWhats('secundario'))}
      {pending && (
        <Button variant="ghost" size="sm" loading={busy === 'ext'} onClick={() => run('ext', () => api.extendReservation(o.id, 4), 'Reserva estendida por +4 h de atendimento')}>
          <Timer className="size-4" /> Estender reserva +4 h (horário comercial)
        </Button>
      )}
      {paid && o.envio_centro_id && (
        <div className="rounded-xl bg-sky-400/5 p-3 ring-1 ring-sky-400/20">
          <p className="mb-2 flex items-center gap-1 text-sm font-medium"><PackageCheck className="size-4" /> {etiquetaPronta ? 'Liberar envio' : 'Liberar sem etiqueta do painel'}</p>
          {liberarEnvio}
        </div>
      )}
      {isAdmin && pending && (
        <div className="rounded-xl bg-fuchsia-500/5 p-3 ring-1 ring-fuchsia-400/20">
          <p className="mb-2 flex items-center gap-1 text-sm font-medium text-fuchsia-200"><Percent className="size-4" /> Liberar desconto (só ADM, sobre os produtos)</p>
          <div className="flex gap-2">
            <Input inputMode="decimal" placeholder="%" value={desc} onChange={(e) => setDesc(e.target.value.replace(',', '.'))} />
            <Button variant="soft" loading={busy === 'desc'} onClick={() => run('desc', () => api.applyDiscount(o.id, Number(desc || 0)), 'Desconto aplicado')}>Aplicar</Button>
          </div>
        </div>
      )}
      {o.entrega !== 'sedex' && (
        <div className="rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
          <p className="mb-2 flex items-center gap-1 text-sm font-medium"><Truck className="size-4" /> {o.frete_sedex_valor != null ? 'Custo real da corrida (só registro)' : 'Frete combinado (só registro)'}</p>
          <div className="grid grid-cols-2 gap-2">
            <Input inputMode="decimal" placeholder="Valor R$" value={freteV} onChange={(e) => setFreteV(e.target.value.replace(',', '.'))} />
            <Select value={freteM} onChange={(e) => setFreteM(e.target.value)}>
              <option value="">App / meio…</option><option>99</option><option>Uber</option><option>Motoboy particular</option><option>Sedex</option><option>Retirada</option>
            </Select>
          </div>
          <Button variant="ghost" size="sm" className="mt-2" loading={busy === 'frete'}
            onClick={() => run('frete', () => api.setShippingRecord(o.id, freteV ? Number(freteV) : null, freteM), 'Frete registrado')}>Salvar frete</Button>
          {o.frete_pendente && (
            <Button variant="ghost" size="sm" className="ml-2 mt-2" loading={busy === 'pend'} onClick={() => run('pend', () => api.resolveShippingPending(o.id), 'Frete definido')}>Marcar frete como definido</Button>
          )}
          <p className="mt-1 text-[11px] text-white/40">Valor a combinar. Não entra no caixa, faturamento, lucro, ranking nem metas.</p>
        </div>
      )}
      {isAdmin && (
        <div className="rounded-xl bg-violet-500/5 p-3 ring-1 ring-violet-400/20">
          <p className="mb-2 flex items-center gap-1 text-sm font-medium text-violet-200"><Repeat className="size-4" /> Reatribuir (só ADM)</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select value={reUser} onChange={(e) => setReUser(e.target.value)}>
              <option value="">Sem responsável</option>
              {staff.filter((s) => s.ativo && !s.removido_em).map((s) => <option key={s.id} value={s.id}>{s.nome}{s.ausente ? ' (off)' : ''}</option>)}
            </Select>
            <Select value={reCenter} onChange={(e) => setReCenter(e.target.value)}>
              <option value="">Centro: manter</option>
              {centers.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </Select>
          </div>
          <Input className="mt-2" placeholder="Motivo (obrigatório)" value={reMotivo} onChange={(e) => setReMotivo(e.target.value)} />
          <Button variant="soft" size="sm" className="mt-2" loading={busy === 're'}
            onClick={() => run('re', () => api.reassignOrder(o.id, reUser || null, reCenter || null, reMotivo), 'Pedido reatribuído')}>Reatribuir</Button>
        </div>
      )}
      <Button variant="danger" size="sm" loading={busy === 'cancel'}
        onClick={() => { if (confirm('Cancelar este pedido? O estoque volta automaticamente.')) run('cancel', () => api.setOrderStatus(o.id, 'cancelado', 'Cancelado no painel'), 'Pedido cancelado') }}>
        <Ban className="size-4" /> Cancelar pedido
      </Button>
    </div>
  )

  return (
    <Sheet open={!!o} onClose={onClose} title={`Pedido #${o.codigo}`} wide>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={o.status} />
          {pending && o.reservado_ate && <span className="flex items-center gap-1 text-xs text-amber-300"><Clock className="size-3.5" /> reserva vence {dateTime(o.reservado_ate)} ({timeLeft(o.reservado_ate)})</span>}
          {o.frete_pendente && !closed && <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-xs text-amber-200 ring-1 ring-amber-400/40">frete a definir</span>}
        </div>

        {/* 1) PRÓXIMO PASSO */}
        {corpoPasso && (
          <div className={cx('flex flex-col gap-3 rounded-2xl p-4 ring-1', aguardando ? 'bg-orange-400/10 ring-orange-400/40' : 'bg-cyan-400/[.06] ring-cyan-400/30')}>
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-200">Próximo passo{passo ? ` · ${passo}` : ''}</p>
            {corpoPasso}
          </div>
        )}

        {/* 2) INFORMAÇÕES */}
        <Block title="Itens">
          {o.order_items.map((i) => (
            <div key={i.id} className="flex justify-between text-sm"><span>{i.qtd}x {i.nome}</span><span>{brl(totalLinha(i))}{i.oferta && <span className="ml-1 text-[11px] text-emerald-300">· oferta progressiva · {brl(i.preco_unit)} cada</span>}</span></div>
          ))}
          <div className="mt-2 border-t border-white/10 pt-2 text-sm">
            {o.desconto_pct > 0 && <div className="flex justify-between text-white/60"><span>Subtotal</span><span>{brl(o.subtotal)}</span></div>}
            {o.desconto_pct > 0 && <div className="flex justify-between text-fuchsia-300"><span>Desconto {o.desconto_pct}% (liberado por {name(o.desconto_por)})</span><span>-{brl(o.subtotal * o.desconto_pct / 100)}</span></div>}
            {o.entrega !== 'a_combinar' && o.frete_sedex_valor != null && <div className="flex justify-between text-white/60"><span>Frete {o.entrega === 'motoboy' ? `motoboy (${o.frete_sedex_servico ?? 'Uber'})` : o.frete_sedex_servico ?? 'Sedex'} (repasse)</span><span>{brl(o.frete_sedex_valor)}</span></div>}
            <div className="flex justify-between font-semibold"><span>Total</span><span className="font-display">{brl(o.total)}</span></div>
          </div>
        </Block>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Block title="Cliente">
            <div className="text-sm">{o.cliente_nome}</div>
            <div className="text-sm text-white/70">{maskPhone(o.cliente_telefone)}</div>
            <div className="mt-2 text-xs text-white/60">
              {o.endereco.logradouro}, {o.endereco.numero} {o.endereco.complemento}<br />
              {o.endereco.bairro} — {o.endereco.cidade}/{o.endereco.uf} · {maskCep(o.endereco.cep ?? '')}<br />
              {o.endereco.referencia && <>Ref.: {o.endereco.referencia}</>}
            </div>
          </Block>
          <Block title="Atendimento">
            <Row k="Responsável" v={o.responsavel_id ? name(o.responsavel_id) : <span className="text-orange-300">ninguém ainda</span>} />
            <Row k="Motivo" v={MOTIVO_LABEL[o.atribuicao_motivo ?? ''] ?? '—'} />
            {o.atribuido_em && <Row k="Atribuído" v={`${dateTime(o.atribuido_em)}${o.atribuido_por ? ` · por ${name(o.atribuido_por)}` : ' · automático'}`} />}
            <Row k="Venda de" v={name(o.seller_id)} />
            <Row k="Canal" v={ROTULO_CANAL[o.canal]} />
            <Row k="Pagamento" v={`${ROTULO_PAGAMENTO[o.forma_pagamento]}${o.forma_pagamento === 'credito' ? ` ${o.parcelas}x` : ''}`} />
            {o.pago_em && <Row k="Pago" v={`${brl(o.pago_valor)} · ok de ${name(o.pago_por)} em ${dateTime(o.pago_em)}`} />}
            {o.pago_em && (o.pago_frete ?? 0) > 0 && <Row k="Separação" v={`produtos ${brl(o.pago_produtos)} + frete ${brl(o.pago_frete)}`} />}
            {o.observacao && <Row k="Obs." v={o.observacao} />}
          </Block>
        </div>

        <div id="pd-envio">
          <Block title="Envio">
            <Row k="Modalidade" v={`${o.entrega === 'sedex' ? o.frete_sedex_servico ?? 'Sedex' : ROTULO_ENTREGA[o.entrega]}${o.entrega === 'motoboy' && o.distancia_km ? ` (~${o.distancia_km} km)` : ''}`} />
            {o.entrega === 'sedex' && <Row k="Frete pago pelo cliente" v={`${brl(o.frete_sedex_valor)}${o.frete_sedex_prazo_dias ? ` · até ${diasUteis(o.frete_sedex_prazo_dias)}` : ''}`} />}
            {o.entrega === 'motoboy' && o.frete_sedex_valor != null && (
              <Row k="Frete pago pelo cliente" v={`${brl(o.frete_sedex_valor)} · ${o.frete_sedex_servico ?? 'Uber'}${isAdmin && uberBruto != null ? ` (Uber cotou ${brl(uberBruto)})` : ''}`} />
            )}
            {o.frete_pendente_motivo && o.frete_pendente && <Row k="Frete a definir" v={o.frete_pendente_motivo} />}
            <Row k="Sai de" v={o.envio_centro_nome ?? <span className="text-amber-300">{o.entrega === 'motoboy' ? 'centro do raio' : 'a escolher'}</span>} />
            {o.entrega === 'motoboy' && o.envio_centro_id && <p className="text-[11px] text-white/40">Motoboy: o centro é fixo, é o do raio em que o cliente está.</p>}
            {o.frete_centro_valor != null && <Row k={`${o.frete_sedex_servico ?? 'Sedex'} do centro escolhido`} v={brl(o.frete_centro_valor)} />}
            {(o.frete_diferenca ?? 0) > 0 && <Row k="Diferença paga pela loja" v={<span className="text-amber-300">{brl(o.frete_diferenca)}</span>} />}
            {o.envio_liberado_em && <Row k="Liberado" v={`${dateTime(o.envio_liberado_em)} · ${name(o.envio_liberado_por)}`} />}
            {(o.status === 'enviado' || o.status === 'entregue') && <Row k="Rastreio" v={o.rastreio ?? <span className="text-amber-300">não informado</span>} />}

            {/* ESCOLHA DO CENTRO (Sedex: as cotações lado a lado) */}
            {canChooseCenter && (o.entrega !== 'motoboy' || !o.envio_centro_id) && (
              <details className="mt-3 rounded-xl bg-white/[.03] p-3 ring-1 ring-white/10" open={!o.envio_centro_id}>
                <summary className="cursor-pointer text-sm font-medium">{o.envio_centro_id ? 'Trocar o centro de envio' : 'Escolha de onde sai o envio'}</summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {centers.filter((c) => c.ativo).map((c) => {
                    const cot = cotacoes.find((x) => x.centro_id === c.id)
                    // pedido Jadlog: só centros que enviam Jadlog (hoje, RJ)
                    const semJadlog = o.entrega === 'sedex' && servico === 'Jadlog' && !c.jadlog_painel
                    return (
                      <button key={c.id} onClick={() => setCentroSel(c.id)} disabled={semJadlog} title={semJadlog ? 'Este centro não envia Jadlog' : undefined}
                        className={cx('rounded-xl p-3 text-left ring-1 transition disabled:cursor-not-allowed disabled:opacity-40', centroSel === c.id ? 'bg-white/10 ring-white/50' : 'bg-white/[.02] ring-white/10 hover:ring-white/25')}>
                        <div className="font-medium">{c.nome}{settings?.centro_padrao_id === c.id && <span className="ml-1.5 text-[10px] font-normal text-cyan-200">padrão</span>}</div>
                        <div className="text-xs text-white/50">{c.cidade}/{c.uf}</div>
                        {o.entrega === 'sedex' && (
                          <div className="mt-1 text-sm">{semJadlog ? <span className="text-white/50">não envia Jadlog</span> : cot?.erro ? <span className="text-rose-300">cotação falhou</span> : cot?.valor != null ? <>{brl(cot.valor)} · {cot.prazo_dias} {cot.prazo_dias === 1 ? 'dia' : 'dias'}</> : <span className="text-white/40">sem cotação</span>}</div>
                        )}
                      </button>
                    )
                  })}
                </div>
                {o.entrega === 'sedex' && <p className="mt-2 text-xs text-white/60">O cliente pagou <b>{brl(o.frete_sedex_valor)}</b> de frete.</p>}
                {(() => {
                  const cot = cotacoes.find((x) => x.centro_id === centroSel)
                  const dif = o.entrega === 'sedex' && cot?.valor != null ? Math.max(0, Number(cot.valor) - (o.frete_sedex_valor ?? 0)) : 0
                  return (
                    <>
                      {dif > 0 && <p className="mt-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-100 ring-1 ring-amber-400/30">Este centro custa <b>{brl(dif)}</b> a mais do que o cliente pagou. A diferença fica registrada no pedido.</p>}
                      <Button size="sm" className="mt-2" disabled={!centroSel || centroSel === o.envio_centro_id} loading={busy === 'centro'}
                        onClick={() => run('centro', async () => { await api.chooseCenter(o.id, centroSel) }, dif > 0 ? `Centro escolhido · diferença de ${brl(dif)} registrada` : 'Centro escolhido')}>
                        {dif > 0 ? `Confirmar mesmo assim (+${brl(dif)})` : 'Confirmar centro'}
                      </Button>
                    </>
                  )
                })()}
              </details>
            )}
          </Block>
        </div>

        {o.frete_combinado_valor != null && closed && <Block title="Frete combinado"><div className="text-sm">{brl(o.frete_combinado_valor)} · {o.frete_combinado_meio}</div></Block>}

        {/* 3) MAIS AÇÕES (recolhido) */}
        {temMais && (
          <div className="rounded-2xl bg-white/[.03] ring-1 ring-white/5">
            <button type="button" onClick={() => setMaisAberto((v) => !v)} aria-expanded={maisAberto}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-white/70">
              <span>Mais ações <span className="text-xs text-white/40">· {[pending && 'reserva', isAdmin && pending && 'desconto', o.entrega !== 'sedex' && 'frete combinado', isAdmin && 'reatribuir', 'cancelar'].filter(Boolean).join(', ')}</span></span>
              <ChevronDown className={cx('size-4 transition', maisAberto && 'rotate-180')} />
            </button>
            {maisAberto && <div className="px-4 pb-4">{maisAcoes}</div>}
          </div>
        )}

        {/* 4) HISTÓRICO */}
        <Block title="Histórico">
          <ol className="space-y-2">
            {(o.order_status_history ?? []).map((h) => (
              <li key={h.id} className="flex items-start gap-2 text-xs">
                <span className="mt-1 size-2 shrink-0 rounded-full bg-cyan-400" />
                <span><b>{ROTULO_STATUS[h.para]}</b> · {dateTime(h.created_at)}{h.user_id ? ` · ${name(h.user_id)}` : ''}{h.nota ? ` — ${h.nota}` : ''}</span>
              </li>
            ))}
          </ol>
        </Block>
      </div>
    </Sheet>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl bg-white/[.03] p-4 ring-1 ring-white/5">
      <h4 className="mb-2 text-xs uppercase tracking-wider text-white/40">{title}</h4>
      {children}
    </div>
  )
}
const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5 text-sm"><span className="shrink-0 text-white/50">{k}</span><span className="text-right">{v}</span></div>
)
