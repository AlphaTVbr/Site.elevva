// Etiqueta SuperFrete direto do painel (só ADM). Docs: https://superfrete.readme.io/reference/adicionar-frete-carrinho
// Ações (body.action):
//  • "previa"    → valida o pedido e consulta o valor da etiqueta no SuperFrete (só cálculo, não cria nada)
//  • "gerar"     → cria o frete (POST /api/v0/cart) e paga com o saldo da carteira (POST /api/v0/checkout)
//  • "pagar"     → tenta pagar de novo uma etiqueta que ficou "aguardando pagamento"
//  • "atualizar" → busca status e rastreio (GET /api/v0/order/info/{id})
//  • "imprimir"  → link do PDF (POST /api/v0/tag/print)
//  • "cancelar"  → cancela antes da postagem (POST /api/v0/order/cancel); o valor volta para a carteira
// Secrets: SUPERFRETE_TOKEN (com permissão de etiquetas), SUPERFRETE_USER_AGENT (opcional).
// Sandbox SÓ desta função (não afeta o frete do site): SUPERFRETE_ETIQUETA_SANDBOX=true + SUPERFRETE_SANDBOX_TOKEN (token da conta sandbox).
// Pedido do "Novo pedido" do ADM (cotação com pacote_fixo): usa o peso e as medidas fixos de Configurações, como na cotação.
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const falha = (mensagem: string, status = 400) => json({ erro: true, mensagem }, status)

const URL_ = Deno.env.get('SUPABASE_URL')!
const db = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const SANDBOX = Deno.env.get('SUPERFRETE_ETIQUETA_SANDBOX') === 'true' || Deno.env.get('SUPERFRETE_SANDBOX') === 'true'
const BASE = SANDBOX ? 'https://sandbox.superfrete.com' : 'https://api.superfrete.com'
const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')
const cut = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n)

// ---------- CPF / CNPJ ----------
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

// ---------- SuperFrete ----------
async function sf(path: string, init: { method?: string; body?: unknown } = {}) {
  const token = SANDBOX ? Deno.env.get('SUPERFRETE_SANDBOX_TOKEN') : Deno.env.get('SUPERFRETE_TOKEN')
  if (!token) throw new Error(SANDBOX ? 'Token do sandbox do SuperFrete (SUPERFRETE_SANDBOX_TOKEN) não configurado' : 'Token do SuperFrete não configurado')
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 20000)
  try {
    const r = await fetch(`${BASE}${path}`, {
      method: init.method ?? 'POST', signal: ctrl.signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': Deno.env.get('SUPERFRETE_USER_AGENT') ?? 'Elevva Pharma Shop' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
    const text = await r.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = { raw: text } }
    if (!r.ok) {
      const msg = data?.message ?? data?.error ?? data?.errors ?? text
      throw new Error(`SuperFrete ${r.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 400))
    }
    return data
  } finally { clearTimeout(t) }
}

const SERVICO_ID: Record<string, number> = { Sedex: 2, Jadlog: 3 }
// Remetente que aparece na etiqueta, pelo estado do centro de envio (outros estados: nome da loja)
const REMETENTE_POR_UF: Record<string, string> = { SP: 'Hellen Nunes', RJ: 'Anna Silva' }
// Declaração de conteúdo: sempre 1 item "Personalizado" de R$ 20,00 (não lista os produtos do pedido)
const CONTEUDO = { name: 'Personalizado', quantity: '1', unitary_value: '20.00' }

/** Junta o pedido, o cliente e o centro e confere se dá para gerar a etiqueta. */
async function montar(orderId: string, documentoInformado?: string) {
  const { data: o } = await db.from('orders').select('*, order_items(nome, qtd, preco_unit, product_id)').eq('id', orderId).maybeSingle()
  if (!o) return { erro: 'Pedido não encontrado.' }
  if (o.entrega !== 'sedex') return { erro: 'Etiqueta só para pedidos com envio Sedex ou Jadlog.' }
  if (!['pago', 'aguardando_entrega'].includes(o.status)) return { erro: 'Gere a etiqueta depois de confirmar o pagamento do pedido.' }
  if (!o.envio_centro_id) return { erro: 'Escolha de qual centro sai o envio antes de gerar a etiqueta.' }
  const servico = o.frete_sedex_servico === 'Jadlog' ? 'Jadlog' : 'Sedex'

  const [{ data: c }, { data: cust }, { data: st }] = await Promise.all([
    db.from('shipping_centers').select('*').eq('id', o.envio_centro_id).maybeSingle(),
    o.customer_id ? db.from('customers').select('id, documento').eq('id', o.customer_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('settings').select('nome_loja,pacote_peso_g,pacote_altura_cm,pacote_largura_cm,pacote_comprimento_cm').eq('id', 1).single(),
  ])
  if (!c) return { erro: 'Centro de envio não encontrado.' }
  if (servico === 'Jadlog' && !c.jadlog_painel) return { erro: `O centro ${c.nome} não envia Jadlog.` }
  const faltaCentro = [!c.logradouro && 'rua', !c.bairro && 'bairro', !c.cidade && 'cidade', !c.uf && 'UF', digits(c.cep).length !== 8 && 'CEP'].filter(Boolean)
  if (faltaCentro.length) return { erro: `Complete o endereço do centro ${c.nome} em Centros de envio: ${faltaCentro.join(', ')}.` }

  const e = o.endereco ?? {}
  const faltaCliente = [!e.logradouro && 'rua', !e.cidade && 'cidade', !e.uf && 'UF', digits(e.cep).length !== 8 && 'CEP'].filter(Boolean)
  if (faltaCliente.length) return { erro: `Endereço do cliente incompleto: ${faltaCliente.join(', ')}.` }

  const documento = digits(documentoInformado ?? '') || digits(o.cliente_documento) || digits(cust?.documento)
  const itens = (o.order_items ?? []) as { nome: string; qtd: number; preco_unit: number; product_id: string }[]
  // pedido do "Novo pedido" do ADM: mesmo pacote fixo usado na cotação (o valor da etiqueta bate com o que foi cotado)
  const pacoteFixo = o.frete_cotacao?.pacote_fixo === true
  let produtos: { quantity: number; height: number; width: number; length: number; weight: number }[]
  if (pacoteFixo) {
    produtos = [{ quantity: 1, height: Number(st?.pacote_altura_cm ?? 9), width: Number(st?.pacote_largura_cm ?? 8), length: Number(st?.pacote_comprimento_cm ?? 13), weight: Number(st?.pacote_peso_g ?? 300) / 1000 }]
  } else {
    const { data: prods } = await db.from('products').select('id, nome, peso_g, altura_cm, largura_cm, comprimento_cm').in('id', itens.map((i) => i.product_id))
    const semMedida = (prods ?? []).filter((p) => !(Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0))
    if (semMedida.length || (prods ?? []).length !== new Set(itens.map((i) => i.product_id)).size) return { erro: `Produto sem peso ou medidas: ${semMedida.map((p) => p.nome).join(', ') || 'confira os produtos'}.` }
    produtos = itens.map((i) => {
      const p = prods!.find((x) => x.id === i.product_id)!
      return { quantity: i.qtd, height: Number(p.altura_cm), width: Number(p.largura_cm), length: Number(p.comprimento_cm), weight: Number(p.peso_g) / 1000 }
    })
  }
  const lojaNome = String(st?.nome_loja ?? 'Elevva Pharma Shop').trim()
  const remetente = REMETENTE_POR_UF[String(c.uf ?? '').toUpperCase()] ?? (lojaNome.split(/\s+/).length > 1 ? lojaNome : `Loja ${lojaNome}`)
  return { o, c, e, cust, servico, documento, itens, produtos, remetente }
}

/** Valor e pacote do serviço (o pacote devolvido pelo cálculo é o que a etiqueta precisa usar). */
async function cotar(m: Exclude<Awaited<ReturnType<typeof montar>>, { erro: string }>) {
  const lista = await sf('/api/v0/calculator', {
    body: {
      from: { postal_code: digits(m.c.cep) }, to: { postal_code: digits(m.e.cep) }, services: String(SERVICO_ID[m.servico]),
      options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false }, products: m.produtos,
    },
  }) as any[]
  const s = (Array.isArray(lista) ? lista : []).find((x) => Number(x.id) === SERVICO_ID[m.servico] && !x.has_error && !x.error && Number(x.price) > 0)
  if (!s) throw new Error(`${m.servico} não atende este trecho agora.`)
  const pk = s.packages?.[0] ?? {}
  const volumes = { height: Number(pk.dimensions?.height), width: Number(pk.dimensions?.width), length: Number(pk.dimensions?.length), weight: Number(pk.weight) }
  if (![volumes.height, volumes.width, volumes.length, volumes.weight].every((n) => n > 0)) throw new Error('O SuperFrete não devolveu as medidas do pacote.')
  return { valor: Number(s.price), prazo: Number(s.delivery_time ?? s.delivery_range?.max ?? 0), volumes }
}

async function salvar(orderId: string, patch: Record<string, unknown>) {
  const { error } = await db.from('orders').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', orderId)
  if (error) throw new Error(`Falha ao gravar no pedido: ${error.message}`)
}
async function registrar(uid: string, nome: string, acao: string, codigo: string, depois: unknown) {
  await db.from('audit_log').insert({ ator_id: uid, ator_nome: nome, acao, entidade: 'pedido', entidade_id: codigo, depois })
}
async function historico(orderId: string, status: string, uid: string, nota: string) {
  await db.from('order_status_history').insert({ order_id: orderId, de: status, para: status, user_id: uid, nota })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    // só ADM
    const auth = req.headers.get('Authorization') ?? ''
    const userDb = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
    const { data: isAdmin } = await userDb.rpc('is_admin')
    if (isAdmin !== true) return falha('Apenas ADM pode gerar etiquetas.', 403)
    const { data: u } = await userDb.auth.getUser()
    const uid = u.user!.id
    const { data: me } = await db.from('profiles').select('nome').eq('id', uid).single()
    const ator = me?.nome ?? 'ADM'

    const body = await req.json().catch(() => ({}))
    const action = String(body.action ?? '')
    const orderId = String(body.order_id ?? '')
    if (!orderId) return falha('Pedido não informado.')

    if (action === 'previa' || action === 'gerar') {
      const m = await montar(orderId, body.documento)
      if ('erro' in m) return falha(m.erro!)
      if (m.o.etiqueta_status === 'gerando') return falha('A etiqueta deste pedido já está sendo gerada. Aguarde e atualize.')
      if (m.o.etiqueta_id && m.o.etiqueta_status !== 'canceled') return falha('Este pedido já tem etiqueta. Use imprimir, atualizar ou cancelar.')
      const q = await cotar(m)
      const resumo = {
        servico: m.servico, valor: q.valor, prazo_dias: q.prazo, centro: m.c.nome,
        remetente: `${m.remetente} · ${m.c.logradouro}${m.c.numero ? `, ${m.c.numero}` : ''} · ${m.c.cidade}/${m.c.uf}`,
        destinatario: `${m.o.cliente_nome} · ${m.e.logradouro}${m.e.numero ? `, ${m.e.numero}` : ''} · ${m.e.cidade}/${m.e.uf}`,
        documento_salvo: m.documento ? `${m.documento.slice(0, 3)}…${m.documento.slice(-2)}` : null,
        aviso_numero_centro: m.c.numero ? null : `O centro ${m.c.nome} está sem número no endereço (a etiqueta sai sem número).`,
        conteudo: '1 item Personalizado · R$ 20,00',
        sandbox: SANDBOX,
      }
      if (action === 'previa') return json(resumo)

      // ---- gerar de verdade ----
      if (!documentoOk(m.documento)) return falha('Informe um CPF ou CNPJ válido do cliente (obrigatório para a etiqueta).')
      const tel = digits(m.o.cliente_telefone).slice(-11)
      // trava: dois cliques (ou duas pessoas) não geram duas etiquetas pagas para o mesmo pedido
      const antes = m.o.etiqueta_status ?? null
      const { data: trava } = await db.from('orders').update({ etiqueta_status: 'gerando' }).eq('id', orderId)
        .or('etiqueta_status.is.null,etiqueta_status.eq.canceled').select('id')
      if (!trava?.length) return falha('A etiqueta deste pedido já está sendo gerada. Aguarde e atualize.')
      let carrinho: any
      try {
        carrinho = await sf('/api/v0/cart', {
        body: {
          from: { name: cut(m.remetente, 50), address: cut(m.c.logradouro, 50), complement: cut(m.c.complemento, 20), number: cut(m.c.numero, 10),
            district: cut(m.c.bairro || 'NA', 60), city: cut(m.c.cidade, 50), state_abbr: String(m.c.uf).toUpperCase(), postal_code: digits(m.c.cep) },
          to: { name: cut(m.o.cliente_nome, 50), address: cut(m.e.logradouro, 50), complement: cut(m.e.complemento, 20), number: cut(m.e.numero, 10),
            district: cut(m.e.bairro || 'NA', 50), city: cut(m.e.cidade, 50), state_abbr: String(m.e.uf).toUpperCase(), postal_code: digits(m.e.cep),
            document: m.documento, ...(tel.length === 11 ? { phone: tel } : {}) },
          service: SERVICO_ID[m.servico],
          products: [CONTEUDO],
          volumes: q.volumes,
          options: { insurance_value: null, receipt: false, own_hand: false, non_commercial: true },
          platform: 'Elevva Pharma Shop',
        },
        })
        if (!carrinho?.id) throw new Error('O SuperFrete não devolveu o número da etiqueta.')
      } catch (e) {
        await salvar(orderId, { etiqueta_status: antes, etiqueta_erro: String((e as Error).message).slice(0, 400) })   // destrava
        throw e
      }
      const etiquetaId = String(carrinho.id)
      // guarda o CPF/CNPJ no pedido e no cliente (próximas etiquetas já vêm preenchidas)
      await salvar(orderId, { cliente_documento: m.documento, etiqueta_id: etiquetaId, etiqueta_status: 'pending', etiqueta_servico: m.servico,
        etiqueta_valor: Number(carrinho?.price ?? q.valor), etiqueta_gerada_em: new Date().toISOString(), etiqueta_gerada_por: uid, etiqueta_erro: null })
      if (m.cust?.id) await db.from('customers').update({ documento: m.documento }).eq('id', m.cust.id)
      await registrar(uid, ator, 'etiqueta_criada', m.o.codigo, { etiqueta: etiquetaId, servico: m.servico, valor: carrinho?.price ?? q.valor, centro: m.c.nome })

      // paga com o saldo
      try {
        const pg = await sf('/api/v0/checkout', { body: { orders: [etiquetaId] } })
        const info = pg?.purchase?.orders?.find?.((x: any) => x.id === etiquetaId) ?? pg?.purchase?.orders?.[0] ?? {}
        const tracking = info?.tracking ? String(info.tracking) : null
        await salvar(orderId, { etiqueta_status: 'released', etiqueta_valor: Number(info?.price ?? carrinho?.price ?? q.valor), ...(tracking && !m.o.rastreio ? { rastreio: tracking } : {}) })
        await historico(orderId, m.o.status, uid, `Etiqueta ${m.servico} gerada e paga · ${m.c.nome}${tracking ? ` · rastreio ${tracking}` : ''}`)
        await registrar(uid, ator, 'etiqueta_paga', m.o.codigo, { etiqueta: etiquetaId, tracking })
        return json({ ok: true, etiqueta_id: etiquetaId, status: 'released', tracking, valor: info?.price ?? carrinho?.price ?? q.valor })
      } catch (e) {
        const msg = String((e as Error).message)
        await salvar(orderId, { etiqueta_erro: `Pagamento: ${msg}`.slice(0, 400) })
        await historico(orderId, m.o.status, uid, `Etiqueta ${m.servico} criada, aguardando pagamento no SuperFrete`)
        return json({ ok: true, etiqueta_id: etiquetaId, status: 'pending', aviso: `A etiqueta foi criada, mas o pagamento não passou (${msg}). Coloque saldo na carteira SuperFrete e toque em "Pagar etiqueta", ou pague pelo painel do SuperFrete.` })
      }
    }

    // ações sobre uma etiqueta existente
    const { data: o } = await db.from('orders').select('id, codigo, status, rastreio, etiqueta_id, etiqueta_status, etiqueta_servico').eq('id', orderId).maybeSingle()
    if (!o?.etiqueta_id) return falha('Este pedido ainda não tem etiqueta.')

    if (action === 'pagar') {
      const pg = await sf('/api/v0/checkout', { body: { orders: [o.etiqueta_id] } })
      const info = pg?.purchase?.orders?.[0] ?? {}
      const tracking = info?.tracking ? String(info.tracking) : null
      await salvar(orderId, { etiqueta_status: 'released', etiqueta_erro: null, ...(info?.price ? { etiqueta_valor: Number(info.price) } : {}), ...(tracking && !o.rastreio ? { rastreio: tracking } : {}) })
      await historico(orderId, o.status, uid, `Etiqueta paga${tracking ? ` · rastreio ${tracking}` : ''}`)
      await registrar(uid, ator, 'etiqueta_paga', o.codigo, { etiqueta: o.etiqueta_id, tracking })
      return json({ ok: true, status: 'released', tracking })
    }
    if (action === 'atualizar') {
      const info = await sf(`/api/v0/order/info/${encodeURIComponent(o.etiqueta_id)}`, { method: 'GET' })
      const status = info?.status ? String(info.status) : o.etiqueta_status
      const tracking = info?.tracking ? String(info.tracking) : null
      await salvar(orderId, { etiqueta_status: status, ...(info?.price ? { etiqueta_valor: Number(info.price) } : {}), ...(tracking && !o.rastreio ? { rastreio: tracking } : {}) })
      return json({ ok: true, status, tracking })
    }
    if (action === 'imprimir') {
      if (o.etiqueta_status === 'pending') return falha('Pague a etiqueta antes de imprimir.')
      if (o.etiqueta_status === 'canceled') return falha('Esta etiqueta foi cancelada.')
      const r = await sf('/api/v0/tag/print', { body: { orders: [o.etiqueta_id] } })
      if (!r?.url) throw new Error('O SuperFrete não devolveu o link da etiqueta.')
      return json({ ok: true, url: r.url })
    }
    if (action === 'cancelar') {
      if (['posted', 'delivered'].includes(String(o.etiqueta_status))) return falha('Etiqueta já postada: não dá mais para cancelar.')
      const motivo = cut(body.motivo || 'Cancelado pelo painel Elevva', 100)
      await sf('/api/v0/order/cancel', { body: { order: { id: o.etiqueta_id, description: motivo } } })
      // envio ainda não liberado: o rastreio era o da etiqueta cancelada → limpa para não ser usado por engano
      await salvar(orderId, { etiqueta_status: 'canceled', etiqueta_erro: null, ...(['pago', 'aguardando_entrega'].includes(o.status) ? { rastreio: null } : {}) })
      await historico(orderId, o.status, uid, `Etiqueta cancelada: ${motivo}`)
      await registrar(uid, ator, 'etiqueta_cancelada', o.codigo, { etiqueta: o.etiqueta_id, motivo })
      return json({ ok: true, status: 'canceled' })
    }
    return falha('Ação inválida.')
  } catch (e) {
    return falha(String((e as Error)?.message ?? e).slice(0, 400), 502)
  }
})
