/**
 * Etiqueta SuperFrete direto do painel (só ADM) — traduzida da Edge Function "etiqueta" da v1.
 * Ações: previa · gerar (cria e paga com o saldo) · pagar · atualizar · imprimir · cancelar.
 * Variáveis no Convex: SUPERFRETE_TOKEN (com permissão de etiquetas), SUPERFRETE_USER_AGENT (opcional).
 * Sandbox só desta função: SUPERFRETE_ETIQUETA_SANDBOX=true + SUPERFRETE_SANDBOX_TOKEN.
 */
import { ConvexError, v } from 'convex/values'
import { action, internalMutation, internalQuery } from './_generated/server'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { agora, perfilLogado } from './lib/acesso'
import { config } from './lib/base'

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')
const cut = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n)
const sandbox = () => process.env.SUPERFRETE_ETIQUETA_SANDBOX === 'true' || process.env.SUPERFRETE_SANDBOX === 'true'

function cpfOk(c: string) {
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r }
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10])
}
function cnpjOk(c: string) {
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false
  const dv = (n: number) => { const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * w[i]; const r = s % 11; return r < 2 ? 0 : 11 - r }
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13])
}
const documentoOk = (d: string) => cpfOk(d) || cnpjOk(d)

async function sf(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const token = sandbox() ? process.env.SUPERFRETE_SANDBOX_TOKEN : process.env.SUPERFRETE_TOKEN
  if (!token) throw new ConvexError(sandbox() ? 'Token do sandbox do SuperFrete (SUPERFRETE_SANDBOX_TOKEN) não configurado' : 'Token do SuperFrete não configurado')
  const base = sandbox() ? 'https://sandbox.superfrete.com' : 'https://api.superfrete.com'
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 20000)
  try {
    const r = await fetch(`${base}${path}`, {
      method: init.method ?? 'POST', signal: ctrl.signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': process.env.SUPERFRETE_USER_AGENT ?? 'Elevva Pharma Shop' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
    const text = await r.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = { raw: text } }
    if (!r.ok) {
      const msg = data?.message ?? data?.error ?? data?.errors ?? text
      throw new ConvexError(`SuperFrete ${r.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 400))
    }
    return data
  } finally { clearTimeout(t) }
}

const SERVICO_ID: Record<string, number> = { Sedex: 2, Jadlog: 3 }
const REMETENTE_POR_UF: Record<string, string> = { SP: 'Hellen Nunes', RJ: 'Anna Silva' }   // remetente na etiqueta, pelo estado do centro
const CONTEUDO = { name: 'Personalizado', quantity: '1', unitary_value: '20.00' }            // declaração de conteúdo fixa

type Montado = {
  o: { id: string; codigo: string; status: string; cliente_nome: string; cliente_telefone: string; rastreio: string | null; etiqueta_id: string | null; etiqueta_status: string | null; atualizado_em: string }
  c: { nome: string; cep: string; logradouro: string; numero: string | null; complemento: string | null; bairro: string | null; cidade: string; uf: string }
  e: { cep: string; logradouro: string; numero: string | null; complemento: string | null; bairro: string | null; cidade: string; uf: string }
  customerId: string | null; servico: 'Sedex' | 'Jadlog'; documento: string; remetente: string
  produtos: { quantity: number; height: number; width: number; length: number; weight: number }[]
}

// ───────────── dados (internos) ─────────────

export const ator = internalQuery({
  args: {},
  handler: async (ctx) => {
    const p = await perfilLogado(ctx)
    return p?.role === 'admin' ? { id: p._id as string, nome: p.nome } : null
  },
})

/** Junta o pedido, o cliente e o centro e confere se dá para gerar a etiqueta. */
export const montar = internalQuery({
  args: { orderId: v.string(), documento: v.optional(v.string()) },
  handler: async (ctx, a): Promise<Montado | { erro: string }> => {
    const oid = ctx.db.normalizeId('orders', a.orderId)
    const o = oid && (await ctx.db.get(oid))
    if (!o) return { erro: 'Pedido não encontrado.' }
    if (o.entrega !== 'sedex') return { erro: 'Etiqueta só para pedidos com envio Sedex ou Jadlog.' }
    if (!['pago', 'aguardando_entrega'].includes(o.status)) return { erro: 'Gere a etiqueta depois de confirmar o pagamento do pedido.' }
    if (!o.envio_centro_id) return { erro: 'Escolha de qual centro sai o envio antes de gerar a etiqueta.' }
    const servico = o.frete_sedex_servico === 'Jadlog' ? 'Jadlog' : 'Sedex'
    const c = await ctx.db.get(o.envio_centro_id)
    if (!c) return { erro: 'Centro de envio não encontrado.' }
    if (servico === 'Jadlog' && !c.jadlog_painel) return { erro: `O centro ${c.nome} não envia Jadlog.` }
    const faltaCentro = [!c.logradouro && 'rua', !c.bairro && 'bairro', !c.cidade && 'cidade', !c.uf && 'UF', digits(c.cep).length !== 8 && 'CEP'].filter(Boolean)
    if (faltaCentro.length) return { erro: `Complete o endereço do centro ${c.nome} em Centros de envio: ${faltaCentro.join(', ')}.` }
    const e = (o.endereco ?? {}) as Record<string, string | null>
    const faltaCliente = [!e.logradouro && 'rua', !e.cidade && 'cidade', !e.uf && 'UF', digits(e.cep).length !== 8 && 'CEP'].filter(Boolean)
    if (faltaCliente.length) return { erro: `Endereço do cliente incompleto: ${faltaCliente.join(', ')}.` }
    const cust = o.customer_id ? await ctx.db.get(o.customer_id) : null
    const documento = digits(a.documento ?? '') || digits(o.cliente_documento) || digits(cust?.documento)
    const st = await config(ctx)
    const itens = await ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', o._id)).collect()
    let produtos: Montado['produtos']
    if ((o.frete_cotacao as any)?.pacote_fixo === true) {
      produtos = [{ quantity: 1, height: st.pacote_altura_cm, width: st.pacote_largura_cm, length: st.pacote_comprimento_cm, weight: st.pacote_peso_g / 1000 }]
    } else {
      const prods = new Map<string, Doc<'products'>>()
      for (const i of itens) if (i.product_id) { const p = await ctx.db.get(i.product_id); if (p) prods.set(i.product_id, p) }
      const semMedida = [...prods.values()].filter((p) => !(Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0))
      if (semMedida.length || itens.some((i) => !i.product_id || !prods.has(i.product_id))) {
        return { erro: `Produto sem peso ou medidas: ${semMedida.map((p) => p.nome).join(', ') || 'confira os produtos'}.` }
      }
      produtos = itens.map((i) => {
        const p = prods.get(i.product_id!)!
        return { quantity: i.qtd, height: Number(p.altura_cm), width: Number(p.largura_cm), length: Number(p.comprimento_cm), weight: Number(p.peso_g) / 1000 }
      })
    }
    const lojaNome = (st.nome_loja || 'Elevva Pharma Shop').trim()
    const remetente = REMETENTE_POR_UF[(c.uf ?? '').toUpperCase()] ?? (lojaNome.split(/\s+/).length > 1 ? lojaNome : `Loja ${lojaNome}`)
    return {
      o: { id: o._id, codigo: o.codigo, status: o.status, cliente_nome: o.cliente_nome, cliente_telefone: o.cliente_telefone, rastreio: o.rastreio ?? null,
        etiqueta_id: o.etiqueta_id ?? null, etiqueta_status: o.etiqueta_status ?? null, atualizado_em: o.updated_at },
      c: { nome: c.nome, cep: c.cep, logradouro: c.logradouro!, numero: c.numero ?? null, complemento: c.complemento ?? null, bairro: c.bairro ?? null, cidade: c.cidade!, uf: c.uf! },
      e: { cep: e.cep!, logradouro: e.logradouro!, numero: e.numero ?? null, complemento: e.complemento ?? null, bairro: e.bairro ?? null, cidade: e.cidade!, uf: e.uf! },
      customerId: cust?._id ?? null, servico, documento, remetente, produtos,
    }
  },
})

export const pedidoEtiqueta = internalQuery({
  args: { orderId: v.string() },
  handler: async (ctx, a) => {
    const oid = ctx.db.normalizeId('orders', a.orderId)
    const o = oid && (await ctx.db.get(oid))
    return o ? { id: o._id as string, codigo: o.codigo, status: o.status, rastreio: o.rastreio ?? null, etiqueta_id: o.etiqueta_id ?? null, etiqueta_status: o.etiqueta_status ?? null } : null
  },
})

/** Uma trava "gerando" (sem etiqueta gravada) mais velha que isto é de uma execução que morreu: o pedido pode tentar de novo. */
export const LIMITE_TRAVA_MS = 12 * 60_000   // uma ação do Convex vive no máximo 10 min

/** Trava: dois cliques (ou duas pessoas) não geram duas etiquetas pagas para o mesmo pedido. */
export const travar = internalMutation({
  args: { orderId: v.id('orders') },
  handler: async (ctx, a) => {
    const o = await ctx.db.get(a.orderId)
    if (!o) return false
    const travaMorta = o.etiqueta_status === 'gerando' && !o.etiqueta_id && Date.now() - Date.parse(o.updated_at) > LIMITE_TRAVA_MS
    if (o.etiqueta_status && o.etiqueta_status !== 'canceled' && !travaMorta) return false
    await ctx.db.patch(o._id, { etiqueta_status: 'gerando', updated_at: agora() })
    return true
  },
})

/** Trava do pagamento: dois cliques em "Pagar etiqueta" não pagam duas vezes. Só passa de "pending" para "gerando" (em andamento). */
export const travarPagamento = internalMutation({
  args: { orderId: v.id('orders') },
  handler: async (ctx, a) => {
    const o = await ctx.db.get(a.orderId)
    if (!o || o.etiqueta_status !== 'pending') return false
    await ctx.db.patch(o._id, { etiqueta_status: 'gerando', updated_at: agora() })
    return true
  },
})

const vPatch = v.object({
  etiqueta_status: v.optional(v.union(v.string(), v.null())), etiqueta_erro: v.optional(v.union(v.string(), v.null())), etiqueta_id: v.optional(v.string()),
  etiqueta_servico: v.optional(v.string()), etiqueta_valor: v.optional(v.number()), etiqueta_gerada_em: v.optional(v.string()),
  etiqueta_gerada_por: v.optional(v.id('profiles')), cliente_documento: v.optional(v.string()), rastreio: v.optional(v.union(v.string(), v.null())),
})
export const salvar = internalMutation({
  args: { orderId: v.id('orders'), patch: vPatch, customerId: v.optional(v.union(v.id('customers'), v.null())),
    evento: v.optional(v.object({ atorId: v.id('profiles'), atorNome: v.string(), acao: v.optional(v.string()), depois: v.optional(v.any()), nota: v.optional(v.string()) })) },
  handler: async (ctx, a) => {
    const o = await ctx.db.get(a.orderId)
    if (!o) return
    await ctx.db.patch(o._id, { ...a.patch, updated_at: agora() })
    if (a.customerId && a.patch.cliente_documento) await ctx.db.patch(a.customerId, { documento: a.patch.cliente_documento })
    if (a.evento?.acao) {
      await ctx.db.insert('audit_log', { ator_id: a.evento.atorId, ator_nome: a.evento.atorNome, acao: a.evento.acao, entidade: 'pedido', entidade_id: o.codigo,
        antes: null, depois: a.evento.depois ?? null, created_at: agora() })
    }
    if (a.evento?.nota) {
      await ctx.db.insert('order_status_history', { order_id: o._id, de: o.status, para: o.status, user_id: a.evento.atorId, nota: a.evento.nota, created_at: agora() })
    }
  },
})

// ───────────── ação ─────────────

type Resposta = Record<string, unknown>
const falha = (mensagem: string): Resposta => ({ erro: true, mensagem })

export const executar = action({
  args: { acao: v.string(), orderId: v.string(), documento: v.optional(v.string()), motivo: v.optional(v.string()) },
  handler: async (ctx, a): Promise<Resposta> => {
    const eu: { id: string; nome: string } | null = await ctx.runQuery(internal.etiqueta.ator, {})
    if (!eu) return falha('Apenas ADM pode gerar etiquetas.')
    const atorId = eu.id as Id<'profiles'>
    const ev = (extra: { acao?: string; depois?: unknown; nota?: string }) => ({ atorId, atorNome: eu.nome, ...extra })
    try {
      if (a.acao === 'previa' || a.acao === 'gerar') {
        const m: Montado | { erro: string } = await ctx.runQuery(internal.etiqueta.montar, { orderId: a.orderId, documento: a.documento })
        if ('erro' in m) return falha(m.erro)
        const oid = m.o.id as Id<'orders'>
        const travaMorta = m.o.etiqueta_status === 'gerando' && !m.o.etiqueta_id && Date.now() - Date.parse(m.o.atualizado_em) > LIMITE_TRAVA_MS
        if (m.o.etiqueta_status === 'gerando' && !travaMorta) return falha('A etiqueta deste pedido já está sendo gerada. Aguarde e atualize.')
        if (m.o.etiqueta_id && m.o.etiqueta_status !== 'canceled') return falha('Este pedido já tem etiqueta. Use imprimir, atualizar ou cancelar.')
        // valor e pacote do serviço (o pacote devolvido pelo cálculo é o que a etiqueta usa)
        const lista = await sf('/api/v0/calculator', { body: {
          from: { postal_code: digits(m.c.cep) }, to: { postal_code: digits(m.e.cep) }, services: String(SERVICO_ID[m.servico]),
          options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false }, products: m.produtos,
        } })
        const s = (Array.isArray(lista) ? lista : []).find((x: any) => Number(x.id) === SERVICO_ID[m.servico] && !x.has_error && !x.error && Number(x.price) > 0)
        if (!s) throw new ConvexError(`${m.servico} não atende este trecho agora.`)
        const pk = s.packages?.[0] ?? {}
        const volumes = { height: Number(pk.dimensions?.height), width: Number(pk.dimensions?.width), length: Number(pk.dimensions?.length), weight: Number(pk.weight) }
        if (![volumes.height, volumes.width, volumes.length, volumes.weight].every((n) => n > 0)) throw new ConvexError('O SuperFrete não devolveu as medidas do pacote.')
        const valor = Number(s.price), prazo = Number(s.delivery_time ?? s.delivery_range?.max ?? 0)
        if (a.acao === 'previa') {
          return { servico: m.servico, valor, prazo_dias: prazo, centro: m.c.nome,
            remetente: `${m.remetente} · ${m.c.logradouro}${m.c.numero ? `, ${m.c.numero}` : ''} · ${m.c.cidade}/${m.c.uf}`,
            destinatario: `${m.o.cliente_nome} · ${m.e.logradouro}${m.e.numero ? `, ${m.e.numero}` : ''} · ${m.e.cidade}/${m.e.uf}`,
            documento_salvo: m.documento ? `${m.documento.slice(0, 3)}…${m.documento.slice(-2)}` : null,
            aviso_numero_centro: m.c.numero ? null : `O centro ${m.c.nome} está sem número no endereço (a etiqueta sai sem número).`,
            conteudo: '1 item Personalizado · R$ 20,00', sandbox: sandbox() }
        }
        if (!documentoOk(m.documento)) return falha('Informe um CPF ou CNPJ válido do cliente (obrigatório para a etiqueta).')
        const tel = digits(m.o.cliente_telefone).slice(-11)
        const antes = m.o.etiqueta_status
        if (!(await ctx.runMutation(internal.etiqueta.travar, { orderId: oid }))) return falha('A etiqueta deste pedido já está sendo gerada. Aguarde e atualize.')
        let carrinho: any
        let etiquetaId = ''
        let gravouId = false
        // devolve o pedido ao estado de antes da trava (o botão volta e dá para tentar de novo); nunca esconde o erro original
        const destravar = async (erro: string) => {
          try { await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid, patch: { etiqueta_status: antes, etiqueta_erro: erro.slice(0, 400) } }) }
          catch (e2) { console.error('etiqueta: não consegui destravar o pedido', a.orderId, e2) }
        }
        try {
          carrinho = await sf('/api/v0/cart', { body: {
            from: { name: cut(m.remetente, 50), address: cut(m.c.logradouro, 50), complement: cut(m.c.complemento, 20), number: cut(m.c.numero, 10),
              district: cut(m.c.bairro || 'NA', 60), city: cut(m.c.cidade, 50), state_abbr: m.c.uf.toUpperCase(), postal_code: digits(m.c.cep) },
            to: { name: cut(m.o.cliente_nome, 50), address: cut(m.e.logradouro, 50), complement: cut(m.e.complemento, 20), number: cut(m.e.numero, 10),
              district: cut(m.e.bairro || 'NA', 50), city: cut(m.e.cidade, 50), state_abbr: m.e.uf.toUpperCase(), postal_code: digits(m.e.cep),
              document: m.documento, ...(tel.length === 11 ? { phone: tel } : {}) },
            service: SERVICO_ID[m.servico], products: [CONTEUDO], volumes,
            options: { insurance_value: null, receipt: false, own_hand: false, non_commercial: true }, platform: 'Elevva Pharma Shop',
          } })
          if (!carrinho?.id) throw new ConvexError('O SuperFrete não devolveu o número da etiqueta.')
          etiquetaId = String(carrinho.id)
          // grava o número da etiqueta e mantém o pedido "gerando" até o pagamento terminar (um "Pagar" nesse meio tempo é recusado)
          await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid, customerId: (m.customerId as Id<'customers'> | null) ?? null,
            patch: { cliente_documento: m.documento, etiqueta_id: etiquetaId, etiqueta_status: 'gerando', etiqueta_servico: m.servico,
              etiqueta_valor: Number(carrinho?.price ?? valor), etiqueta_gerada_em: agora(), etiqueta_gerada_por: atorId, etiqueta_erro: null },
            evento: ev({ acao: 'etiqueta_criada', depois: { etiqueta: etiquetaId, servico: m.servico, valor: carrinho?.price ?? valor, centro: m.c.nome } }) })
          gravouId = true
        } catch (e) {
          const msg = String((e as Error)?.message ?? e)
          if (carrinho?.id && !gravouId) {
            // o SuperFrete criou a etiqueta mas a gravação aqui falhou: o pedido não pode ficar preso em "gerando" nem a etiqueta ficar perdida
            console.error('etiqueta: criada no SuperFrete mas não gravada aqui', a.orderId, carrinho.id, e)
            await destravar(`A etiqueta ${carrinho.id} foi criada no SuperFrete mas não foi gravada aqui (${msg}). Cancele-a no painel do SuperFrete antes de tentar de novo.`)
          } else await destravar(msg)
          throw e
        }
        try {
          const pg = await sf('/api/v0/checkout', { body: { orders: [etiquetaId] } })
          const info = pg?.purchase?.orders?.find?.((x: any) => x.id === etiquetaId) ?? pg?.purchase?.orders?.[0] ?? {}
          const tracking = info?.tracking ? String(info.tracking) : null
          await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid,
            patch: { etiqueta_status: 'released', etiqueta_valor: Number(info?.price ?? carrinho?.price ?? valor), ...(tracking && !m.o.rastreio ? { rastreio: tracking } : {}) },
            evento: ev({ acao: 'etiqueta_paga', depois: { etiqueta: etiquetaId, tracking }, nota: `Etiqueta ${m.servico} gerada e paga · ${m.c.nome}${tracking ? ` · rastreio ${tracking}` : ''}` }) })
          return { ok: true, etiqueta_id: etiquetaId, status: 'released', tracking, valor: Number(info?.price ?? carrinho?.price ?? valor) }
        } catch (e) {
          const msg = String((e as Error).message)
          await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid, patch: { etiqueta_status: 'pending', etiqueta_erro: `Pagamento: ${msg}`.slice(0, 400) },
            evento: ev({ nota: `Etiqueta ${m.servico} criada, aguardando pagamento no SuperFrete` }) })
          return { ok: true, etiqueta_id: etiquetaId, status: 'pending',
            aviso: `A etiqueta foi criada, mas o pagamento não passou (${msg}). Coloque saldo na carteira SuperFrete e toque em "Pagar etiqueta", ou pague pelo painel do SuperFrete.` }
        }
      }

      const o: { id: string; codigo: string; status: string; rastreio: string | null; etiqueta_id: string | null; etiqueta_status: string | null } | null =
        await ctx.runQuery(internal.etiqueta.pedidoEtiqueta, { orderId: a.orderId })
      if (!o?.etiqueta_id) return falha('Este pedido ainda não tem etiqueta.')
      const oid = o.id as Id<'orders'>
      if (a.acao === 'pagar') {
        if (o.etiqueta_status === 'released') return falha('Esta etiqueta já foi paga.')
        // só um pagamento por vez: o segundo clique (ou a segunda pessoa) é recusado em vez de pagar de novo
        if (!(await ctx.runMutation(internal.etiqueta.travarPagamento, { orderId: oid }))) return falha('Esta etiqueta não está aguardando pagamento, ou o pagamento já está sendo feito. Aguarde e atualize.')
        try {
          const pg = await sf('/api/v0/checkout', { body: { orders: [o.etiqueta_id] } })
          const info = pg?.purchase?.orders?.[0] ?? {}
          const tracking = info?.tracking ? String(info.tracking) : null
          await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid,
            patch: { etiqueta_status: 'released', etiqueta_erro: null, ...(info?.price ? { etiqueta_valor: Number(info.price) } : {}), ...(tracking && !o.rastreio ? { rastreio: tracking } : {}) },
            evento: ev({ acao: 'etiqueta_paga', depois: { etiqueta: o.etiqueta_id, tracking }, nota: `Etiqueta paga${tracking ? ` · rastreio ${tracking}` : ''}` }) })
          return { ok: true, status: 'released', tracking }
        } catch (e) {
          // pagamento não passou: volta para "aguardando pagamento" (senão o pedido ficaria preso em "gerando")
          try { await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid, patch: { etiqueta_status: 'pending', etiqueta_erro: `Pagamento: ${String((e as Error)?.message ?? e)}`.slice(0, 400) } }) }
          catch (e2) { console.error('etiqueta: não consegui voltar o pedido para "aguardando pagamento"', a.orderId, e2) }
          throw e
        }
      }
      if (a.acao === 'atualizar') {
        const info = await sf(`/api/v0/order/info/${encodeURIComponent(o.etiqueta_id)}`, { method: 'GET' })
        const status = info?.status ? String(info.status) : o.etiqueta_status
        const tracking = info?.tracking ? String(info.tracking) : null
        await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid,
          patch: { etiqueta_status: status, ...(info?.price ? { etiqueta_valor: Number(info.price) } : {}), ...(tracking && !o.rastreio ? { rastreio: tracking } : {}) } })
        return { ok: true, status, tracking }
      }
      if (a.acao === 'imprimir') {
        if (o.etiqueta_status === 'pending') return falha('Pague a etiqueta antes de imprimir.')
        if (o.etiqueta_status === 'canceled') return falha('Esta etiqueta foi cancelada.')
        const r = await sf('/api/v0/tag/print', { body: { orders: [o.etiqueta_id] } })
        if (!r?.url) throw new ConvexError('O SuperFrete não devolveu o link da etiqueta.')
        return { ok: true, url: r.url }
      }
      if (a.acao === 'cancelar') {
        if (['posted', 'delivered'].includes(String(o.etiqueta_status))) return falha('Etiqueta já postada: não dá mais para cancelar.')
        const motivo = cut(a.motivo || 'Cancelado pelo painel Elevva', 100)
        await sf('/api/v0/order/cancel', { body: { order: { id: o.etiqueta_id, description: motivo } } })
        // envio ainda não liberado: o rastreio era o da etiqueta cancelada → limpa para não ser usado por engano
        await ctx.runMutation(internal.etiqueta.salvar, { orderId: oid,
          patch: { etiqueta_status: 'canceled', etiqueta_erro: null, ...(['pago', 'aguardando_entrega'].includes(o.status) ? { rastreio: null } : {}) },
          evento: ev({ acao: 'etiqueta_cancelada', depois: { etiqueta: o.etiqueta_id, motivo }, nota: `Etiqueta cancelada: ${motivo}` }) })
        return { ok: true, status: 'canceled' }
      }
      return falha('Ação inválida.')
    } catch (e) {
      return falha(String((e as Error)?.message ?? e).slice(0, 400))
    }
  },
})
