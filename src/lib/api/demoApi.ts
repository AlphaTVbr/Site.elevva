// MODO DEMONSTRAÇÃO: replica as regras do banco (estoque, reserva, permissões) no navegador.
// Serve para testar tudo sem precisar do servidor (Convex). Dados ficam no localStorage deste aparelho.
import type { Api } from './types'
import { makeArrematesDemo } from './arremates'
import { makeSorteioDemo } from './sorteio'
import { makeRifinhaDemo } from './rifinha'
import { makeIaDemo } from './ia'
import type {
  AuditEntry, Category, Order, OrderLink, OrderStatus, Product, Profile, Settings, StatusHistory, CustomerData, Goal,
  ShippingCenter, ShippingError, ShippingResult, ShippingOptions, ShippingOption,
} from '../types'
import { SEED_CATEGORIES, SEED_PRODUCTS } from '../../data/seed.js'
import { opcaoOferta, qtdValida, unitPrice, valorLinha } from '../format'
import { cepCoords, haversineKm } from '../geo'

const KEY = 'elevva-demo-v3'
const SESSION = 'nexus-demo-session'

interface Customer extends CustomerData { id: string }
interface DB {
  settings: Settings
  profiles: Profile[]
  categories: Category[]
  products: Product[]
  costs: Record<string, number>
  customers: Customer[]
  orders: Order[]
  links: OrderLink[]
  audit: AuditEntry[]
  goals: Goal[]
  centers?: ShippingCenter[]
  shipErrors?: ShippingError[]
  quotes?: Record<string, { cep: string; key: string; r: ShippingResult }>
}

const DEMO_CENTERS: ShippingCenter[] = [
  { id: 'c-rj', nome: 'Centro RJ', cep: '20040020', logradouro: 'Av. Rio Branco', numero: '1', complemento: null, bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ', lat: -22.9035, lng: -43.1772, geocodificado_em: null, geocode_fonte: 'demo', ativo: true, ordem: 1, jadlog_painel: true },
  { id: 'c-sp', nome: 'Centro SP', cep: '01310100', logradouro: 'Av. Paulista', numero: '1000', complemento: null, bairro: 'Bela Vista', cidade: 'São Paulo', uf: 'SP', lat: -23.5613, lng: -46.6565, geocodificado_em: null, geocode_fonte: 'demo', ativo: true, ordem: 2, jadlog_painel: false },
]

/** Data 'AAAA-MM-DD' no fuso de São Paulo */
const spDate = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const PAID = ['pago', 'aguardando_entrega', 'em_entrega', 'entregue']
const r2 = (n: number) => Math.round(n * 100) / 100

export const DEMO_USERS = [
  { id: 'u-admin', nome: 'Ana', email: 'admin@demo.com', role: 'admin' as const, whatsapp: '11999990000' },
  { id: 'u-bruno', nome: 'Bruno', email: 'bruno@demo.com', role: 'vendedor' as const, whatsapp: '11999990001' },
  { id: 'u-carla', nome: 'Carla', email: 'carla@demo.com', role: 'vendedor' as const, whatsapp: '11999990002' },
]
export const DEMO_PASSWORD = 'demo1234'

const uid = () => crypto.randomUUID()
const now = () => new Date().toISOString()
const digits = (s: string) => (s ?? '').replace(/\D/g, '')
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fresh(): DB {
  return {
    settings: {
      nome_loja: 'Elevva Pharma Shop', whatsapp_loja: '11999990000', origem_cep: '01310100', origem_cidade: 'São Paulo',
      origem_uf: 'SP', origem_lat: -23.5613, origem_lng: -46.6565, raio_motoboy_km: 40, reserva_horas: 4, max_parcelas: 12,
    },
    profiles: DEMO_USERS.map((u) => ({ ...u, ativo: true, removido_em: null })),
    categories: SEED_CATEGORIES.map((c: any) => ({ ...c, ativo: true })),
    products: SEED_PRODUCTS.map((p: any) => ({
      id: p.id, category_id: p.category_id, nome: p.nome, slug: p.slug, descricao: p.descricao, preco_venda: p.preco_venda,
      estoque: p.estoque, ativo: true, destaque: p.destaque, ordem: p.ordem, cor: p.cor, peso_g: 300, altura_cm: 10,
      largura_cm: 15, comprimento_cm: 20, images: [],
      apresentacao: p.apresentacao ?? null, qtd_atacado: p.qtd_atacado ?? null, preco_atacado: p.preco_atacado ?? null,
      oferta_progressiva: p.oferta_progressiva ?? null,
    })),
    costs: Object.fromEntries(SEED_PRODUCTS.map((p: any) => [p.id, p.custo])),
    customers: [],
    orders: demoHistory(),
    links: [],
    audit: [],
    goals: (() => {
      const first = spDate(new Date().toISOString()).slice(0, 8) + '01'
      return [
        { id: uid(), seller_id: null, periodo: 'mes', metrica: 'faturamento', inicio: first, valor_meta: 15000, ativo: true },
        { id: uid(), seller_id: 'u-bruno', periodo: 'mes', metrica: 'faturamento', inicio: first, valor_meta: 6000, ativo: true },
        { id: uid(), seller_id: 'u-carla', periodo: 'mes', metrica: 'quantidade', inicio: first, valor_meta: 30, ativo: true },
      ] as Goal[]
    })(),
  }
}

/** Vendas pagas de exemplo nos últimos 30 dias, para os relatórios não começarem vazios. */
function demoHistory(): Order[] {
  const out: Order[] = []
  const sellers = ['u-bruno', 'u-carla', 'u-bruno', null]
  let seed = 7
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280)
  for (let d = 29; d >= 0; d--) {
    const n = Math.floor(rnd() * 3) + (d % 6 === 0 ? 2 : 0)
    for (let k = 0; k < n; k++) {
      const when = new Date(Date.now() - d * 86400_000 - rnd() * 8 * 3600_000)
      const items = Array.from({ length: Math.floor(rnd() * 2) + 1 }, (_, i) => {
        const p: any = SEED_PRODUCTS[Math.floor(rnd() * SEED_PRODUCTS.length)]
        const qtd = rnd() < 0.15 ? 3 : 1
        return { id: i + 1, product_id: p.id, nome: p.nome, qtd, preco_unit: unitPrice(p, qtd), preco_total: unitPrice(p, qtd) * qtd, custo_unit: p.custo }
      })
      const desconto = rnd() < 0.08 ? 10 : 0
      const subtotal = items.reduce((s, i) => s + i.preco_total, 0)
      const total = Math.round(subtotal * (1 - desconto / 100) * 100) / 100
      const forma = rnd() < 0.6 ? 'pix' : 'credito'
      const seller = sellers[Math.floor(rnd() * sellers.length)]
      const iso = when.toISOString()
      out.push({
        id: uid(), codigo: 'D' + Math.floor(rnd() * 99999).toString().padStart(5, '0'), customer_id: null,
        cliente_nome: `Cliente exemplo ${out.length + 1}`, cliente_telefone: '11900000000', endereco: { cidade: 'São Paulo', uf: 'SP' },
        seller_id: seller, canal: seller ? 'vendedor' : 'site', status: d > 2 ? 'entregue' : 'pago', forma_pagamento: forma as any,
        parcelas: 1, subtotal, desconto_pct: desconto, desconto_por: desconto ? 'u-admin' : null, desconto_em: desconto ? iso : null,
        total, entrega: 'motoboy', distancia_km: null, frete_sedex_valor: null, frete_sedex_servico: null,
        frete_combinado_valor: null, frete_combinado_meio: null, reservado_ate: null, pago_valor: total, pago_forma: forma as any,
        pago_por: seller ?? 'u-admin', pago_em: iso, observacao: null, created_at: iso, updated_at: iso, order_items: items,
        order_status_history: [],
      })
    }
  }
  return out.reverse()
}

// Só inicia no modo demonstração (createDemoApi). Antes rodava ao importar o arquivo, inclusive no site real.
let db: DB = null as unknown as DB
let iniciado = false
function iniciar() {
  if (iniciado) return
  iniciado = true
  db = load()
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { db = load(); listeners.forEach((l) => l()) }
    if (e.key === SESSION) authListeners.forEach((l) => l())
  })
  setInterval(expire, 30_000)
}
const listeners = new Set<() => void>()
const authListeners = new Set<() => void>()

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw)
  } catch { /* noop */ }
  return fresh()
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)) } catch { /* noop */ }
  listeners.forEach((l) => l())
}
export function resetDemo() { iniciar(); db = fresh(); save() }

function me(): Profile | null {
  let id: string | null = null
  try { id = localStorage.getItem(SESSION) } catch { /* noop */ }
  const p = db.profiles.find((x) => x.id === id)
  return p && p.ativo && !p.removido_em ? p : null
}
const isAdmin = () => me()?.role === 'admin'

// ---------- Fase 2: linhas de venda (pagas, pela data do pagamento, com desconto rateado) ----------
interface Line { order_id: string; seller_id: string | null; dia: string; product_id: string | null; nome: string; qtd: number; receita: number; custo: number }
function lines(sellerId: string | null | undefined): Line[] {
  return db.orders
    .filter((o) => PAID.includes(o.status) && o.pago_em && (!sellerId || o.seller_id === sellerId))
    .flatMap((o) => o.order_items.map((i) => ({
      order_id: o.id, seller_id: o.seller_id, dia: spDate(o.pago_em!), product_id: i.product_id, nome: i.nome, qtd: i.qtd,
      receita: r2((i.preco_total ?? i.preco_unit * i.qtd) * (1 - o.desconto_pct / 100)), custo: r2((i.custo_unit ?? 0) * i.qtd),
    })))
}
/** ADM pode filtrar por vendedor; vendedor sempre vê só o próprio. */
function scope(sellerId?: string | null) { const m = me(); if (!m) deny(); return m.role === 'admin' ? sellerId ?? null : m.id }
const sum = <T,>(arr: T[], k: keyof T) => arr.reduce((s, x) => s + Number(x[k] ?? 0), 0)
function goalEnd(g: Goal) {
  const d = new Date(g.inicio + 'T12:00:00')
  if (g.periodo === 'dia') return g.inicio
  if (g.periodo === 'semana') return spDate(new Date(d.getTime() + 6 * 86400_000).toISOString())
  return spDate(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12).toISOString())
}
const isStaff = () => !!me()
function canManage(o: Order) { const m = me(); return !!m && (m.role === 'admin' || o.seller_id === m.id) }
function log(acao: string, entidade: string, id: string | null, antes: any, depois: any) {
  db.audit.unshift({ id: uid(), ator_nome: me()?.nome ?? 'sistema', acao, entidade, entidade_id: id, antes, depois, created_at: now() })
}
function history(o: Order, de: OrderStatus | null, para: OrderStatus, nota: string | null) {
  const h: StatusHistory = { id: uid(), de, para, user_id: me()?.id ?? null, nota, created_at: now() }
  o.order_status_history = [...(o.order_status_history ?? []), h]
}
function restoreStock(o: Order) {
  for (const it of o.order_items) {
    const p = db.products.find((x) => x.id === it.product_id)
    if (p) p.estoque += it.qtd
  }
}
function expire() {
  let changed = false
  for (const o of db.orders) {
    if ((o.status === 'recebido' || o.status === 'aguardando_pagamento') && o.reservado_ate && o.reservado_ate < now()) {
      restoreStock(o)
      history(o, o.status, 'reserva_expirada', 'expirou automaticamente')
      o.status = 'reserva_expirada'
      changed = true
    }
  }
  if (changed) save()
}
const wait = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), 120))
function deny(): never { throw new Error('Sem permissão') }

export function createDemoApi(): Api {
  iniciar()
  return {
    mode: 'demo',
    arremates: makeArrematesDemo(),
    sorteio: makeSorteioDemo(),
    rifinha: makeRifinhaDemo(),
    ia: makeIaDemo(),
    async getSettings() { return wait(db.settings) },
    async listCategories(all) { return wait(db.categories.filter((c) => all || c.ativo).sort((a, b) => a.ordem - b.ordem)) },
    async listProducts(all) {
      expire()
      const list = db.products.filter((p) => all || p.ativo).sort((a, b) => a.ordem - b.ordem)
      return wait(all && isAdmin() ? list.map((p) => ({ ...p, custo: db.costs[p.id] ?? 0 })) : list)
    },
    async listReservations() {
      expire()
      const map = new Map<string, { product_id: string; qtd: number; libera_em: string }>()
      for (const o of db.orders) {
        if (!(o.status === 'recebido' || o.status === 'aguardando_pagamento') || !o.reservado_ate) continue
        for (const it of o.order_items) {
          if (!it.product_id) continue
          const r = map.get(it.product_id) ?? { product_id: it.product_id, qtd: 0, libera_em: o.reservado_ate }
          r.qtd += it.qtd
          if (o.reservado_ate < r.libera_em) r.libera_em = o.reservado_ate
          map.set(it.product_id, r)
        }
      }
      return wait([...map.values()])
    },
    async listPublicSellers() {
      return wait(db.profiles.filter((p) => p.role === 'vendedor' && p.ativo && !p.removido_em).map(({ id, nome, whatsapp }) => ({ id, nome, whatsapp })))
    },
    async lookupCustomer(tel) {
      const c = db.customers.find((x) => x.telefone === digits(tel))
      if (!c) return wait({ found: false })
      return wait({
        found: true, nome: c.nome.split(' ')[0], cep: c.cep, cidade: c.cidade, uf: c.uf,
        endereco: `${(c.logradouro ?? '').slice(0, 8)}••• nº ${c.numero?.length > 1 ? c.numero[0] + '••' : '••'} — ${c.bairro}, ${c.cidade}/${c.uf}`,
      })
    },
    async getOrderLink(token) {
      const l = db.links.find((x) => x.token === token)
      if (!l) return wait({ valid: false, motivo: 'Link não encontrado' })
      if (l.usado_em) return wait({ valid: false, motivo: 'Este link já foi usado' })
      if (l.expira_em < now()) return wait({ valid: false, motivo: 'Este link expirou (vale 24 horas)' })
      const s = db.profiles.find((p) => p.id === l.seller_id)!
      return wait({ valid: true, token, seller_id: s.id, seller_nome: s.nome, seller_whatsapp: s.whatsapp,
        itens: l.itens_prefill, forma_pagamento: l.forma_pagamento_prefill, parcelas: l.parcelas_prefill, expira_em: l.expira_em })
    },
    async createOrder(p) {
      expire()
      const tel = digits(p.cliente.telefone)
      if (tel.length < 10) throw new Error('Telefone inválido')
      let canal = p.canal === 'vendedor' && isStaff() ? 'vendedor' : 'site'
      let status: OrderStatus = canal === 'vendedor' ? 'aguardando_pagamento' : p.link_token ? 'recebido' : 'aguardando_atendimento'
      let seller: string | null = canal === 'vendedor' ? (isAdmin() && p.seller_id ? p.seller_id : me()!.id) : p.seller_id
      let items = p.items, forma = p.forma_pagamento, parcelas = p.parcelas
      let link: OrderLink | undefined
      if (canal !== 'vendedor' && p.link_token) {
        link = db.links.find((l) => l.token === p.link_token)
        if (!link || link.usado_em || link.expira_em < now()) throw new Error('Link de pedido inválido ou expirado')
        canal = 'link'; seller = link.seller_id
        if (link.itens_prefill) items = link.itens_prefill
        if (link.forma_pagamento_prefill) forma = link.forma_pagamento_prefill
        if (link.parcelas_prefill) parcelas = link.parcelas_prefill
      }
      if (forma === 'pix') parcelas = 1
      if (!items.length) throw new Error('Carrinho vazio')
      for (const it of items) {
        const pr = db.products.find((x) => x.id === it.product_id)
        if (!pr || !pr.ativo) throw new Error('Produto indisponível')
        if (pr.estoque < it.qtd) throw new Error(`Estoque insuficiente: ${pr.nome} (disponível: ${pr.estoque})`)
      }
      let cust = db.customers.find((c) => c.telefone === tel)
      if (!(cust && p.usar_endereco_salvo)) {
        if ((p.cliente.nome ?? '').trim().length < 2) throw new Error('Informe o nome')
        const data = { ...p.cliente, telefone: tel, cep: digits(p.cliente.cep) }
        if (cust) Object.assign(cust, data)
        else { cust = { id: uid(), ...data }; db.customers.push(cust) }
      }
      // oferta progressiva: confere antes de mexer no estoque (mesma regra do servidor)
      for (const it of items) {
        const pr = db.products.find((x) => x.id === it.product_id)
        if (pr && !qtdValida(pr, it.qtd)) throw new Error(`${pr.nome}: escolha uma das opções de oferta`)
      }
      const order_items = items.map((it, i) => {
        const pr = db.products.find((x) => x.id === it.product_id)!
        pr.estoque -= it.qtd
        const total = valorLinha(pr, it.qtd)
        return { id: i + 1, product_id: pr.id, nome: pr.nome, qtd: it.qtd, preco_unit: Math.round((total / it.qtd) * 100) / 100,
          preco_total: total, oferta: opcaoOferta(pr, it.qtd) ? 'progressiva' : null, custo_unit: db.costs[pr.id] ?? 0 }
      })
      const subtotal = order_items.reduce((s, i) => s + i.preco_total, 0)
      const saved = p.frete_cotacao_id ? db.quotes?.[p.frete_cotacao_id] : undefined
      const cartKey = [...items].sort((a, b) => a.product_id.localeCompare(b.product_id)).map((i) => `${i.product_id}:${i.qtd}`).join(',')
      let q: any = saved && saved.cep === digits(cust.cep) && (saved.key === cartKey || (saved.r as any)?.pacote_fixo) ? saved.r : null
      // cotação de opções (painel): vale a opção escolhida, com valor/centro da cotação guardada
      if (q?.modalidade === 'opcoes') {
        const op = (q.opcoes as ShippingOption[]).find((x) => x.key === p.frete_opcao)
        q = canal !== 'vendedor' ? null
          : p.frete_opcao === 'motoboy' && q.motoboy ? { modalidade: 'motoboy', centro: q.motoboy.centro, distancia_km: q.motoboy.distancia_km, sedex: null }
          : op ? { modalidade: 'sedex', centro: op.centro, distancia_km: op.distancia_km, sedex: { valor: op.valor, prazo_dias: op.prazo_dias, servico: op.servico, provedor: op.provedor } }
          : { modalidade: 'a_combinar', motivo: 'Frete a combinar (escolhido no painel)' }
      }
      const pendente = !q || q.modalidade === 'a_combinar'
      const entrega = pendente ? 'a_combinar' as const : q!.modalidade as 'motoboy' | 'sedex'
      const o: Order = {
        id: uid(), codigo: Math.random().toString(16).slice(2, 8).toUpperCase(), customer_id: cust.id,
        cliente_nome: cust.nome, cliente_telefone: tel,
        endereco: { cep: cust.cep, logradouro: cust.logradouro, bairro: cust.bairro, cidade: cust.cidade, uf: cust.uf, numero: cust.numero, complemento: cust.complemento, referencia: cust.referencia },
        seller_id: seller, canal: canal as any, status, forma_pagamento: forma, parcelas, subtotal, desconto_pct: 0,
        desconto_por: null, desconto_em: null, total: subtotal + (q?.sedex?.valor ?? 0), entrega, distancia_km: q?.distancia_km ?? null,
        frete_sedex_valor: q?.sedex?.valor ?? null, frete_sedex_servico: q?.sedex?.servico ?? null, frete_combinado_valor: null,
        frete_sedex_prazo_dias: q?.sedex?.prazo_dias ?? null, envio_centro_id: q?.centro?.id ?? null, envio_centro_nome: q?.centro?.nome ?? null,
        frete_pendente: pendente, frete_pendente_motivo: pendente ? (q?.motivo ?? 'Sem cotação de frete') : null,
        frete_combinado_meio: null, reservado_ate: new Date(Date.now() + db.settings.reserva_horas * 3600_000).toISOString(),
        pago_valor: null, pago_forma: null, pago_por: null, pago_em: null, observacao: p.observacao ?? null,
        created_at: now(), updated_at: now(), order_items, order_status_history: [],
      }
      history(o, null, status, canal)
      db.orders.unshift(o)
      if (link) { link.usado_em = now(); link.order_id = o.id }
      save()
      return wait({ id: o.id, codigo: o.codigo, total: o.total, subtotal, seller_id: seller, forma_pagamento: forma, parcelas, reservado_ate: o.reservado_ate!, entrega, frete_pendente: pendente })
    },
    async quoteShipping(cep, items) {
      // Demonstração: motoboy pelo raio (com fator de rota); Sedex só funciona fora do modo demonstração.
      const d = digits(cep)
      const base = { quote_id: uid(), centro: null, distancia_km: null, sedex: null }
      let r: ShippingResult
      if (d.length !== 8) return { ...base, quote_id: null, modalidade: 'invalido', mensagem: 'CEP inválido. Confira os 8 números.' }
      const centers = (db.centers ?? DEMO_CENTERS).filter((c) => c.ativo && c.lat != null && c.lng != null)
      const pos = await cepCoords(d)
      if (!pos) r = { ...base, modalidade: 'a_combinar', motivo: 'Não foi possível localizar o CEP' }
      else {
        const fator = db.settings.fator_rota ?? 1.3
        const best = centers.map((c) => ({ c, km: Math.round(haversineKm(pos, { lat: c.lat!, lng: c.lng! }) * fator * 10) / 10 })).sort((a, b) => a.km - b.km)[0]
        r = best && best.km <= db.settings.raio_motoboy_km
          ? { ...base, modalidade: 'motoboy', centro: { id: best.c.id, nome: best.c.nome, cidade: best.c.cidade, uf: best.c.uf }, distancia_km: best.km }
          : { ...base, modalidade: 'a_combinar', motivo: 'Sedex disponível só fora do modo demonstração' }
      }
      const key = [...items].sort((a, b) => a.product_id.localeCompare(b.product_id)).map((i) => `${i.product_id}:${i.qtd}`).join(',')
      db.quotes = { ...(db.quotes ?? {}), [r.quote_id!]: { cep: d, key, r } }
      save()
      return wait(r)
    },
    async etiqueta(acao: any, orderId: string, extra?: any): Promise<any> {
      // Demonstração: simula o SuperFrete (nada é cobrado)
      if (!isAdmin()) deny()
      const o = db.orders.find((x) => x.id === orderId); if (!o) throw new Error('Pedido não encontrado.')
      const valor = r2(o.frete_sedex_valor ?? 25)
      const servico = o.frete_sedex_servico ?? 'Sedex'
      if (acao === 'previa' || acao === 'gerar') {
        if (o.entrega !== 'sedex') throw new Error('Etiqueta só para pedidos com envio Sedex ou Jadlog.')
        if (!['pago', 'aguardando_entrega'].includes(o.status)) throw new Error('Gere a etiqueta depois de confirmar o pagamento do pedido.')
        if (!o.envio_centro_id) throw new Error('Escolha de qual centro sai o envio antes de gerar a etiqueta.')
        if (o.etiqueta_id && o.etiqueta_status !== 'canceled') throw new Error('Este pedido já tem etiqueta.')
        const doc = digits(extra?.documento ?? '') || digits(o.cliente_documento ?? '')
        if (acao === 'previa') return wait({ servico, valor, prazo_dias: o.frete_sedex_prazo_dias ?? 3, centro: o.envio_centro_nome ?? '—',
          remetente: `${/rj/i.test(o.envio_centro_nome ?? '') ? 'Anna Silva' : /sp/i.test(o.envio_centro_nome ?? '') ? 'Hellen Nunes' : 'Elevva Pharma Shop'} · ${o.envio_centro_nome}`, destinatario: `${o.cliente_nome} · ${o.endereco?.cidade ?? ''}/${o.endereco?.uf ?? ''}`,
          documento_salvo: doc ? `${doc.slice(0, 3)}…${doc.slice(-2)}` : null, aviso_numero_centro: null })
        if (doc.length !== 11 && doc.length !== 14) throw new Error('Informe um CPF ou CNPJ válido do cliente (obrigatório para a etiqueta).')
        Object.assign(o, { cliente_documento: doc, etiqueta_id: 'DEMO' + uid().slice(0, 8), etiqueta_status: 'released', etiqueta_servico: servico, etiqueta_valor: valor,
          etiqueta_gerada_em: now(), etiqueta_gerada_por: me()?.id ?? null, etiqueta_erro: null, rastreio: o.rastreio ?? 'DM' + Math.floor(Math.random() * 1e9) + 'BR' })
        save(); return wait({ ok: true, status: 'released', tracking: o.rastreio, valor })
      }
      if (!o.etiqueta_id) throw new Error('Este pedido ainda não tem etiqueta.')
      if (acao === 'imprimir') return wait({ ok: true, url: 'data:text/html,<h1>Etiqueta de demonstração</h1>' })
      if (acao === 'cancelar') { Object.assign(o, { etiqueta_status: 'canceled', rastreio: null }); save(); return wait({ ok: true, status: 'canceled' }) }
      if (acao === 'pagar') { o.etiqueta_status = 'released'; save(); return wait({ ok: true, status: 'released' }) }
      return wait({ ok: true, status: o.etiqueta_status, tracking: o.rastreio })
    },
    async getOrder(id) {
      const o = db.orders.find((x) => x.id === id); if (!o) throw new Error('Pedido não encontrado')
      return wait(o)
    },
    async registrarPedidoPainel(input, valor, forma, freteCombinado, freteMeio) {
      // Demonstração: mesma sequência do banco (criar → desconto → pagamento → motoboy aguardando combinar)
      if (!isAdmin()) throw new Error('Apenas ADM')
      const a = createDemoApi()
      const r = await a.createOrder({ ...input, canal: 'vendedor' })
      const o = db.orders.find((x) => x.id === r.id)!
      if (valor < o.total && o.subtotal > 0) await a.applyDiscount(o.id, Math.min(100, Math.round((o.total - valor) / o.subtotal * 100 * 10000) / 10000))
      await a.confirmPayment(o.id, valor, forma)
      if (o.entrega === 'motoboy') {
        history(o, 'pago', 'aguardando_entrega', 'Motoboy: combinar a entrega'); o.status = 'aguardando_entrega'
        if (freteCombinado != null || (freteMeio ?? '').trim()) Object.assign(o, { frete_combinado_valor: freteCombinado ?? null, frete_combinado_meio: (freteMeio ?? '').trim() || null })
      }
      log('pedido_registrado_painel', 'pedido', o.codigo, null, { valor, forma, entrega: o.entrega })
      save()
      return wait({ ...r, total: o.total, status: o.status })
    },
    async registrarMensagemRastreio(id) {
      const o = db.orders.find((x) => x.id === id)!
      if (!canManage(o)) deny()
      if (!o.rastreio) throw new Error('O pedido ainda não tem código de rastreio')
      history(o, o.status, o.status, 'Mensagem de rastreio aberta no WhatsApp')
      log('mensagem_rastreio_aberta', 'pedido', o.codigo, null, { rastreio: o.rastreio })
      save()
    },
    async quoteShippingOptions(cep, items, opts) {
      // Demonstração: preços simulados pela distância (Jadlog ~15% mais barato e 2 dias mais lento)
      const d = digits(cep)
      if (d.length !== 8) return { quote_id: null, opcoes: [], motoboy: null, erros: [], invalido: 'CEP inválido. Confira os 8 números.' }
      const centers = (db.centers ?? DEMO_CENTERS).filter((c) => c.ativo && c.lat != null && c.lng != null)
      const pos = await cepCoords(d)
      const fator = db.settings.fator_rota ?? 1.3
      const dist = pos ? centers.map((c) => ({ c, km: Math.round(haversineKm(pos, { lat: c.lat!, lng: c.lng! }) * fator * 10) / 10 })).sort((a, b) => a.km - b.km) : []
      const ref = (c: ShippingCenter) => ({ id: c.id, nome: c.nome, cidade: c.cidade, uf: c.uf })
      const perto = dist.find((x) => x.km <= db.settings.raio_motoboy_km)
      const opcoes: ShippingOption[] = dist.flatMap(({ c, km }) => {
        const sedex = r2(18 + km * 0.025)
        const out: ShippingOption[] = [{ key: `${c.id}:Sedex`, centro: ref(c), servico: 'Sedex', valor: sedex, prazo_dias: 1 + Math.ceil(km / 400), provedor: 'demo', distancia_km: km }]
        // Jadlog só nos centros marcados (demonstração antiga sem o campo: só RJ)
        if (c.jadlog_painel ?? c.uf === 'RJ') out.push({ key: `${c.id}:Jadlog`, centro: ref(c), servico: 'Jadlog', valor: r2(sedex * 0.85), prazo_dias: 3 + Math.ceil(km / 400), provedor: 'demo', distancia_km: km })
        return out
      }).sort((a, b) => a.valor - b.valor || a.prazo_dias - b.prazo_dias)
      const out: ShippingOptions = { quote_id: uid(), opcoes, motoboy: perto ? { centro: ref(perto.c), distancia_km: perto.km } : null,
        erros: pos ? [] : [{ centro: 'todos', erro: 'Não foi possível localizar o CEP' }] }
      const fixo = opts?.pacote === 'padrao'
      if (opts?.salvar === false) return wait({ ...out, quote_id: null })   // só consulta: nada gravado
      const key = fixo ? 'pacote-fixo' : [...items].sort((a, b) => a.product_id.localeCompare(b.product_id)).map((i) => `${i.product_id}:${i.qtd}`).join(',')
      db.quotes = { ...(db.quotes ?? {}), [out.quote_id!]: { cep: d, key, r: { modalidade: 'opcoes', ...out, ...(fixo ? { pacote_fixo: true } : {}) } as any } }
      save()
      return wait(out)
    },

    async signIn(email, password) {
      const p = db.profiles.find((x) => x.email?.toLowerCase() === email.toLowerCase().trim())
      if (!p || password !== DEMO_PASSWORD) throw new Error('E-mail ou senha inválidos')
      if (!p.ativo || p.removido_em) throw new Error('Usuário desativado')
      localStorage.setItem(SESSION, p.id)
      authListeners.forEach((l) => l())
    },
    async signOut() { localStorage.removeItem(SESSION); authListeners.forEach((l) => l()) },
    async currentProfile() { return wait(me()) },
    onAuthChange(cb) { authListeners.add(cb); return () => authListeners.delete(cb) },

    async listOrders() {
      expire()
      const m = me(); if (!m) deny()
      return wait(db.orders.filter((o) => m.role === 'admin' || o.seller_id === m.id))
    },
    async setOrderStatus(id, status, nota) {
      const o = db.orders.find((x) => x.id === id)!
      if (!canManage(o)) deny()
      const allowed: Record<string, OrderStatus[]> = {
        recebido: ['aguardando_pagamento', 'cancelado'], aguardando_atendimento: ['cancelado'], em_atendimento: ['aguardando_pagamento', 'cancelado'], aguardando_pagamento: ['cancelado'],
        pago: ['cancelado'], aguardando_entrega: ['cancelado'],
        em_entrega: ['entregue', 'cancelado'], enviado: ['entregue', 'cancelado'],
      }
      if (status === 'em_entrega' || status === 'enviado') throw new Error('Use "Liberar envio"')
      if (!allowed[o.status]?.includes(status)) throw new Error(`Mudança de status não permitida`)
      if (status === 'cancelado') { restoreStock(o); o.reservado_ate = null; log('cancelar_pedido', 'pedido', o.codigo, { status: o.status }, { status, nota }) }
      history(o, o.status, status, nota ?? null)
      o.status = status; o.updated_at = now()
      save()
    },
    async confirmPayment(id, valor, forma) {
      const o = db.orders.find((x) => x.id === id)!
      if (!canManage(o)) deny()
      if (!['recebido', 'em_atendimento', 'aguardando_pagamento'].includes(o.status)) throw new Error('Este pedido não pode ser confirmado como pago')
      if (!(valor > 0)) throw new Error('Informe o valor recebido')
      const frete = o.entrega === 'sedex' ? Math.min(o.frete_sedex_valor ?? 0, valor) : 0
      const novo: OrderStatus = 'pago'
      history(o, o.status, novo, `Recebido ${money(valor)} via ${forma}${frete ? ` (produtos ${money(valor - frete)} + frete ${money(frete)})` : ''}`)
      log('confirmar_pagamento', 'pedido', o.codigo, { status: o.status, total: o.total }, { status: novo, valor_recebido: valor, frete, forma })
      Object.assign(o, { status: novo, pago_valor: valor, pago_produtos: valor - frete, pago_frete: frete, pago_forma: forma, pago_por: me()!.id, pago_em: now(), reservado_ate: null, updated_at: now() })
      save()
    },
    async resolveShippingPending(id) {
      const o = db.orders.find((x) => x.id === id)!
      if (!canManage(o)) deny()
      o.frete_pendente = false; save()
    },
    async listCenters() { if (!isAdmin()) deny(); return wait([...(db.centers ?? DEMO_CENTERS)]) },
    async saveCenter(c) {
      if (!isAdmin()) deny()
      const list = db.centers ?? (db.centers = [...DEMO_CENTERS])
      const row = { ...c, cep: digits(c.cep ?? '') } as ShippingCenter
      if (row.id) Object.assign(list.find((x) => x.id === row.id)!, row)
      else { row.id = uid(); list.push(Object.assign({ lat: null, lng: null, geocodificado_em: null, geocode_fonte: null, ordem: list.length + 1, ativo: true }, row)) }
      save()
      return { id: row.id, aviso: row.lat == null ? 'No modo demonstração informe latitude e longitude manualmente.' : undefined }
    },
    async deleteCenter(id) { if (!isAdmin()) deny(); db.centers = (db.centers ?? [...DEMO_CENTERS]).filter((c) => c.id !== id); save() },
    async listShippingErrors() { if (!isAdmin()) deny(); return wait([...(db.shipErrors ?? [])]) },
    async clearShippingErrors() { if (!isAdmin()) deny(); db.shipErrors = []; save() },
    // ---- atribuição / horário (demonstração simplificada: as regras completas ficam no banco) ----
    async businessStatus() {
      // demonstração: segunda a sexta, 9h às 18h
      const d = new Date(), h = d.getHours(), util = (x: Date) => x.getDay() >= 1 && x.getDay() <= 5
      const aberto = util(d) && h >= 9 && h < 18
      const n = new Date(d)
      if (!aberto) {
        if (!util(n) || h >= 18) n.setDate(n.getDate() + 1)
        while (!util(n)) n.setDate(n.getDate() + 1)
        n.setHours(9, 0, 0, 0)
      }
      return { aberto, proxima_abertura: n.toISOString() }
    },
    async assumeOrder(id) {
      const o = db.orders.find((x) => x.id === id)!
      if (o.responsavel_id) throw new Error(`Este pedido já foi assumido por ${db.profiles.find((p) => p.id === o.responsavel_id)?.nome ?? 'outra pessoa'}`)
      const m = me()!
      history(o, o.status, 'em_atendimento', `Assumido por ${m.nome}`)
      Object.assign(o, { responsavel_id: m.id, seller_id: m.id, status: 'em_atendimento', atribuicao_motivo: 'assumiu', assumido_em: now(), atribuido_em: now() })
      save()
    },
    async chooseCenter(id, centerId) {
      const o = db.orders.find((x) => x.id === id)!
      const c = (db.centers ?? DEMO_CENTERS).find((x) => x.id === centerId)!
      Object.assign(o, { envio_centro_id: c.id, envio_centro_nome: c.nome })
      save()
      return { custo: null, diferenca: null }
    },
    async releaseShipment(id, rastreio) {
      const o = db.orders.find((x) => x.id === id)!
      if (!isAdmin()) throw new Error('Sem permissão para liberar este envio')
      if (!o.envio_centro_id) throw new Error('Escolha o centro de envio antes de liberar')
      if (!['pago', 'aguardando_entrega'].includes(o.status)) throw new Error('O envio só pode ser liberado com o pagamento confirmado')
      const novo: OrderStatus = o.entrega === 'sedex' ? 'enviado' : 'em_entrega'
      history(o, o.status, novo, 'Envio liberado')
      Object.assign(o, { status: novo, rastreio: rastreio || null, envio_liberado_em: now(), envio_liberado_por: me()!.id })
      save()
    },
    async setTracking(id, rastreio) { const o = db.orders.find((x) => x.id === id)!; o.rastreio = rastreio || null; save() },
    async registerFirstContact(id) {
      const o = db.orders.find((x) => x.id === id)!
      if (!o.primeiro_contato_em) { o.primeiro_contato_em = now(); o.primeiro_contato_por = me()!.id; save() }
    },
    async reassignOrder(id, userId, centerId, motivo) {
      if (!isAdmin()) deny()
      const o = db.orders.find((x) => x.id === id)!
      const c = (db.centers ?? DEMO_CENTERS).find((x) => x.id === centerId)
      Object.assign(o, { responsavel_id: userId, atribuicao_motivo: 'reatribuicao_manual', atribuido_em: now(), envio_centro_id: centerId ?? o.envio_centro_id, envio_centro_nome: c?.nome ?? o.envio_centro_nome })
      if (o.canal === 'site') o.seller_id = userId
      log('reatribuir_pedido', 'pedido', o.codigo, null, { responsavel: userId, motivo })
      save()
    },
    async setAbsent(userId, ausente) { const p = db.profiles.find((x) => x.id === userId)!; p.ausente = ausente; p.ausente_desde = ausente ? now() : null; save() },
    async setMyAvatar(foto) {
      const m = me(); if (!m) deny()
      const url = foto ? await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(foto) }) : null
      db.profiles.find((x) => x.id === m!.id)!.avatar_url = url; save(); return url
    },
    async listClosures() { return [] },
    async saveClosure() { throw new Error('Disponível só fora do modo demonstração') },
    async deleteClosure() { /* noop */ },
    async setSellerFlag(userId, vende) { const p = db.profiles.find((x) => x.id === userId)!; p.vende = vende; save() },
    async dashboardService() { return { por_centro: [], por_modalidade: [], primeiro_contato: [], sem_responsavel: 0, sem_rastreio: 0 } },
    async extendReservation(id, horas) {
      const o = db.orders.find((x) => x.id === id)!
      if (!canManage(o)) deny()
      const base = Math.max(Date.now(), o.reservado_ate ? Date.parse(o.reservado_ate) : 0)
      o.reservado_ate = new Date(base + horas * 3600_000).toISOString()
      log('estender_reserva', 'pedido', o.codigo, null, { horas })
      save()
    },
    async setShippingRecord(id, valor, meio) {
      const o = db.orders.find((x) => x.id === id)!
      if (!canManage(o)) deny()
      o.frete_combinado_valor = valor; o.frete_combinado_meio = meio || null
      save()
    },
    async createOrderLink(itens, forma, parcelas) {
      if (!isStaff()) deny()
      const l: OrderLink = {
        token: Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2, 10), seller_id: me()!.id,
        itens_prefill: itens && itens.length ? itens : null, forma_pagamento_prefill: forma, parcelas_prefill: parcelas,
        expira_em: new Date(Date.now() + 24 * 3600_000).toISOString(), usado_em: null, order_id: null, created_at: now(),
      }
      db.links.unshift(l); save()
      return l.token
    },
    async listOrderLinks() {
      const m = me(); if (!m) deny()
      return wait(db.links.filter((l) => m.role === 'admin' || l.seller_id === m.id))
    },
    async listStaff() {
      const m = me(); if (!m) deny()
      return wait(m.role === 'admin' ? db.profiles : db.profiles.filter((p) => p.id === m.id))
    },
    subscribeOrders(cb) { listeners.add(cb); return () => listeners.delete(cb) },

    async applyDiscount(id, pct) {
      if (!isAdmin()) throw new Error('Apenas o ADM pode liberar desconto')
      const o = db.orders.find((x) => x.id === id)!
      if (!['recebido', 'aguardando_pagamento'].includes(o.status)) throw new Error('Desconto só antes do pagamento')
      // desconto só sobre os produtos; o frete do Sedex/Jadlog continua no total (igual ao banco)
      const total = Math.round((o.subtotal * (1 - pct / 100) + (o.entrega === 'sedex' ? o.frete_sedex_valor ?? 0 : 0)) * 100) / 100
      log('liberar_desconto', 'pedido', o.codigo, { desconto_pct: o.desconto_pct, total: o.total }, { desconto_pct: pct, total })
      Object.assign(o, { desconto_pct: pct, total, desconto_por: me()!.id, desconto_em: now() })
      save()
    },
    async dashboard() {
      if (!isAdmin()) deny()
      const today = new Date().toDateString()
      const td = db.orders.filter((o) => new Date(o.created_at).toDateString() === today && !['cancelado', 'reserva_expirada'].includes(o.status))
      const por_status: any = {}
      db.orders.forEach((o) => { por_status[o.status] = (por_status[o.status] ?? 0) + 1 })
      return wait({
        pedidos_hoje: td.length, vendido_hoje: td.reduce((s, o) => s + o.total, 0),
        recebido_hoje: db.orders.filter((o) => o.pago_em && new Date(o.pago_em).toDateString() === today).reduce((s, o) => s + (o.pago_valor ?? 0), 0),
        por_status,
      })
    },
    async saveProduct(p) {
      if (!isAdmin()) deny()
      const { custo, ...rest } = p
      let prod = p.id ? db.products.find((x) => x.id === p.id) : undefined
      if (prod) {
        if (rest.preco_venda !== undefined && rest.preco_venda !== prod.preco_venda)
          log('alterar_preco', 'produto', prod.id, { nome: prod.nome, preco_venda: prod.preco_venda }, { preco_venda: rest.preco_venda })
        if (rest.estoque !== undefined && rest.estoque !== prod.estoque)
          log('alterar_estoque', 'produto', prod.id, { nome: prod.nome, estoque: prod.estoque }, { estoque: rest.estoque })
        Object.assign(prod, rest)
      } else {
        prod = { id: uid(), images: [], ativo: true, destaque: false, ordem: db.products.length, cor: '#8b5cf6', peso_g: 300,
          altura_cm: 10, largura_cm: 15, comprimento_cm: 20, descricao: '', estoque: 0, category_id: null, nome: '', slug: '', preco_venda: 0, ...rest } as Product
        db.products.push(prod)
      }
      if (custo !== undefined) {
        if (db.costs[prod.id] !== undefined && db.costs[prod.id] !== custo) log('alterar_custo', 'produto', prod.id, { custo: db.costs[prod.id] }, { custo })
        db.costs[prod.id] = custo
      }
      save()
      return prod.id
    },
    async deleteProduct(id) {
      if (!isAdmin()) deny()
      const used = db.orders.some((o) => o.order_items.some((i) => i.product_id === id))
      if (used) db.products.find((p) => p.id === id)!.ativo = false
      else db.products = db.products.filter((p) => p.id !== id)
      save()
    },
    async uploadProductImage(productId, file) {
      if (!isAdmin()) deny()
      const url = await shrink(file)
      const p = db.products.find((x) => x.id === productId)!
      p.images.push({ id: uid(), url, ordem: p.images.length })
      save()
    },
    async deleteProductImage(productId, imageId) {
      const p = db.products.find((x) => x.id === productId)!
      p.images = p.images.filter((i) => i.id !== imageId)
      save()
    },
    async setProductOrder(items) {
      if (!isAdmin()) deny()
      for (const i of items) { const p = db.products.find((x) => x.id === i.id); if (p) p.ordem = i.ordem }
      save()
    },
    async saveCategory(c) {
      if (!isAdmin()) deny()
      const cur = c.id ? db.categories.find((x) => x.id === c.id) : undefined
      if (cur) Object.assign(cur, c)
      else db.categories.push({ id: uid(), nome: '', slug: '', icone: 'package', ordem: db.categories.length, ativo: true, ...c } as Category)
      save()
    },
    async deleteCategory(id) {
      if (!isAdmin()) deny()
      db.categories = db.categories.filter((c) => c.id !== id)
      db.products.forEach((p) => { if (p.category_id === id) p.category_id = null })
      save()
    },
    async createSeller(s) {
      if (!isAdmin()) deny()
      if (s.role === 'vendedor' && db.profiles.filter((p) => p.role === 'vendedor' && !p.removido_em).length >= 4)
        throw new Error('Limite de 4 vendedores atingido')
      if (db.profiles.some((p) => p.email === s.email)) throw new Error('E-mail já cadastrado')
      const p: Profile = { id: uid(), nome: s.nome, email: s.email, role: s.role, whatsapp: s.whatsapp, ativo: true, removido_em: null }
      db.profiles.push(p)
      log('adicionar_vendedor', 'vendedor', p.id, null, { nome: s.nome, email: s.email, role: s.role })
      save()
    },
    async updateSeller(id, nome, whatsapp) {
      if (!isAdmin()) deny()
      Object.assign(db.profiles.find((p) => p.id === id)!, { nome, whatsapp }); save()
    },
    async setSellerActive(id, ativo) {
      if (!isAdmin()) deny()
      db.profiles.find((p) => p.id === id)!.ativo = ativo
      log(ativo ? 'reativar_vendedor' : 'desativar_vendedor', 'vendedor', id, null, { ativo }); save()
    },
    async removeSeller(id) {
      if (!isAdmin()) deny()
      if (id === me()!.id) throw new Error('Você não pode remover a si mesmo')
      const p = db.profiles.find((x) => x.id === id)!
      Object.assign(p, { ativo: false, removido_em: now() })
      log('remover_vendedor', 'vendedor', id, { nome: p.nome, email: p.email }, { removido: true }); save()
    },
    async resetSellerPassword() { throw new Error('No modo demonstração todas as senhas são "demo1234"') },
    async listAudit() { if (!isAdmin()) deny(); return wait(db.audit) },
    async saveSettings(s) {
      if (!isAdmin()) deny()
      if (s.conteudo) log('alterar_conteudo', 'site', 'conteudo', null, null)
      Object.assign(db.settings, s); save()
    },
    async uploadSiteImage(file) { if (!isAdmin()) deny(); return shrink(file) },

    // ---------- Fase 2 ----------
    async reportSummary(from, to, sellerId) {
      const adm = isAdmin()
      const ls = lines(scope(sellerId)).filter((l) => l.dia >= from && l.dia <= to)
      const serie = []
      for (let d = new Date(from + 'T12:00:00'); spDate(d.toISOString()) <= to; d = new Date(d.getTime() + 86400_000)) {
        const dia = spDate(d.toISOString()), dl = ls.filter((l) => l.dia === dia)
        serie.push({ dia, faturamento: r2(sum(dl, 'receita')), lucro: adm ? r2(sum(dl, 'receita') - sum(dl, 'custo')) : null })
      }
      return wait({
        pedidos: new Set(ls.map((l) => l.order_id)).size, itens: sum(ls, 'qtd'), faturamento: r2(sum(ls, 'receita')),
        custo: adm ? r2(sum(ls, 'custo')) : null, lucro: adm ? r2(sum(ls, 'receita') - sum(ls, 'custo')) : null, serie,
      })
    },
    async reportProducts(from, to, sellerId) {
      const adm = isAdmin()
      const ls = lines(scope(sellerId)).filter((l) => l.dia >= from && l.dia <= to)
      const map = new Map<string, any>()
      for (const l of ls) {
        const r = map.get(l.product_id ?? l.nome) ?? { product_id: l.product_id, nome: l.nome, qtd: 0, faturamento: 0, custo: 0, lucro: 0 }
        r.qtd += l.qtd; r.faturamento = r2(r.faturamento + l.receita); r.custo = r2(r.custo + l.custo); r.lucro = r2(r.faturamento - r.custo)
        map.set(l.product_id ?? l.nome, r)
      }
      return wait([...map.values()].map((r) => (adm ? r : { ...r, custo: null, lucro: null }))
        .sort((a, b) => b.qtd - a.qtd || b.faturamento - a.faturamento))
    },
    async reportSellers(from, to) {
      const adm = isAdmin()
      const ls = lines(scope(null)).filter((l) => l.dia >= from && l.dia <= to)
      const map = new Map<string, any>()
      for (const l of ls) {
        const k = l.seller_id ?? 'none'
        const r = map.get(k) ?? { seller_id: l.seller_id, nome: db.profiles.find((p) => p.id === l.seller_id)?.nome ?? 'Sem vendedor', orders: new Set(), itens: 0, faturamento: 0, custo: 0 }
        r.orders.add(l.order_id); r.itens += l.qtd; r.faturamento += l.receita; r.custo += l.custo
        map.set(k, r)
      }
      return wait([...map.values()].map((r) => ({
        seller_id: r.seller_id, nome: r.nome, pedidos: r.orders.size, itens: r.itens, faturamento: r2(r.faturamento),
        lucro: adm ? r2(r.faturamento - r.custo) : null,
      })).sort((a, b) => b.faturamento - a.faturamento))
    },
    async reportCash(day) {
      if (!isAdmin()) deny()
      const map = new Map<string, any>()
      for (const o of db.orders) {
        if (!PAID.includes(o.status) || !o.pago_em || spDate(o.pago_em) !== day) continue
        const k = (o.seller_id ?? 'none') + o.pago_forma
        const r = map.get(k) ?? { seller_id: o.seller_id, vendedor: db.profiles.find((p) => p.id === o.seller_id)?.nome ?? 'Sem vendedor', forma: o.pago_forma, pagamentos: 0, valor_recebido: 0, by: new Set<string>() }
        r.pagamentos++; r.valor_recebido = r2(r.valor_recebido + (o.pago_valor ?? 0)); r.by.add(db.profiles.find((p) => p.id === o.pago_por)?.nome ?? '—')
        map.set(k, r)
      }
      return wait([...map.values()].map(({ by, ...r }) => ({ ...r, confirmado_por: [...by].join(', ') })))
    },
    async goalsProgress(onlyCurrent = true) {
      const m = me(); if (!m) deny()
      const hoje = spDate(now())
      db.goals ??= []
      const rows = db.goals.filter((g) => g.ativo !== false && (m.role === 'admin' || g.seller_id === m.id || g.seller_id === null))
        .map((g) => {
          const fim = goalEnd(g)
          const ls = lines(g.seller_id).filter((l) => l.dia >= g.inicio && l.dia <= fim)
          const realizado = g.metrica === 'quantidade' ? sum(ls, 'qtd') : r2(sum(ls, 'receita'))
          return { ...g, id: g.id!, vendedor: db.profiles.find((p) => p.id === g.seller_id)?.nome ?? 'Loja (geral)', fim, realizado, pct: Math.round((1000 * realizado) / g.valor_meta) / 10 }
        })
        .filter((g) => !onlyCurrent || (hoje >= g.inicio && hoje <= g.fim))
      return wait(rows)
    },
    async saveGoal(g) {
      if (!isAdmin()) deny()
      db.goals ??= []
      if (g.id) Object.assign(db.goals.find((x) => x.id === g.id)!, g)
      else db.goals.push({ ...g, id: uid(), ativo: true })
      save()
    },
    async deleteGoal(id) {
      if (!isAdmin()) deny()
      db.goals = (db.goals ?? []).filter((g) => g.id !== id); save()
    },
    async savePushSubscription() { /* sem servidor no modo demo */ },
  }
}

async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 900 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = bmp.width * scale; c.height = bmp.height * scale
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/webp', 0.8)
}
