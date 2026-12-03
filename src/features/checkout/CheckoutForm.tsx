import { curta } from '../../lib/avisoCurto'
import { motion, AnimatePresence } from 'framer-motion'
import { AlertCircle, Check, ChevronRight, CreditCard, Loader2, MapPin, Package, QrCode, UserCheck, UserRound } from 'lucide-react'
import { MotoIcon, WhatsAppIcon } from '../../components/BrandIcons'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { brl, brPhone, diasUteis, digits, maskCep, maskPhone, minutos, phoneOk } from '../../lib/format'
import { precoUnitario, valorDaLinha } from '../../../convex/lib/regras'
import { hasDims } from '../../lib/types'
import { CONFIG_PADRAO } from '../../../convex/lib/configuracoes'
import { fetchViaCep } from '../../lib/geo'
import { orderMessage, waLink } from '../../lib/whatsapp'
import { Button, Card, Field, Input, Select, cx, toast } from '../../components/ui'
import type {
  CartLine, CreatedOrder, CustomerData, CustomerLookup, LinkInfo, PayMethod, Profile, ShippingOptions, ShippingResult,
} from '../../lib/types'

const EMPTY: CustomerData = { nome: '', telefone: '', cep: '', logradouro: '', bairro: '', cidade: '', uf: '', numero: '', complemento: '', referencia: '' }

/** Resumo mostrado na tela de agradecimento (não mostra responsável nem centro). */
export interface ThankYouSummary {
  codigo: string
  itens: { nome: string; qtd: number; preco: number; valor?: number }[]
  produtos: number
  frete: number | null
  prazo: number | null
  total: number
  forma: PayMethod
  parcelas: number
  entrega: 'motoboy' | 'sedex' | 'a_combinar'
  /** Só no link de formulário: com quem o cliente está falando */
  vendedor?: string | null
  /** Só no link de formulário: botão opcional para falar com o vendedor */
  waUrl?: string | null
  /** Primeiro nome do cliente, para a saudação */
  cliente?: string | null
  /** Até quando os produtos ficam reservados */
  reservadoAte?: string | null
}
export interface CheckoutResult { order: CreatedOrder; message: string; waUrl: string; resumo: ThankYouSummary }

interface Props {
  lines: CartLine[]
  mode: 'site' | 'link' | 'caixa'
  link?: LinkInfo
  /** caixa do ADM: escolher em nome de qual vendedor */
  staff?: Profile[]
  me?: Profile | null
  onCreated: (r: CheckoutResult) => void
  /** Painel: CEP digitado no topo do Novo pedido (fica sincronizado com o campo do formulário) */
  cep?: string
  onCepChange?: (cep: string) => void
  /** Painel: a escolha de produtos aparece dentro do fluxo, depois da entrega e do endereço */
  produtos?: ReactNode
  /**
   * Novo pedido do ADM: o formulário só coleta dados do cliente e produtos (o frete já foi escolhido na cotação
   * e o pagamento vem na etapa seguinte). Não cota frete nem cria pedido. Site, link e vendedora não usam.
   */
  adm?: { cepCotado: string; onContinuar: (d: AdmDados) => void }
}

/** Dados coletados pelo formulário no Novo pedido do ADM */
export interface AdmDados {
  cliente: CustomerData
  usar_endereco_salvo: boolean
  items: CartLine[]
  seller_id: string | null
  observacao: string | null
  nome: string
  telefone: string
  totalProdutos: number
}

export function CheckoutForm({ lines, mode, link, staff, me, onCreated, cep: cepFora, onCepChange, produtos, adm }: Props) {
  const { products, settings } = useCatalog()
  const [c, setC] = useState<CustomerData>({ ...EMPTY, cep: digits(cepFora ?? '') })
  // CEP alterado no topo da página → atualiza o formulário
  useEffect(() => {
    if (cepFora === undefined) return
    const d = digits(cepFora)
    setC((s) => (s.cep === d ? s : { ...s, cep: d }))
  }, [cepFora])
  const [lookup, setLookup] = useState<CustomerLookup | null>(null)
  const [usarSalvo, setUsarSalvo] = useState(false)
  const [cepLoading, setCepLoading] = useState(false)
  const [cepErro, setCepErro] = useState<string | null>(null)
  /** endereço que veio do último CEP consultado (para limpar se o CEP mudar) */
  const cepAuto = useRef<{ cep: string; logradouro: string; bairro: string } | null>(null)
  const [shipSite, setShip] = useState<ShippingResult | null>(null)
  const [shipLoading, setShipLoading] = useState(false)
  // Painel (caixa): todas as opções (Sedex/Jadlog de cada centro, motoboy, a combinar) e a escolhida
  const [opts, setOpts] = useState<ShippingOptions | null>(null)
  const [opcao, setOpcao] = useState('')
  const ship: ShippingResult | null = useMemo(() => {
    if (mode !== 'caixa') return shipSite
    if (!opts) return null
    const base = { quote_id: opts.quote_id, centro: null, distancia_km: null, sedex: null }
    if (opts.invalido) return { ...base, quote_id: null, modalidade: 'invalido', mensagem: opts.invalido }
    if (opcao === 'motoboy' && opts.motoboy) return { ...base, modalidade: 'motoboy', centro: opts.motoboy.centro, distancia_km: opts.motoboy.distancia_km, uber: opts.motoboy.uber ?? null }
    const op = opts.opcoes.find((o) => o.key === opcao)
    if (op) return { ...base, modalidade: 'sedex', centro: op.centro, distancia_km: op.distancia_km, sedex: { valor: op.valor, prazo_dias: op.prazo_dias, servico: op.servico, provedor: op.provedor } }
    return { ...base, modalidade: 'a_combinar', motivo: 'Frete a combinar' }
  }, [mode, shipSite, opts, opcao])
  const [forma, setForma] = useState<PayMethod>(link?.forma_pagamento ?? 'pix')
  const [parcelas, setParcelas] = useState(link?.parcelas ?? 1)
  // só no lançamento pelo painel (caixa) escolhe-se o vendedor; no site a atribuição é automática pelo centro
  const [sellerId, setSellerId] = useState<string>(mode === 'caixa' ? me?.id ?? '' : '')
  const [obs, setObs] = useState('')
  const [sending, setSending] = useState(false)

  const up = (k: keyof CustomerData, v: string) => setC((s) => ({ ...s, [k]: v }))

  // ---------- checklist de preenchimento (celular) ----------
  const formRef = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const [summaryVisible, setSummaryVisible] = useState(false)
  const summaryRef = useRef<HTMLDivElement>(null)
  const FIELDS: { key: string; label: string; optional?: boolean; ok: boolean }[] = [
    { key: 'telefone', label: 'Telefone', ok: phoneOk(c.telefone) },
    ...(!usarSalvo ? [
      { key: 'nome', label: 'Nome completo', ok: c.nome.trim().length >= 3 },
      { key: 'cep', label: 'CEP', ok: digits(c.cep).length === 8 && !!c.cidade && !cepErro },
      { key: 'numero', label: 'Número', ok: !!c.numero.trim() },
      ...(c.cidade || digits(c.cep).length === 8 ? [
        { key: 'logradouro', label: 'Rua', ok: !!c.logradouro.trim() },
        { key: 'bairro', label: 'Bairro', ok: !!c.bairro.trim() },
        { key: 'complemento', label: 'Complemento', optional: true, ok: !!c.complemento.trim() },
      ] : []),
      { key: 'referencia', label: 'Ponto de referência', optional: true, ok: !!c.referencia.trim() },
    ] : []),
  ]
  const required = FIELDS.filter((f) => !f.optional)
  const doneCount = required.filter((f) => f.ok).length
  const dadosOk = doneCount === required.length
  const entregaOk = !!ship && ship.modalidade !== 'invalido' && !shipLoading
  const okOf = (k: string) => FIELDS.find((f) => f.key === k)?.ok ?? false

  const inputs = () => Array.from(formRef.current?.querySelectorAll<HTMLInputElement>('[data-ck]') ?? [])
  const focusKey = (k: string) => {
    const el = formRef.current?.querySelector<HTMLInputElement>(`[data-ck="${k}"]`)
    el?.focus({ preventScroll: true }); if (el) setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)
  }
  const go = (dir: 1 | -1) => {
    const list = inputs(), i = list.findIndex((el) => el.dataset.ck === focused)
    const next = list[i + dir]
    if (next) focusKey(next.dataset.ck!)
    else { (document.activeElement as HTMLElement | null)?.blur(); setFocused(null); document.getElementById('ck-entrega')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
  }
  const ck = (key: string) => ({
    'data-ck': key,
    enterKeyHint: 'next' as const,
    onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
      setFocused(key)
      const el = e.currentTarget
      setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 280) // depois do teclado abrir
    },
    // saiu do campo sem ir para outro campo do checklist: fecha a barra
    onBlur: () => setTimeout(() => { if (!(document.activeElement as HTMLElement | null)?.dataset?.ck) setFocused(null) }, 120),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); go(1) } },
    // "Próximo" aparece logo abaixo do campo em edição, no fluxo da página (sem barra flutuante: no iPhone ela tremia com o teclado)
    bar: focused === key ? renderBar(key) : null,
  })

  function renderBar(key: string) {
    const f = FIELDS.find((x) => x.key === key)
    if (!f) return null
    // tudo obrigatório preenchido: não precisa mais guiar campo a campo (sobra só o "Finalizar pedido")
    if (required.length > 0 && doneCount >= required.length) return null
    const list = inputs()
    const last = !list[list.findIndex((el) => el.dataset.ck === key) + 1]
    const segura = (e: React.SyntheticEvent) => e.preventDefault() // não tira o foco do campo (teclado continua aberto)
    return (
      <div className="mt-2 flex items-center gap-2" onMouseDown={segura} onPointerDown={segura}>
        <div className="min-w-0 flex-1">
          <div className="h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-300 transition-[width]" style={{ width: `${(doneCount / Math.max(1, required.length)) * 100}%` }} />
          </div>
          <div className="mt-1 truncate text-[11px] text-white/50">{doneCount}/{required.length} ok</div>
        </div>
        <button type="button" onClick={() => go(1)}
          className={cx('flex h-9 shrink-0 items-center gap-1 rounded-lg px-3 text-sm font-semibold', f.ok || f.optional ? 'btn-neon' : 'bg-white/10 text-white/80 ring-1 ring-white/15')}>
          {last ? 'Pronto' : f.optional && !f.ok ? 'Pular' : 'Próximo'} {!last && <ChevronRight className="size-4" />}
        </button>
      </div>
    )
  }

  // teclado aberto: some o cabeçalho do site (mais espaço para os campos)
  useEffect(() => {
    const root = document.documentElement
    if (focused) root.dataset.kb = '1'; else delete root.dataset.kb
    return () => { delete root.dataset.kb }
  }, [focused])
  // o resumo final está na tela? (para mostrar ou não a barra compacta de finalizar)
  useEffect(() => {
    const el = summaryRef.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setSummaryVisible(e.isIntersecting), { threshold: 0.2 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  const rows = lines.map((l) => ({ ...l, p: products.find((p) => p.id === l.product_id)! })).filter((r) => r.p)
  const totalProdutos = rows.reduce((s, r) => s + valorDaLinha(r.p, r.qtd), 0)
  const sedex = ship?.modalidade === 'sedex' ? ship.sedex : null
  // motoboy com preço da Uber (com margem): entra no total como o Sedex
  const moto = ship?.modalidade === 'motoboy' && ship.uber ? ship.uber : null
  const total = totalProdutos + (sedex?.valor ?? moto?.valor ?? 0)
  const payLocked = !!link?.forma_pagamento

  // telefone identifica o cliente
  useEffect(() => {
    const d = brPhone(c.telefone)
    if (!phoneOk(d)) { setLookup(null); setUsarSalvo(false); return }
    let alive = true   // telefone editado enquanto a consulta anterior voltava: a resposta velha não vale
    const t = setTimeout(async () => {
      try {
        const r = await api.lookupCustomer(d)
        if (!alive) return
        setLookup(r)
        setUsarSalvo(r.found)
      } catch { /* ignora */ }
    }, 400)
    return () => { alive = false; clearTimeout(t) }
  }, [c.telefone])

  // CEP => endereço (ViaCEP)
  useEffect(() => {
    const d = digits(c.cep)
    setCepErro(null)
    if (usarSalvo) return
    if (d.length > 0 && d.length < 8) return
    if (d.length !== 8) return
    // CEP novo: o endereço preenchido pelo CEP anterior não vale mais
    const anterior = cepAuto.current
    if (anterior && anterior.cep !== d) {
      setC((s) => ({ ...s, cidade: '', uf: '',
        logradouro: s.logradouro === anterior.logradouro ? '' : s.logradouro,
        bairro: s.bairro === anterior.bairro ? '' : s.bairro }))
      cepAuto.current = null
    }
    let alive = true
    setCepLoading(true)
    fetchViaCep(d).then((r) => {
      if (!alive) return
      setCepLoading(false)
      if (!r) { setCepErro('Não encontramos esse CEP. Confira os números e tente de novo.'); return }
      cepAuto.current = { cep: d, logradouro: r.logradouro, bairro: r.bairro }
      setC((s) => ({ ...s, logradouro: r.logradouro || s.logradouro, bairro: r.bairro || s.bairro, cidade: r.localidade, uf: r.uf }))
      // CEP achado: pula direto para o número
      const cepEl = document.querySelector<HTMLInputElement>('[data-ck="cep"]')
      if (cepEl && document.activeElement === cepEl) setTimeout(() => {
        const n = document.querySelector<HTMLInputElement>('[data-ck="numero"]')
        if (n && !n.value) { n.focus({ preventScroll: true }); n.scrollIntoView({ block: 'center', behavior: 'smooth' }) }
      }, 150)
    })
    return () => { alive = false; setCepLoading(false) }
  }, [c.cep, usarSalvo])

  // CEP + carrinho => cotação no servidor (motoboy, Sedex ou a combinar)
  const destCep = digits(usarSalvo ? lookup?.cep ?? '' : c.cep)
  const destCity = usarSalvo ? lookup?.cidade ?? '' : c.cidade
  // visitante com endereço salvo: o servidor não manda o CEP; o frete é cotado no servidor pelo telefone
  const salvoSemCep = usarSalvo && !!lookup?.found && !lookup.cep
  const cartKey = lines.map((l) => `${l.product_id}:${l.qtd}`).join(',')
  // a cotação vale 2 h no servidor; passou disso, o pedido entraria com "frete a combinar" sem aviso
  const cotadoEm = useRef(0)
  const [refazerCotacao, setRefazerCotacao] = useState(0)
  // Painel: antes de escolher os produtos, as opções já aparecem com valores estimados para 1 unidade
  // de um produto do catálogo (o cálculo precisa de peso e medidas). Ao escolher os produtos, recalcula.
  const produtoReferencia = mode === 'caixa' && !lines.length
    ? products.find((p) => p.ativo && hasDims(p) && p.estoque > 0) ?? products.find((p) => p.ativo && hasDims(p)) ?? null
    : null
  const [estimado, setEstimado] = useState(false)
  const escolhaManual = useRef(false)
  const escolherOpcao = (k: string) => { escolhaManual.current = true; setOpcao(k) }
  useEffect(() => {
    setShip(null); setOpts(null)
    if (adm) return   // Novo pedido do ADM: o frete já foi cotado e escolhido antes
    if ((destCep.length !== 8 && !salvoSemCep) || cepErro || (!usarSalvo && !destCity)) return
    const itensCotacao = lines.length ? lines : produtoReferencia ? [{ product_id: produtoReferencia.id, qtd: 1 }] : []
    if (!itensCotacao.length) return
    let alive = true
    setShipLoading(true)
    if (mode === 'caixa') {
      // painel: já deixa marcado o motoboy (se no raio) ou a opção mais barata; quem lança pode trocar.
      // Se a pessoa já escolheu uma opção e ela continua existindo depois do recálculo, mantém a escolha.
      api.quoteShippingOptions(destCep, itensCotacao).then((r) => {
        if (!alive) return
        cotadoEm.current = Date.now()
        setEstimado(!lines.length)
        setOpts(r)
        const padrao = r.motoboy ? 'motoboy' : r.opcoes[0]?.key ?? 'a_combinar'
        setOpcao((atual) => escolhaManual.current && (atual === 'a_combinar' || (atual === 'motoboy' && !!r.motoboy) || r.opcoes.some((o) => o.key === atual)) ? atual : padrao)
      }).finally(() => { if (alive) setShipLoading(false) })
    } else {
      api.quoteShipping(destCep, lines, salvoSemCep ? brPhone(c.telefone) : undefined).then((r) => { if (alive) { cotadoEm.current = Date.now(); setShip(r) } }).finally(() => { if (alive) setShipLoading(false) })
    }
    // ao trocar CEP/carrinho no meio da cotação, a anterior é descartada e o "Calculando…" não fica preso
    return () => { alive = false; setShipLoading(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destCep, destCity, cepErro, usarSalvo, salvoSemCep, cartKey, refazerCotacao, produtoReferencia?.id])
  // Preço do motoboy pela Uber muda o tempo todo: a cotação vale poucos minutos (expira_em). Recota sozinho 1 min antes
  // de vencer (só com a aba visível; ao voltar para a aba, recota se já venceu). Se o preço SUBIR, avisa e pede um novo toque.
  const precoMoto = mode === 'caixa' ? opts?.motoboy?.uber ?? null : shipSite?.modalidade === 'motoboy' ? shipSite.uber ?? null : null
  const venceMoto = precoMoto ? Date.parse(precoMoto.expira_em) : 0
  useEffect(() => {
    if (!venceMoto || adm) return
    const recotar = () => { if (document.visibilityState === 'visible') setRefazerCotacao((n) => n + 1) }
    const t = setTimeout(recotar, Math.max(0, venceMoto - Date.now() - 60_000))
    const aoVoltar = () => { if (document.visibilityState === 'visible' && Date.now() > venceMoto - 60_000) recotar() }
    document.addEventListener('visibilitychange', aoVoltar)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', aoVoltar) }
  }, [venceMoto, adm])
  const motoVisto = useRef<number | null>(null)   // último preço do motoboy que a pessoa viu
  const [motoSubiu, setMotoSubiu] = useState<{ antes: number; depois: number } | null>(null)
  const motoChave = useRef('')
  useEffect(() => {
    // outro CEP/carrinho: começa do zero (não é "aumento")
    const chave = `${destCep}|${cartKey}`
    if (motoChave.current !== chave) { motoChave.current = chave; motoVisto.current = null; setMotoSubiu(null) }
    const v = precoMoto?.valor ?? null
    if (v == null) return   // recalculando (a cotação some por um instante): mantém o último preço visto
    if (motoVisto.current != null && v - motoVisto.current > 0.009) setMotoSubiu({ antes: motoVisto.current, depois: v })
    else if (motoVisto.current != null && v < motoVisto.current) setMotoSubiu(null)
    motoVisto.current = v
  }, [precoMoto?.valor, destCep, cartKey])
  /** opção que a tela marca sozinha (e leva a etiqueta "recomendado") */
  const recomendada = opts ? (opts.motoboy ? 'motoboy' : opts.opcoes[0]?.key ?? null) : null
  const sellerName = useMemo(() => {
    if (link) return link.seller_nome ?? null
    if (mode === 'caixa') return staff?.find((s) => s.id === sellerId)?.nome ?? me?.nome ?? null
    return null
  }, [link, mode, staff, sellerId, me])

  /** Primeiro problema que impede finalizar, com o campo a mostrar ao cliente. */
  function validate(): { msg: string; key?: string } | null {
    if (!rows.length) return { msg: 'Escolha pelo menos um produto.' }
    if (!phoneOk(c.telefone)) return { msg: 'Confira o telefone: DDD + número (celular começa com 9).', key: 'telefone' }
    if (!usarSalvo) {
      if (c.nome.trim().length < 3) return { msg: 'Informe seu nome completo.', key: 'nome' }
      if (digits(c.cep).length !== 8) return { msg: 'Informe o CEP com 8 números.', key: 'cep' }
      if (cepErro) return { msg: cepErro, key: 'cep' }
      if (cepLoading) return { msg: 'Aguarde um instante: buscando o endereço do CEP.' }
      if (!c.logradouro.trim()) return { msg: 'Informe o nome da rua.', key: 'logradouro' }
      if (!c.numero.trim()) return { msg: 'Informe o número da casa (ou "s/n").', key: 'numero' }
      if (!c.bairro.trim()) return { msg: 'Informe o bairro.', key: 'bairro' }
    }
    if (adm) {
      if (digits(destCep) !== digits(adm.cepCotado)) return { msg: `O CEP do endereço (${maskCep(destCep)}) é diferente do CEP cotado (${maskCep(adm.cepCotado)}). Volte à cotação ou corrija o CEP.`, key: usarSalvo ? undefined : 'cep' }
      return null
    }
    if (shipLoading) return { msg: 'Aguarde um instante: calculando o frete.' }
    if (ship?.modalidade === 'invalido') return { msg: ship.mensagem ?? 'CEP inválido. Confira os números.', key: usarSalvo ? undefined : 'cep' }
    if (!ship) return { msg: 'Informe o CEP para calcular o frete.', key: usarSalvo ? undefined : 'cep' }
    return null
  }
  const [submitErr, setSubmitErr] = useState<string | null>(null)
  useEffect(() => { setSubmitErr(null) }, [c, usarSalvo, ship, forma, cartKey])
  const pendente = validate()

  async function submit() {
    const err = validate()
    if (err) {
      setSubmitErr(err.msg)
      if (err.key) focusKey(err.key)
      else document.getElementById('ck-entrega')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    // preço do motoboy vencido (aba ficou em segundo plano): recota antes de lançar
    if (moto && venceMoto && Date.now() > venceMoto - 60_000) {
      setRefazerCotacao((n) => n + 1)
      setSubmitErr('Atualizamos o preço do motoboy agora. Confira o valor e toque de novo para finalizar.')
      document.getElementById('ck-entrega')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    // o preço do motoboy subiu desde que a pessoa viu: o aviso já está na tela; este toque confirma
    if (motoSubiu) {
      if (!submitErr) {
        setSubmitErr(`O valor do motoboy foi atualizado: ${brl(motoSubiu.antes)} → ${brl(motoSubiu.depois)}. Toque de novo para finalizar com o novo valor.`)
        return
      }
      setMotoSubiu(null)
    }
    // cotação com mais de 1h50: refaz antes de lançar (no servidor ela vence em 2 h)
    if (ship && ship.modalidade !== 'a_combinar' && cotadoEm.current && Date.now() - cotadoEm.current > 110 * 60_000) {
      setRefazerCotacao((n) => n + 1)
      setSubmitErr('O frete foi calculado há mais de 2 horas e foi recalculado agora. Confira o valor e toque de novo para finalizar.')
      document.getElementById('ck-entrega')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    setSubmitErr(null)
    setSending(true)
    try {
      const order = await api.createOrder({
        items: rows.map((r) => ({ product_id: r.product_id, qtd: r.qtd })),
        cliente: { ...c, telefone: brPhone(c.telefone), cep: digits(c.cep) },
        usar_endereco_salvo: usarSalvo,
        forma_pagamento: forma,
        parcelas: forma === 'pix' ? 1 : parcelas,
        seller_id: mode === 'link' ? link!.seller_id! : mode === 'caixa' && sellerId ? sellerId : null,
        frete_cotacao_id: ship?.quote_id ?? null,
        frete_opcao: mode === 'caixa' ? opcao || 'a_combinar' : null,
        link_token: link?.token ?? null,
        canal: mode === 'caixa' ? 'vendedor' : mode,
        observacao: obs || null,
      })
      // o servidor decide a entrega final (cotação vencida/diferente vira "a combinar")
      const entrega = order.entrega ?? (ship?.modalidade === 'invalido' ? 'a_combinar' : ship?.modalidade ?? 'a_combinar')
      // painel: o servidor não aplicou o frete escolhido (ex.: cotação vencida) → avisa quem lançou
      if (mode === 'caixa' && entrega === 'a_combinar' && ship && ship.modalidade !== 'a_combinar') {
        toast.err(new Error('Atenção: o frete escolhido não foi aplicado e o pedido ficou com frete a combinar. Ajuste no pedido.'))
      }
      const centro = ship?.centro ? `${ship.centro.nome}${ship.centro.cidade ? ` — ${ship.centro.cidade}/${ship.centro.uf}` : ''}` : null
      const message = orderMessage({
        codigo: order.codigo,
        itens: rows.map((r) => ({ nome: r.p.nome, qtd: r.qtd, preco: precoUnitario(r.p, r.qtd), valor: valorDaLinha(r.p, r.qtd) })),
        total: order.total,
        totalProdutos: order.subtotal ?? totalProdutos,
        cliente: { ...c, nome: usarSalvo ? lookup?.nome ?? c.nome : c.nome },
        enderecoSalvo: usarSalvo ? lookup?.endereco : null,
        forma: order.forma_pagamento, parcelas: order.parcelas,
        vendedor: sellerName, entrega, km: entrega === 'motoboy' ? ship?.distancia_km ?? null : null,
        sedex: entrega === 'sedex' ? sedex : null, centro,
        motoboyValor: entrega === 'motoboy' ? order.frete_valor ?? null : null,
        reservadoAte: order.reservado_ate,
      })
      // caixa: mensagem para o cliente; link: botão opcional para o vendedor; site: a equipe entra em contato (sem WhatsApp)
      const target = mode === 'caixa' ? c.telefone : link ? link.seller_whatsapp || settings?.whatsapp_loja || '' : ''
      const waUrl = target ? waLink(target, message) : ''
      const resumo: ThankYouSummary = {
        codigo: order.codigo,
        itens: rows.map((r) => ({ nome: r.p.nome, qtd: r.qtd, preco: precoUnitario(r.p, r.qtd), valor: valorDaLinha(r.p, r.qtd) })),
        produtos: order.subtotal ?? totalProdutos,
        frete: entrega === 'sedex' ? order.frete_valor ?? sedex?.valor ?? null : entrega === 'motoboy' ? order.frete_valor ?? null : null,
        prazo: entrega === 'sedex' ? order.frete_prazo_dias ?? sedex?.prazo_dias ?? null : null,
        total: order.total,
        forma: order.forma_pagamento, parcelas: order.parcelas, entrega,
        vendedor: link ? link.seller_nome ?? null : null,
        waUrl: link ? waUrl : null,
        cliente: ((order as any).cliente?.nome ?? (usarSalvo ? lookup?.nome : c.nome) ?? '').trim().split(' ')[0] || null,
        reservadoAte: order.reservado_ate ?? null,
      }
      onCreated({ order, message, waUrl, resumo })
    } catch (e) {
      // mensagem do servidor em português claro, fixa perto do botão (o aviso de cima some sozinho)
      const raw = String((e as any)?.message ?? e)
      const msg = raw.startsWith('ESTOQUE_INSUFICIENTE')
        ? `Acabou o estoque de ${raw.split(':')[1]?.split('(')[0]?.trim() || 'um produto'} enquanto você finalizava. Ajuste a quantidade ou fale com a loja.`
        : /failed to fetch|network|load failed/i.test(raw) ? 'Sem conexão com a internet. Confira o sinal e toque em Finalizar de novo.'
        : raw.replace(/^Error:\s*/, '')
      setSubmitErr(msg)
      toast.err(msg)
    } finally {
      setSending(false)
    }
  }

  const maxParc = settings?.max_parcelas ?? CONFIG_PADRAO.max_parcelas

  const pagamentoOk = !!forma
  const etapaDados = { label: 'Dados', ok: dadosOk, target: 'ck-dados' }
  const etapaEntrega = { label: 'Entrega', ok: entregaOk, target: 'ck-entrega' }
  const etapas = [
    ...(mode === 'caixa' ? [etapaEntrega, etapaDados] : [etapaDados, etapaEntrega]),
    { label: 'Pagamento', ok: pagamentoOk && dadosOk && entregaOk, target: 'ck-pagamento' },
  ]

  // seção de dados/endereço: no site vem primeiro; no painel (caixa) vem depois da entrega
  const secaoDados = (
      <Section n={mode === 'caixa' ? 2 : 1} id="ck-dados" icon={<UserRound className="size-4" />} title="Seus dados"
        right={<span className="text-[11px] text-white/45">{doneCount}/{required.length}</span>}>
        <Field label="Telefone (WhatsApp)"
          hint={brPhone(c.telefone).length >= 10 && !phoneOk(c.telefone)
            ? <span className="text-amber-300">Celular tem 11 números e começa com 9 depois do DDD.</span>
            : 'É por ele que confirmamos seu pedido.'}>
          <CkInput ok={okOf('telefone')} {...ck('telefone')} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(11) 99999-9999" value={maskPhone(c.telefone)} onChange={(e) => up('telefone', brPhone(e.target.value))} />
        </Field>
        <AnimatePresence>
          {lookup?.found && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
              className="mt-3 overflow-hidden rounded-xl bg-cyan-400/10 p-3 ring-1 ring-cyan-400/30">
              <p className="flex items-center gap-2 text-sm font-medium text-cyan-100"><UserCheck className="size-4" /> Olá de novo, {lookup.nome}!</p>
              <p className="mt-1 text-xs text-cyan-100/70">{lookup.endereco}</p>
              <div className="mt-2 flex gap-2">
                <button onClick={() => setUsarSalvo(true)} className={cx('rounded-lg px-3 py-1.5 text-xs ring-1', usarSalvo ? 'bg-cyan-400/30 ring-cyan-300' : 'ring-white/20')}>Usar este endereço</button>
                <button onClick={() => setUsarSalvo(false)} className={cx('rounded-lg px-3 py-1.5 text-xs ring-1', !usarSalvo ? 'bg-cyan-400/30 ring-cyan-300' : 'ring-white/20')}>Informar outro</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {!usarSalvo && (
          <div className="mt-3 grid grid-cols-6 gap-3">
            <Field label="Nome completo" className="col-span-6">
              <CkInput ok={okOf('nome')} {...ck('nome')} autoComplete="name" autoCapitalize="words" value={c.nome} onChange={(e) => up('nome', e.target.value)} />
            </Field>
            <Field label="CEP" className="col-span-3" hint={cepLoading ? 'Buscando endereço…' : <a className="underline" href="https://buscacepinter.correios.com.br/" target="_blank" rel="noreferrer">Não sei meu CEP</a>}>
              <CkInput ok={okOf('cep')} {...ck('cep')} inputMode="numeric" autoComplete="postal-code" value={maskCep(c.cep)} onChange={(e) => { const d = digits(e.target.value); up('cep', d); onCepChange?.(d) }} />
            </Field>
            <Field label="Número" className="col-span-3">
              <CkInput ok={okOf('numero')} {...ck('numero')} inputMode="numeric" value={c.numero} onChange={(e) => up('numero', e.target.value)} />
            </Field>
            {(c.cidade || digits(c.cep).length === 8) && (
              <>
                <Field label="Rua" className="col-span-6"><CkInput ok={okOf('logradouro')} {...ck('logradouro')} value={c.logradouro} onChange={(e) => up('logradouro', e.target.value)} /></Field>
                <Field label="Bairro" className="col-span-6 sm:col-span-3"><CkInput ok={okOf('bairro')} {...ck('bairro')} value={c.bairro} onChange={(e) => up('bairro', e.target.value)} /></Field>
                <Field label="Cidade / UF" className="col-span-6 sm:col-span-3"><Input value={c.cidade ? `${c.cidade}/${c.uf}` : ''} readOnly tabIndex={-1} placeholder="pelo CEP" /></Field>
                <Field label="Complemento (opcional)" className="col-span-6"><CkInput ok={okOf('complemento')} {...ck('complemento')} value={c.complemento} placeholder="Apto, bloco…" onChange={(e) => up('complemento', e.target.value)} /></Field>
              </>
            )}
            <Field label="Ponto de referência (opcional)" className="col-span-6">
              <CkInput ok={okOf('referencia')} {...ck('referencia')} enterKeyHint="done" value={c.referencia} placeholder="Ex.: em frente à padaria" onChange={(e) => up('referencia', e.target.value)} />
            </Field>
          </div>
        )}
      </Section>
  )

  // ---------- Novo pedido do ADM: só dados do cliente e produtos ----------
  if (adm) {
    const continuar = () => {
      const err = validate()
      if (err) { setSubmitErr(err.msg); if (err.key) focusKey(err.key); return }
      setSubmitErr(null)
      adm.onContinuar({
        cliente: { ...c, telefone: brPhone(c.telefone), cep: digits(c.cep) },
        usar_endereco_salvo: usarSalvo,
        items: rows.map((r) => ({ product_id: r.product_id, qtd: r.qtd })),
        seller_id: sellerId || null,
        observacao: obs || null,
        nome: usarSalvo ? lookup?.nome ?? c.nome : c.nome,
        telefone: brPhone(c.telefone),
        totalProdutos,
      })
    }
    return (
      <div ref={formRef} className="flex flex-col gap-4">
        {secaoDados}
        {produtos}
        {staff && staff.length > 0 && (
          <Section n={3} icon={<UserCheck className="size-4" />} title="Venda de qual vendedor?">
            <Select value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
              {staff.filter((s) => s.ativo && !s.removido_em).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </Select>
          </Section>
        )}
        <Field label="Observação (opcional)"><Input value={obs} onChange={(e) => setObs(e.target.value)} /></Field>
        {submitErr && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-100 ring-1 ring-rose-400/40">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {submitErr}
          </p>
        )}
        <Button size="lg" className="w-full" onClick={continuar}>
          Continuar para o pagamento <ChevronRight className="size-4" />
        </Button>
      </div>
    )
  }

  return (
    <div ref={formRef} className="flex flex-col gap-4">
      {/* progresso das etapas */}
      <div className="glass flex items-center gap-1 rounded-2xl p-1.5">
        {etapas.map((e, i) => (
          <button key={e.label} type="button" onClick={() => document.getElementById(e.target)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
            className={cx('flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-xs font-medium transition',
              e.ok ? 'bg-emerald-400/15 text-emerald-200' : 'text-white/60')}>
            <span className={cx('grid size-5 place-items-center rounded-full text-[10px] font-bold', e.ok ? 'bg-emerald-400 text-ink' : 'bg-white/10 text-white/70')}>
              {e.ok ? <Check className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            {e.label}
          </button>
        ))}
      </div>

      {mode !== 'caixa' && secaoDados}

      <Section n={mode === 'caixa' ? 1 : 2} id="ck-entrega" icon={<MapPin className="size-4" />} title="Entrega">
        {cepErro && (
          <p className="flex items-center gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200 ring-1 ring-rose-400/30"><AlertCircle className="size-4 shrink-0" /> {cepErro}</p>
        )}
        {!cepErro && !ship && !shipLoading && (
          <p className="text-sm text-white/50">
            {mode === 'caixa' && digits(c.cep).length === 8 && !lines.length
              ? 'Escolha os produtos (mais abaixo) para ver as opções de cada centro com valor e prazo.'
              : 'Informe o CEP para calcular o frete.'}
          </p>
        )}
        {shipLoading && <p className="flex items-center gap-2 text-sm text-white/60"><Loader2 className="size-4 animate-spin" /> Calculando o frete…</p>}
        {!shipLoading && ship?.modalidade === 'invalido' && (
          <p className="flex items-center gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200 ring-1 ring-rose-400/30"><AlertCircle className="size-4 shrink-0" /> {ship.mensagem}</p>
        )}
        {mode === 'caixa' && !shipLoading && opts && !opts.invalido && (
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Opções de entrega">
            {estimado && (
              <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-100 ring-1 ring-amber-400/30">
                Valores estimados para 1 unidade. Ao escolher os produtos (mais abaixo), o frete é recalculado com o pedido real.
              </p>
            )}
            {opts.motoboy && (
              <OpcaoFrete ativa={opcao === 'motoboy'} onClick={() => escolherOpcao('motoboy')} icon={<MotoIcon className="size-6 text-emerald-300" />}
                titulo={<>Motoboy{recomendada === 'motoboy' && <Recomendado />}</>} rotulo="Motoboy"
                sub={`Centro ${opts.motoboy.centro.nome} · ~${opts.motoboy.distancia_km} km${opts.motoboy.uber ? ` · Uber ~${minutos(opts.motoboy.uber.prazo_min)}` : ''}`}
                valor={opts.motoboy.uber ? brl(opts.motoboy.uber.valor) : 'a combinar'} />
            )}
            {opts.opcoes.map((o) => (
              <OpcaoFrete key={o.key} ativa={opcao === o.key} onClick={() => escolherOpcao(o.key)} rotulo={`${o.servico} ${o.centro.nome}`}
                icon={<Package className={cx('size-6', o.servico === 'Jadlog' ? 'text-amber-300' : 'text-fuchsia-300')} />}
                titulo={<>{o.servico} <span className="font-normal text-white/60">· {o.centro.nome}</span>{recomendada === o.key && <Recomendado />}</>}
                sub={`Até ${diasUteis(o.prazo_dias)}${o.centro.cidade ? ` · sai de ${o.centro.cidade}/${o.centro.uf}` : ''}`}
                valor={brl(o.valor)} />
            ))}
            <OpcaoFrete ativa={opcao === 'a_combinar'} onClick={() => escolherOpcao('a_combinar')} icon={<WhatsAppIcon className="size-6 text-[#25D366]" />}
              titulo="A combinar" rotulo="A combinar" sub="O valor da entrega é acertado na conversa" valor="—" />
            {opts.erros.length > 0 && (
              <p className="text-[11px] text-white/45">Não cotado: {opts.erros.map((e) => `${e.centro} (${e.erro.length > 60 ? e.erro.slice(0, 60) + '…' : e.erro})`).join(' · ')}</p>
            )}
          </div>
        )}
        {mode !== 'caixa' && !shipLoading && ship?.modalidade === 'motoboy' && (
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex items-center gap-3 rounded-xl bg-emerald-400/10 p-4 ring-1 ring-emerald-400/30">
            <MotoIcon className="size-8 shrink-0 text-emerald-300" />
            <div>
              <p className="font-semibold text-emerald-100">Motoboy disponível na sua região</p>
              <p className="text-xs text-emerald-100/60">{moto
                ? `Chega em cerca de ${minutos(moto.prazo_min)} após a saída. O preço da entrega muda ao longo do dia; atualizamos sozinhos.`
                : 'O valor da entrega é combinado no WhatsApp.'}</p>
            </div>
            {moto && <span className="ml-auto font-display text-lg">{brl(moto.valor)}</span>}
          </motion.div>
        )}
        {mode !== 'caixa' && !shipLoading && ship?.modalidade === 'sedex' && sedex && (
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex items-center gap-3 rounded-xl bg-fuchsia-500/10 p-4 ring-1 ring-fuchsia-400/40">
            <Package className="size-8 shrink-0 text-fuchsia-300" />
            <div className="flex-1">
              <p className="font-semibold text-fuchsia-100">Sedex</p>
              <p className="text-xs text-fuchsia-100/60">Chega em até {diasUteis(sedex.prazo_dias)} após o envio.</p>
            </div>
            <span className="font-display text-lg">{brl(sedex.valor)}</span>
          </motion.div>
        )}
        {mode !== 'caixa' && !shipLoading && ship?.modalidade === 'a_combinar' && (
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex items-center gap-3 rounded-xl bg-emerald-400/10 p-4 ring-1 ring-emerald-400/30">
            <WhatsAppIcon className="size-8 shrink-0 text-[#25D366]" />
            <div>
              <p className="font-semibold text-cyan-100">Frete a combinar pelo WhatsApp</p>
              <p className="text-xs text-cyan-100/60">Você pode concluir o pedido normalmente. O valor da entrega é confirmado na conversa.</p>
            </div>
          </motion.div>
        )}
      </Section>

      {/* painel: depois da entrega vêm os dados/endereço do cliente e então os produtos */}
      {mode === 'caixa' && secaoDados}
      {mode === 'caixa' && produtos}

      <Section n={3} id="ck-pagamento" icon={<CreditCard className="size-4" />} title="Pagamento">
        <div className="grid grid-cols-2 gap-3">
          <PayOption active={forma === 'pix'} disabled={payLocked && forma !== 'pix'} onClick={() => setForma('pix')} icon={<QrCode className="size-6" />} label="Pix" />
          <PayOption active={forma === 'credito'} disabled={payLocked && forma !== 'credito'} onClick={() => setForma('credito')} icon={<CreditCard className="size-6" />} label="Crédito" />
        </div>
        {forma === 'credito' && (
          <div className="mt-3">
            <Field label="Parcelas" hint="As taxas da maquininha ficam por conta do comprador e são informadas no WhatsApp.">
              <Select value={parcelas} disabled={payLocked && !!link?.parcelas} onChange={(e) => setParcelas(Number(e.target.value))}>
                {Array.from({ length: maxParc }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}x {n === 1 ? '(à vista no crédito)' : '+ taxas'}</option>)}
              </Select>
            </Field>
          </div>
        )}
        <p className="mt-3 text-xs text-white/40">Nenhum pagamento é feito no site. Nossa equipe confirma o pedido e o pagamento com você pelo WhatsApp.</p>
      </Section>

      {mode === 'caixa' && staff && staff.length > 0 && (
        <Section n={4} icon={<UserCheck className="size-4" />} title="Venda de qual vendedor?">
          <Select value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
            {staff.filter((s) => s.ativo && !s.removido_em).map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </Select>
        </Section>
      )}
      {mode === 'link' && link && (
        <Card className="text-sm">Atendimento: <b>{link.seller_nome}</b></Card>
      )}
      {mode === 'caixa' && (
        <Field label="Observação (opcional)"><Input value={obs} onChange={(e) => setObs(e.target.value)} /></Field>
      )}

      {/* resumo final (não fica mais fixo na tela: liberava pouco espaço com o teclado aberto) */}
      <div ref={summaryRef}>
      <Card className="border-cyan-400/20">
        <div className="mb-3 space-y-1 text-sm">
          {rows.map((r) => (
            <div key={r.product_id} className="flex justify-between text-white/70"><span>{r.qtd}x {r.p.nome}</span><span>{brl(valorDaLinha(r.p, r.qtd))}</span></div>
          ))}
          {sedex && <div className="flex justify-between text-white/70"><span>Frete {sedex.servico}{mode === 'caixa' && ship?.centro ? ` · ${ship.centro.nome}` : ''}</span><span>{brl(sedex.valor)}</span></div>}
          {moto && <div className="flex justify-between text-white/70"><span>Frete motoboy</span><span>{brl(moto.valor)}</span></div>}
          <div className="flex justify-between pt-2 text-base font-semibold"><span>Total</span><span className="font-display">{brl(total)}</span></div>
          {motoSubiu && <div className="text-xs text-amber-200">O valor do motoboy foi atualizado: {brl(motoSubiu.antes)} → {brl(motoSubiu.depois)}</div>}
          {ship && ship.modalidade !== 'sedex' && ship.modalidade !== 'invalido' && !moto && (
            <div className="text-xs text-white/40">+ frete a combinar pelo WhatsApp</div>
          )}
        </div>
        <AnimatePresence>
          {submitErr && (
            <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              className="mb-3 flex items-start gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-100 ring-1 ring-rose-400/40">
              <AlertCircle className="mt-0.5 size-4 shrink-0" /> {submitErr}
            </motion.p>
          )}
        </AnimatePresence>
        <Button size="lg" className="w-full shine" loading={sending} onClick={submit}>
          {mode === 'caixa' ? 'Lançar pedido' : 'Finalizar pedido'}
        </Button>
        {mode !== 'caixa' && <p className="mt-2 text-center text-[11px] text-white/40">Os produtos ficam reservados por {settings?.reserva_horas ?? CONFIG_PADRAO.reserva_horas} horas de atendimento enquanto confirmamos o pagamento.</p>}
      </Card>
      </div>

      {/* barra compacta de finalizar (celular), some com o teclado aberto e quando o resumo já está na tela */}
      {!focused && !summaryVisible && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#120818] px-4 pt-3 sm:hidden safe-bottom">
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className={cx('truncate text-[11px]', submitErr ? 'text-rose-300' : pendente ? 'text-amber-200/80' : 'text-emerald-300')}>
                {submitErr ?? (pendente ? curta(pendente.msg) : 'Tudo pronto ✓')}
              </div>
              <div className="font-display text-lg leading-tight">{brl(total)}</div>
            </div>
            <Button className="shrink-0" loading={sending} onClick={submit}>
              {!pendente ? (mode === 'caixa' ? 'Lançar pedido' : 'Finalizar') : 'Continuar'}
            </Button>
          </div>
        </div>
      )}

    </div>
  )
}

/** Campo com ✓ verde quando está preenchido certo; `bar` = "Próximo" logo abaixo enquanto o campo está em edição. */
function CkInput({ ok, className, bar, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { ok: boolean; 'data-ck'?: string; bar?: ReactNode }) {
  return (
    <div>
      <div className="relative">
        <Input {...p} className={cx('pr-10 scroll-mt-28 scroll-mb-40', ok && 'ring-emerald-400/40', className)} />
        <AnimatePresence>
          {ok && (
            <motion.span initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }}
              className="pointer-events-none absolute right-3 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-full bg-emerald-400 text-ink">
              <Check className="size-3.5" strokeWidth={3} />
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      {bar}
    </div>
  )
}

function Section({ n, id, icon, title, right, children }: { n: number; id?: string; icon: ReactNode; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <motion.div id={id} className="scroll-mt-24" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: n * 0.05 }}>
      <Card>
        <h2 className="mb-3 flex items-center gap-2 font-display text-sm tracking-wider text-white/80">
          <span className="grid size-6 place-items-center rounded-full bg-cyan-400/15 text-cyan-300">{icon}</span> {title}
          {right && <span className="ml-auto">{right}</span>}
        </h2>
        {children}
      </Card>
    </motion.div>
  )
}

export const Recomendado = () => <span className="ml-1.5 rounded bg-emerald-400/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-emerald-200">recomendado</span>

/** Painel: uma linha de opção de entrega (toque para escolher) */
export function OpcaoFrete({ ativa, onClick, icon, titulo, sub, valor, rotulo }: { ativa: boolean; onClick: () => void; icon: ReactNode; titulo: ReactNode; sub: string; valor: string; rotulo: string }) {
  return (
    <button type="button" role="radio" aria-checked={ativa} aria-label={`${rotulo} · ${sub} · ${valor}`} onClick={onClick}
      className={cx('flex w-full items-center gap-3 rounded-xl p-3 text-left ring-1 transition', ativa ? 'bg-cyan-400/10 ring-cyan-300' : 'bg-white/[.03] ring-white/10 hover:ring-white/25')}>
      <span className={cx('grid size-5 shrink-0 place-items-center rounded-full ring-2', ativa ? 'ring-cyan-300' : 'ring-white/25')}>
        {ativa && <span className="size-2.5 rounded-full bg-cyan-300" />}
      </span>
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{titulo}</span>
        <span className="block truncate text-xs text-white/50">{sub}</span>
      </span>
      <span className="shrink-0 font-display text-base">{valor}</span>
    </button>
  )
}

function PayOption({ active, disabled, onClick, icon, label }: { active: boolean; disabled?: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button disabled={disabled} onClick={onClick}
      className={cx('flex flex-col items-center gap-1 rounded-2xl py-4 ring-1 transition disabled:opacity-30', active ? 'bg-cyan-400/15 ring-cyan-300 glow-ring' : 'bg-white/5 ring-white/10')}>
      {icon}<span className="text-sm font-medium">{label}</span>
    </button>
  )
}

