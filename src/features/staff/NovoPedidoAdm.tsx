import { useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, CreditCard, Loader2, MapPin, Package, QrCode, RotateCcw, Search, Truck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { brl, diasUteis, digits, maskCep, minutos, parseBRL } from '../../lib/format'
import { fetchViaCep } from '../../lib/geo'
import { mensagemConfirmacao, waLink } from '../../lib/whatsapp'
import { Button, Card, Field, Input, Select, cx, toast } from '../../components/ui'
import { MotoIcon, WhatsAppIcon } from '../../components/BrandIcons'
import { CheckoutForm, OpcaoFrete, Recomendado, type AdmDados } from '../checkout/CheckoutForm'
import { ProductPicker } from './ProductPicker'
import { EtiquetaBlock } from './EtiquetaBlock'
import { ROTULO_STATUS } from '../../../convex/lib/pedido'
import type { CartLine, Order, PayMethod, Profile, ShippingOptions } from '../../lib/types'

type Fase = 'cotacao' | 'dados' | 'pagamento' | 'concluido'
const MEIOS = ['99', 'Uber', 'Particular']
/** Cotação gravada vale 120 min no banco; acima de 100 min recota antes de salvar (margem de segurança) */
const RECOTAR_APOS_MS = 100 * 60_000


/**
 * Novo pedido do ADM:
 * 1) cotação só pelo CEP (pacote fixo; consultar não grava nada)  2) "Registrar pedido" com a opção escolhida
 * 3) dados do cliente + produtos (formulário existente)  4) pagamento recebido (valor pré-preenchido, editável)
 * 5) salva já pago (motoboy: aguardando combinar entrega), baixa o estoque, sem reserva  6) etiqueta + mensagem de rastreio
 */
export function NovoPedidoAdm({ me, staff }: { me: Profile; staff: Profile[] }) {
  const nav = useNavigate()
  const { load } = useCatalog()
  const [fase, setFase] = useState<Fase>('cotacao')

  // 1) cotação
  const [cep, setCep] = useState('')
  const [local, setLocal] = useState<string | null>(null)
  const [cepErro, setCepErro] = useState('')
  const [opts, setOpts] = useState<ShippingOptions | null>(null)
  const [cotando, setCotando] = useState(false)
  const [opcao, setOpcao] = useState('')
  const [registrando, setRegistrando] = useState(false)
  const [quoteId, setQuoteId] = useState<string | null>(null)
  const cotadoEm = useRef(0)

  // 3) dados e produtos
  const [lines, setLines] = useState<CartLine[]>([])
  const [dados, setDados] = useState<AdmDados | null>(null)

  // 4) pagamento
  const [forma, setForma] = useState<PayMethod>('pix')
  const [valor, setValor] = useState('')
  const [freteComb, setFreteComb] = useState('')
  const [freteMeio, setFreteMeio] = useState('')
  const [salvando, setSalvando] = useState(false)

  // 6) concluído
  const [pedido, setPedido] = useState<Order | null>(null)
  const [semDetalhe, setSemDetalhe] = useState<{ codigo: string } | null>(null)

  // CEP → cidade e cotação (só consulta: nada é gravado)
  useEffect(() => {
    setLocal(null); setCepErro(''); setOpts(null); setOpcao('')
    if (cep.length !== 8) return
    let vivo = true
    setCotando(true)
    ;(async () => {
      const v = await fetchViaCep(cep)
      if (!vivo) return
      if (!v) { setCepErro('CEP não encontrado. Confira os números.'); setCotando(false); return }
      setLocal([v.bairro, `${v.localidade}/${v.uf}`].filter(Boolean).join(' · '))
      const r = await api.quoteShippingOptions(cep, [], { pacote: 'padrao', salvar: false })
      if (!vivo) return
      setOpts(r)
      setOpcao(r.motoboy ? 'motoboy' : r.opcoes[0]?.key ?? '')
      setCotando(false)
    })()
    return () => { vivo = false }
  }, [cep])

  const opEscolhida = opts?.opcoes.find((o) => o.key === opcao) ?? null
  const ehMotoboy = opcao === 'motoboy'
  // motoboy com preço da Uber (com margem) entra no total; sem preço, fica combinado à parte
  const motoUber = ehMotoboy ? opts?.motoboy?.uber ?? null : null
  const valorFrete = ehMotoboy ? motoUber?.valor ?? 0 : opEscolhida?.valor ?? 0
  const recomendada = opts ? (opts.motoboy ? 'motoboy' : opts.opcoes[0]?.key ?? null) : null

  function novaConsulta() {
    setCep(''); setOpts(null); setOpcao(''); setQuoteId(null); setLines([]); setDados(null)
    setValor(''); setFreteComb(''); setFreteMeio(''); setForma('pix'); setPedido(null); setSemDetalhe(null); setFase('cotacao')
  }

  // 2) Registrar pedido: grava a cotação escolhida (para o banco validar o frete) e segue para os dados
  async function registrar() {
    if (!opcao) return
    setRegistrando(true)
    try {
      const r = await api.quoteShippingOptions(cep, [], { pacote: 'padrao', salvar: true })
      if (!r.quote_id) throw new Error(r.erros[0]?.erro ?? 'Não consegui registrar a cotação. Tente de novo.')
      const mesma = opcao === 'motoboy' ? !!r.motoboy : r.opcoes.find((o) => o.key === opcao)
      setOpts(r)
      if (!mesma) { toast.err(new Error('Essa opção não está mais disponível para este CEP. Escolha outra.')); setOpcao(''); return }
      const antes = opcao === 'motoboy' ? motoUber?.valor : opEscolhida?.valor
      const depois = opcao === 'motoboy' ? r.motoboy?.uber?.valor : r.opcoes.find((o) => o.key === opcao)?.valor
      if (antes != null && depois != null && Math.abs(antes - depois) > 0.009) toast.ok(`O frete foi atualizado: ${brl(antes)} → ${brl(depois)}`)
      setQuoteId(r.quote_id)
      cotadoEm.current = Date.now()
      setFase('dados')
    } catch (e) { toast.err(e) } finally { setRegistrando(false) }
  }

  // 3 → 4
  function aoContinuar(d: AdmDados) {
    setDados(d)
    setValor((d.totalProdutos + valorFrete).toFixed(2).replace('.', ','))
    setFase('pagamento')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const valorNum = parseBRL(valor)
  const totalCheio = (dados?.totalProdutos ?? 0) + valorFrete
  const desconto = totalCheio - valorNum
  const valorInvalido = !(valorNum > 0) || valorNum < valorFrete

  // 5) salvar
  async function salvar() {
    if (!dados || !quoteId || valorInvalido) return
    if (valorNum > totalCheio + 0.009 && !window.confirm(`O valor recebido (${brl(valorNum)}) é maior que produtos + frete (${brl(totalCheio)}). Confirmar mesmo assim?`)) return
    setSalvando(true)
    try {
      // cotação perto de vencer: recota antes de salvar (o banco recusa cotação vencida)
      let qid = quoteId
      // o preço do motoboy pela Uber vale poucos minutos (expira_em); o Sedex, 2 h
      const motoVencido = !!motoUber && Date.now() > Date.parse(motoUber.expira_em) - 60_000
      if (motoVencido || Date.now() - cotadoEm.current > RECOTAR_APOS_MS) {
        const rq = await api.quoteShippingOptions(cep, [], { pacote: 'padrao', salvar: true })
        const nova = ehMotoboy ? (rq.motoboy ? { valor: rq.motoboy.uber?.valor ?? 0 } : null) : rq.opcoes.find((o) => o.key === opcao)
        if (!rq.quote_id || !nova) throw new Error('A cotação venceu e essa entrega não está mais disponível. Volte à cotação e escolha de novo.')
        setOpts(rq); setQuoteId(rq.quote_id); cotadoEm.current = Date.now(); qid = rq.quote_id
        if (Math.abs(nova.valor - valorFrete) > 0.009) {
          toast.err(new Error(`A cotação foi renovada e o frete mudou: ${brl(valorFrete)} → ${brl(nova.valor)}. Confira o valor recebido e confirme de novo.`))
          return
        }
      }
      const r = await api.registrarPedidoPainel({
        items: dados.items, cliente: dados.cliente, usar_endereco_salvo: dados.usar_endereco_salvo,
        forma_pagamento: forma, parcelas: 1, seller_id: dados.seller_id,
        frete_cotacao_id: qid, frete_opcao: opcao, observacao: dados.observacao,
      }, valorNum, forma,
      ehMotoboy && parseBRL(freteComb) > 0 ? parseBRL(freteComb) : null,
      ehMotoboy ? freteMeio || null : null)
      toast.ok(`Pedido #${r.codigo} registrado · ${ROTULO_STATUS[r.status] ?? r.status}`)
      load()
      // o pedido JÁ foi criado: falha ao buscar os detalhes não pode deixar o botão de salvar liberado (criaria um segundo pedido)
      setSemDetalhe({ codigo: String(r.codigo) })
      setFase('concluido')
      try { setPedido(await api.getOrder(r.id)); setSemDetalhe(null) } catch { toast.err(new Error(`Pedido #${r.codigo} foi registrado, mas não consegui abrir os detalhes. Veja em Pedidos.`)) }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e) { toast.err(e) } finally { setSalvando(false) }
  }

  async function recarregarPedido() { if (pedido) setPedido(await api.getOrder(pedido.id)) }

  // 6) mensagem com rastreio (registra quem abriu; não o envio)
  async function abrirMensagem() {
    if (!pedido?.rastreio) return
    const aba = window.open('', '_blank')
    try {
      await api.registrarMensagemRastreio(pedido.id)
      const url = waLink(pedido.cliente_telefone, mensagemConfirmacao(pedido))
      if (aba) aba.location.href = url; else window.open(url, '_blank', 'noopener')
      toast.ok('WhatsApp aberto. Revise e envie a mensagem.')
    } catch (e) { aba?.close(); toast.err(e) }
  }

  const passos: { k: Fase; label: string }[] = [
    { k: 'cotacao', label: 'Cotação' }, { k: 'dados', label: 'Dados e produtos' }, { k: 'pagamento', label: 'Pagamento' }, { k: 'concluido', label: 'Envio' },
  ]
  const idx = passos.findIndex((p) => p.k === fase)

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-1 font-display text-2xl">Novo pedido</h1>
      <p className="mb-4 text-sm text-white/50">Comece pela cotação. Consultar não cria nada; o pedido só é criado ao confirmar o pagamento.</p>

      {/* etapas */}
      <div className="glass mb-4 flex items-center gap-1 rounded-2xl p-1.5 text-[11px]">
        {passos.map((p, i) => (
          <span key={p.k} className={cx('flex flex-1 items-center justify-center gap-1 rounded-xl px-1 py-2 text-center font-medium',
            i === idx ? 'bg-cyan-400/15 text-cyan-100' : i < idx ? 'text-emerald-200' : 'text-white/45')}>
            {i < idx ? <CheckCircle2 className="size-3.5 shrink-0" /> : <span className="grid size-4 shrink-0 place-items-center rounded-full bg-white/10 text-[9px]">{i + 1}</span>}
            <span className="truncate">{p.label}</span>
          </span>
        ))}
      </div>

      {/* 1) COTAÇÃO */}
      {fase === 'cotacao' && (
        <div className="flex flex-col gap-4">
          <Card>
            <h2 className="mb-2 flex items-center gap-2 font-display text-sm tracking-wider text-white/80"><MapPin className="size-4" /> CEP de destino</h2>
            <Input inputMode="numeric" autoComplete="off" placeholder="00000-000" aria-label="CEP de destino" autoFocus
              value={maskCep(cep)} onChange={(e) => setCep(digits(e.target.value).slice(0, 8))} />
            <div className="mt-2 min-h-5 text-xs">
              {cepErro && <span className="text-rose-300">{cepErro}</span>}
              {!cepErro && local && <span className="flex items-center gap-1.5 text-emerald-200"><CheckCircle2 className="size-3.5" /> {local}</span>}
              {!cepErro && !local && <span className="text-white/45">Peso e medidas são fixos (pacote padrão de Configurações).</span>}
            </div>
          </Card>

          {cotando && <Card className="flex items-center gap-2 text-sm text-white/60"><Loader2 className="size-4 animate-spin" /> Consultando o frete nos centros…</Card>}

          {!cotando && opts && !opts.invalido && (
            <Card>
              <h2 className="mb-2 flex items-center gap-2 font-display text-sm tracking-wider text-white/80"><Truck className="size-4" /> Opções de entrega</h2>
              <div className="flex flex-col gap-2" role="radiogroup" aria-label="Opções de entrega">
                {opts.motoboy && (
                  <OpcaoFrete ativa={opcao === 'motoboy'} onClick={() => setOpcao('motoboy')} icon={<MotoIcon className="size-6 text-emerald-300" />}
                    titulo={<>Motoboy{recomendada === 'motoboy' && <Recomendado />}</>} rotulo="Motoboy"
                    sub={`Disponível na sua região · centro ${opts.motoboy.centro.nome}${opts.motoboy.uber ? ` · Uber ~${minutos(opts.motoboy.uber.prazo_min)}` : ''}`}
                    valor={opts.motoboy.uber ? brl(opts.motoboy.uber.valor) : '—'} />
                )}
                {opts.opcoes.map((o) => (
                  <OpcaoFrete key={o.key} ativa={opcao === o.key} onClick={() => setOpcao(o.key)} rotulo={`${o.servico} ${o.centro.nome}`}
                    icon={<Package className={cx('size-6', o.servico === 'Jadlog' ? 'text-amber-300' : 'text-fuchsia-300')} />}
                    titulo={<>{o.servico} <span className="font-normal text-white/60">· {o.centro.nome}</span>{recomendada === o.key && <Recomendado />}</>}
                    sub={`Até ${diasUteis(o.prazo_dias)}${o.centro.cidade ? ` · sai de ${o.centro.cidade}/${o.centro.uf}` : ''}`}
                    valor={brl(o.valor)} />
                ))}
                {!opts.motoboy && !opts.opcoes.length && <p className="text-sm text-amber-200">Nenhuma opção de envio para este CEP agora.</p>}
                {opts.erros.length > 0 && (
                  <p className="text-[11px] text-white/45">Não cotado: {opts.erros.map((e) => `${e.centro} (${e.erro.length > 60 ? e.erro.slice(0, 60) + '…' : e.erro})`).join(' · ')}</p>
                )}
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <Button disabled={!opcao} loading={registrando} onClick={registrar}><CheckCircle2 className="size-4" /> Registrar pedido</Button>
                <Button variant="ghost" onClick={novaConsulta}><Search className="size-4" /> Fazer nova consulta</Button>
              </div>
              <p className="mt-2 text-[11px] text-white/40">Consultar não cria pedido nem grava nada.</p>
            </Card>
          )}
          {!cotando && opts?.invalido && <Card className="text-sm text-rose-200">{opts.invalido}</Card>}
        </div>
      )}

      {/* 2-3) DADOS E PRODUTOS (formulário existente) */}
      {fase === 'dados' && (
        <div className="flex flex-col gap-4">
          <ResumoFrete opts={opts} opcao={opcao} cep={cep} onVoltar={() => setFase('cotacao')} />
          <CheckoutForm lines={lines} mode="caixa" me={me} staff={staff.length ? staff : undefined}
            cep={cep} onCreated={() => {}}
            adm={{ cepCotado: cep, onContinuar: aoContinuar }}
            produtos={(
              <Card>
                <h2 className="mb-2 font-display text-sm tracking-wider text-white/80">Produtos</h2>
                <ProductPicker lines={lines} onChange={setLines} />
              </Card>
            )} />
        </div>
      )}

      {/* 4) PAGAMENTO RECEBIDO */}
      {fase === 'pagamento' && dados && (
        <div className="flex flex-col gap-4">
          <ResumoFrete opts={opts} opcao={opcao} cep={cep} onVoltar={() => setFase('dados')} voltarLabel="Voltar aos dados" />
          <Card>
            <h2 className="mb-3 font-display text-sm tracking-wider text-white/80">Pagamento recebido</h2>
            <div className="mb-3 space-y-1 text-sm">
              <div className="flex justify-between text-white/70"><span>{dados.nome} · {dados.items.reduce((s, i) => s + i.qtd, 0)} itens</span><span>{brl(dados.totalProdutos)}</span></div>
              <div className="flex justify-between text-white/70"><span>Frete {ehMotoboy ? (motoUber ? 'motoboy (Uber)' : 'motoboy (combinado à parte)') : `${opEscolhida?.servico} · ${opEscolhida?.centro.nome}`}</span><span>{ehMotoboy && !motoUber ? '—' : brl(valorFrete)}</span></div>
              <div className="flex justify-between border-t border-white/10 pt-1 font-semibold"><span>Produtos + frete</span><span>{brl(totalCheio)}</span></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setForma('pix')} className={cx('flex flex-col items-center gap-1 rounded-2xl py-3 ring-1', forma === 'pix' ? 'bg-cyan-400/15 ring-cyan-300' : 'bg-white/5 ring-white/10')}><QrCode className="size-5" /><span className="text-sm">Pix</span></button>
              <button type="button" onClick={() => setForma('credito')} className={cx('flex flex-col items-center gap-1 rounded-2xl py-3 ring-1', forma === 'credito' ? 'bg-cyan-400/15 ring-cyan-300' : 'bg-white/5 ring-white/10')}><CreditCard className="size-5" /><span className="text-sm">Crédito</span></button>
            </div>
            <Field label="Valor recebido (confira)" className="mt-3"
              hint={valorInvalido
                ? <span className="text-amber-300">{valorNum < valorFrete ? `O valor não pode ser menor que o frete (${brl(valorFrete)}).` : 'Informe o valor recebido.'}</span>
                : desconto > 0.009 ? <span className="text-fuchsia-200">Desconto de {brl(desconto)} sobre os produtos (registrado como desconto do ADM).</span>
                : desconto < -0.009 ? <span className="text-amber-200">Valor maior que produtos + frete ({brl(totalCheio)}).</span>
                : 'Produtos + frete escolhido. Edite se houver desconto.'}>
              <Input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d,.]/g, ''))} aria-label="Valor recebido" />
            </Field>
            {ehMotoboy && !motoUber && (
              <div className="mt-3 rounded-xl bg-white/[.04] p-3 ring-1 ring-white/10">
                <p className="mb-2 flex items-center gap-1 text-sm font-medium"><MotoIcon className="size-4" /> Motoboy (opcional)</p>
                <div className="grid grid-cols-2 gap-2">
                  <Input inputMode="decimal" placeholder="Valor combinado R$" value={freteComb} onChange={(e) => setFreteComb(e.target.value.replace(/[^\d,.]/g, ''))} aria-label="Valor combinado do motoboy" />
                  <Select value={freteMeio} onChange={(e) => setFreteMeio(e.target.value)} aria-label="App do motoboy">
                    <option value="">Selecione</option>{MEIOS.map((m) => <option key={m}>{m}</option>)}
                  </Select>
                </div>
                <p className="mt-1 text-[11px] text-white/40">Valor a combinar. Não entra no caixa. Motoboy não gera etiqueta.</p>
              </div>
            )}
            <Button size="lg" className="mt-4 w-full" loading={salvando} disabled={valorInvalido} onClick={salvar}>
              <CheckCircle2 className="size-4" /> Confirmar pagamento e salvar pedido
            </Button>
            <p className="mt-2 text-center text-[11px] text-white/40">O pedido entra {ehMotoboy ? 'como "Aguardando combinar entrega"' : 'como pago'} e o estoque é baixado na hora (sem reserva).</p>
          </Card>
        </div>
      )}

      {/* 5-6) CONCLUÍDO: etiqueta e mensagem */}
      {fase === 'concluido' && !pedido && semDetalhe && (
        <Card className="ring-1 ring-emerald-400/30">
          <p className="flex items-center gap-2 font-display text-lg"><CheckCircle2 className="size-5 text-emerald-300" /> Pedido #{semDetalhe.codigo} registrado</p>
          <p className="mt-1 text-sm text-white/60">Não consegui carregar os detalhes agora. O pedido está salvo: abra a lista de Pedidos para conferir e enviar a mensagem.</p>
        </Card>
      )}
      {fase === 'concluido' && pedido && (
        <div className="flex flex-col gap-4">
          <Card className="ring-1 ring-emerald-400/30">
            <p className="flex items-center gap-2 font-display text-lg"><CheckCircle2 className="size-5 text-emerald-300" /> Pedido #{pedido.codigo} registrado</p>
            <p className="mt-1 text-sm text-white/60">{ROTULO_STATUS[pedido.status]} · recebido {brl(pedido.pago_valor ?? 0)} · {pedido.cliente_nome}</p>
          </Card>

          {pedido.entrega === 'motoboy' ? (
            <Card className="text-sm text-white/70">
              <p className="flex items-center gap-2 font-medium text-white"><MotoIcon className="size-4" /> Motoboy: combinar a entrega</p>
              <p className="mt-1 text-xs text-white/50">Motoboy não gera etiqueta. Quando sair, use "Liberar envio" no pedido.</p>
            </Card>
          ) : (
            <EtiquetaBlock o={pedido} onChanged={recarregarPedido} />
          )}

          {pedido.entrega !== 'motoboy' && (
            <Card>
              <p className="mb-2 flex items-center gap-2 text-sm font-medium"><WhatsAppIcon className="size-4 text-[#25D366]" /> Mensagem de confirmação</p>
              {pedido.rastreio ? (
                <>
                  <p className="mb-2 text-xs text-white/55">Abre o WhatsApp do cliente com o pedido e o rastreio <b className="text-white">{pedido.rastreio}</b>. Você revisa e envia. O sistema registra quem abriu, não o envio.</p>
                  <Button className="w-full !bg-none bg-emerald-500/90 hover:bg-emerald-500" onClick={abrirMensagem}><WhatsAppIcon className="size-5" /> Abrir mensagem no WhatsApp</Button>
                </>
              ) : <p className="text-xs text-white/50">Disponível depois que a etiqueta for gerada e o código de rastreio gravado no pedido.</p>}
            </Card>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button variant="soft" onClick={() => nav(`/painel/pedidos?id=${pedido.id}`)}>Abrir pedido</Button>
            <Button variant="ghost" onClick={novaConsulta}><RotateCcw className="size-4" /> Novo pedido</Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Cabeçalho das etapas 2 e 3: lembra a entrega escolhida */
function ResumoFrete({ opts, opcao, cep, onVoltar, voltarLabel = 'Trocar entrega' }: { opts: ShippingOptions | null; opcao: string; cep: string; onVoltar: () => void; voltarLabel?: string }) {
  const op = opts?.opcoes.find((o) => o.key === opcao)
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/[.04] p-3 text-sm ring-1 ring-white/10">
      <span className="min-w-0">
        <span className="block text-[11px] text-white/45">Entrega · CEP {maskCep(cep)}</span>
        <span className="block truncate">{opcao === 'motoboy' ? (opts?.motoboy?.uber ? `Motoboy · Uber · ${brl(opts.motoboy.uber.valor)}` : 'Motoboy (combinado à parte)') : op ? `${op.servico} · ${op.centro.nome} · ${brl(op.valor)} · até ${diasUteis(op.prazo_dias)}` : '—'}</span>
      </span>
      <button type="button" onClick={onVoltar} className="flex shrink-0 items-center gap-1 text-xs text-cyan-200"><ArrowLeft className="size-3.5" /> {voltarLabel}</button>
    </div>
  )
}
