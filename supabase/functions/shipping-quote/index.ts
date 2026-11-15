// Módulo de frete (servidor). Ações:
//  • "options" (só equipe, painel): Sedex de todos os centros, Jadlog só dos centros com "jadlog_painel", + motoboy.
//    O site do cliente NUNCA recebe Jadlog: só Sedex e motoboy (ação "quote").
//  • "quote" (padrão, público): CEP + carrinho → motoboy (até o raio de um centro) ou Sedex (melhor entre os centros)
//    ou "a combinar" quando algo falha. Guarda a cotação e devolve quote_id (o pedido só aceita esse id).
//  • "geocode_center" (só ADM): calcula latitude/longitude de um centro de envio a partir do CEP.
//
// Secrets (Supabase › Edge Functions › Secrets):
//   SUPERFRETE_TOKEN            token da API do SuperFrete
//   SUPERFRETE_USER_AGENT       opcional, ex.: "Elevva Pharma Shop (contato@seudominio)"
//   SUPERFRETE_SANDBOX=true     opcional, para testar no sandbox
//   MELHOR_ENVIO_TOKEN / MELHOR_ENVIO_USER_AGENT / MELHOR_ENVIO_SANDBOX   alternativa
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const URL_ = Deno.env.get('SUPABASE_URL')!
const db = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const UA_GEO = 'ElevvaPharmaShop/1.0 (frete)'
const TIMEOUT_MS = 8000
const VALIDO_PARA_PEDIDO_MIN = 120

type Center = { id: string; nome: string; cep: string; cidade: string | null; uf: string | null; lat: number | null; lng: number | null; ordem: number; raio_motoboy_km: number }
type Quote = { valor: number; prazo_dias: number; servico: string; provedor: string }
type Item = { product_id: string; qtd: number }

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')

function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`tempo esgotado (${ms / 1000}s)`)), ms))])
}

async function logError(etapa: string, mensagem: string, extra: { cep?: string; centro_id?: string | null; provedor?: string; detalhe?: unknown } = {}) {
  try {
    await db.from('shipping_errors').insert({ etapa, mensagem: mensagem.slice(0, 500), cep: extra.cep ?? null, centro_id: extra.centro_id ?? null, provedor: extra.provedor ?? null, detalhe: extra.detalhe ?? null })
  } catch { /* registrar erro nunca pode derrubar a cotação */ }
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// ---------- CEP → endereço e coordenadas ----------
async function viaCep(cep: string) {
  const r = await withTimeout(fetch(`https://viacep.com.br/ws/${cep}/json/`))
  if (!r.ok) throw new Error(`ViaCEP ${r.status}`)
  const j = await r.json()
  return j?.erro ? null : j as { logradouro: string; bairro: string; localidade: string; uf: string; estado?: string }
}

async function geocodeCep(cep: string, gravarCache = true): Promise<{ lat: number; lng: number; fonte: string } | null> {
  const { data: hit } = await db.from('cep_geocache').select('lat,lng,fonte').eq('cep', cep).maybeSingle()
  if (hit) return { lat: hit.lat, lng: hit.lng, fonte: hit.fonte }
  let found: { lat: number; lng: number; fonte: string } | null = null
  const osm = async (q: string) => {
    const r = await withTimeout(fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&${q}`, { headers: { 'User-Agent': UA_GEO } }))
    const j = r.ok ? await r.json() : []
    return j?.[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null
  }
  let v: Awaited<ReturnType<typeof viaCep>> = null
  try { v = await viaCep(cep) } catch { /* segue */ }
  // Photon (OpenStreetMap, aceita chamadas de servidor). Confere se caiu no estado certo.
  const photon = async (q: string) => {
    const r = await withTimeout(fetch(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': UA_GEO } }))
    const f = r.ok ? (await r.json())?.features?.[0] : null
    if (!f) return null
    const estado = (v?.estado ?? '').toLowerCase()
    if (estado && f.properties?.state && !String(f.properties.state).toLowerCase().includes(estado)) return null
    const [lng, lat] = f.geometry.coordinates
    return { lat: Number(lat), lng: Number(lng) }
  }
  // 1) Rua + bairro + cidade (precisão de rua): Photon, depois Nominatim
  if (v?.localidade && v.logradouro) {
    const tries: (() => Promise<{ lat: number; lng: number } | null>)[] = [
      () => photon(`${v!.logradouro}, ${v!.bairro}, ${v!.localidade}, ${v!.uf}`),
      () => photon(`${v!.logradouro}, ${v!.localidade}, ${v!.uf}`),
      () => osm(`street=${encodeURIComponent(v!.logradouro)}&city=${encodeURIComponent(v!.localidade)}&state=${encodeURIComponent(v!.uf)}`),
    ]
    for (const t of tries) {
      try { const g = await t(); if (g) { found = { ...g, fonte: 'osm' }; break } } catch { /* tenta o próximo */ }
    }
  }
  // 1b) Só bairro + cidade (CEP sem rua, comum em cidades pequenas)
  if (!found && v?.localidade && v.bairro) {
    try { const g = await photon(`${v.bairro}, ${v.localidade}, ${v.uf}`); if (g) found = { ...g, fonte: 'osm-bairro' } } catch { /* segue */ }
  }
  // 2) BrasilAPI (alguns CEPs vêm só com o centro da cidade — por isso fica em 2º)
  if (!found) {
    try {
      const r = await withTimeout(fetch(`https://brasilapi.com.br/api/cep/v2/${cep}`))
      if (r.ok) {
        const c = (await r.json())?.location?.coordinates
        if (c?.latitude && c?.longitude) found = { lat: Number(c.latitude), lng: Number(c.longitude), fonte: 'brasilapi' }
      }
    } catch { /* segue */ }
  }
  // 3) Só a cidade (aproximado)
  if (!found && v?.localidade) {
    try { const g = await photon(`${v.localidade}, ${v.uf}`); if (g) found = { ...g, fonte: 'osm-cidade' } } catch { /* segue */ }
  }
  // só guarda resultado preciso (coordenada só da cidade é usada, mas não fica em cache)
  if (gravarCache && found && found.fonte !== 'osm-cidade') await db.from('cep_geocache').upsert({ cep, lat: found.lat, lng: found.lng, fonte: found.fonte })
  return found
}

// ---------- Provedores de frete ----------
// SuperFrete: serviços 2 = Sedex, 3 = Jadlog (docs: superfrete.readme.io). Devolve todos os que vierem com preço.
async function superFreteServicos(from: string, to: string, products: any[], services: string): Promise<{ list: Quote[]; raw: string }> {
  const token = Deno.env.get('SUPERFRETE_TOKEN')
  if (!token) throw new Error('SUPERFRETE_TOKEN não configurado')
  const base = Deno.env.get('SUPERFRETE_SANDBOX') === 'true' ? 'https://sandbox.superfrete.com' : 'https://api.superfrete.com'
  const r = await withTimeout(fetch(`${base}/api/v0/calculator`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': Deno.env.get('SUPERFRETE_USER_AGENT') ?? 'Elevva Pharma Shop' },
    body: JSON.stringify({
      from: { postal_code: from }, to: { postal_code: to }, services,
      options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false },
      products: products.map((p) => ({ quantity: p.quantity, height: p.height, width: p.width, length: p.length, weight: p.weight })),
    }),
  }))
  const body = await r.text()
  if (!r.ok) throw new Error(`SuperFrete ${r.status}: ${body.slice(0, 200)}`)
  const arr = JSON.parse(body) as any[]
  const list = (Array.isArray(arr) ? arr : [])
    .filter((o) => !o.has_error && !o.error && Number(o.price) > 0)
    .map((o) => {
      const nome = String(o.name ?? '')
      const servico = /sedex/i.test(nome) ? 'Sedex' : /jadlog/i.test(nome) || /jadlog/i.test(String(o.company?.name ?? '')) ? 'Jadlog' : nome || 'Transportadora'
      return { valor: Number(o.price), prazo_dias: Number(o.delivery_time ?? o.delivery_range?.max ?? 0), servico, provedor: 'superfrete' }
    })
  return { list, raw: body }
}
async function quoteSuperFrete(from: string, to: string, products: any[]): Promise<Quote> {
  const { list, raw } = await superFreteServicos(from, to, products, '2')
  const s = list.find((q) => q.servico === 'Sedex')
  if (!s) throw new Error(`SuperFrete sem Sedex para este trecho: ${raw.slice(0, 200)}`)
  return s
}

async function quoteMelhorEnvio(from: string, to: string, products: any[]): Promise<Quote> {
  const token = Deno.env.get('MELHOR_ENVIO_TOKEN')
  if (!token) throw new Error('MELHOR_ENVIO_TOKEN não configurado')
  const base = Deno.env.get('MELHOR_ENVIO_SANDBOX') === 'true' ? 'https://sandbox.melhorenvio.com.br' : 'https://melhorenvio.com.br'
  const r = await withTimeout(fetch(`${base}/api/v2/me/shipment/calculate`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': Deno.env.get('MELHOR_ENVIO_USER_AGENT') ?? 'Elevva Pharma Shop' },
    body: JSON.stringify({ from: { postal_code: from }, to: { postal_code: to }, products: products.map((p, i) => ({ id: String(i), ...p, insurance_value: 0 })), services: '2' }),
  }))
  const body = await r.text()
  if (!r.ok) throw new Error(`Melhor Envio ${r.status}: ${body.slice(0, 200)}`)
  const data = JSON.parse(body)
  const list = Array.isArray(data) ? data : [data]
  const s = list.find((o: any) => !o.error && /sedex/i.test(o.name ?? '') && Number(o.custom_price ?? o.price) > 0)
  if (!s) throw new Error(`Melhor Envio sem Sedex para este trecho: ${body.slice(0, 200)}`)
  return { valor: Number(s.custom_price ?? s.price), prazo_dias: Number(s.custom_delivery_time ?? s.delivery_time ?? 0), servico: 'Sedex', provedor: 'melhorenvio' }
}

// ---------- Cotação ----------
async function handleQuote(body: { cep?: string; items?: Item[] }) {
  const cep = digits(body.cep)
  if (cep.length !== 8) return json({ erro: 'cep_invalido', mensagem: 'CEP inválido. Confira os 8 números.' }, 400)
  const items = (body.items ?? []).filter((i) => i?.product_id && Number(i.qtd) > 0).map((i) => ({ product_id: String(i.product_id), qtd: Math.floor(Number(i.qtd)) }))
  if (!items.length) return json({ erro: 'carrinho_vazio', mensagem: 'Carrinho vazio.' }, 400)
  const itensChave = [...items].sort((a, b) => a.product_id.localeCompare(b.product_id)).map((i) => `${i.product_id}:${i.qtd}`).join(',')

  const [{ data: st }, { data: centersRaw }] = await Promise.all([
    db.from('settings').select('fator_rota,cotacao_cache_min,frete_provedor,frete_simular_falha,frete_preco_teste,updated_at').eq('id', 1).single(),
    db.from('shipping_centers').select('id,nome,cep,cidade,uf,lat,lng,ordem,raio_motoboy_km,updated_at').eq('ativo', true).order('ordem').order('nome'),
  ])
  const fator = Number(st?.fator_rota ?? 1.3)
  const precoTeste = st?.frete_preco_teste === true
  const cacheMin = Number(st?.cotacao_cache_min ?? 10)
  const provedor = (st?.frete_provedor ?? 'superfrete') as 'superfrete' | 'melhorenvio'
  const simular = (st?.frete_simular_falha ?? 'nenhuma') as string
  const centers = (centersRaw ?? []) as (Center & { updated_at: string })[]
  const versao = [st?.updated_at, ...centers.map((c) => c.updated_at)].join('|')
  const chave = `${cep}|${itensChave}|${versao}`

  // cache: mesmo CEP + mesmo carrinho + mesmas configurações
  if (simular === 'nenhuma') {
    const { data: hit } = await db.from('shipping_quotes').select('id,resultado').eq('chave', chave).gt('expira_em', new Date().toISOString())
      .order('expira_em', { ascending: false }).limit(1).maybeSingle()
    if (hit) {
      await db.from('shipping_quotes').update({ valido_ate: new Date(Date.now() + VALIDO_PARA_PEDIDO_MIN * 60_000).toISOString() }).eq('id', hit.id)
      return json({ quote_id: hit.id, ...hit.resultado, cache: true })
    }
  }

  const save = async (resultado: Record<string, unknown>) => {
    const now = Date.now()
    const { data, error } = await db.from('shipping_quotes').insert({
      chave, cep_destino: cep, itens_chave: itensChave, resultado,
      expira_em: new Date(now + cacheMin * 60_000).toISOString(),
      valido_ate: new Date(now + VALIDO_PARA_PEDIDO_MIN * 60_000).toISOString(),
    }).select('id').single()
    if (error) await logError('cotacao', `Falha ao guardar cotação: ${error.message}`, { cep })
    return json({ quote_id: data?.id ?? null, ...resultado })
  }
  const centroOut = (c: Center) => ({ id: c.id, nome: c.nome, cidade: c.cidade, uf: c.uf })
  // frete "a definir": centro = o mais próximo quando der para medir (senão o pedido usa o centro padrão)
  const aCombinar = (motivo: string, perto: Center | null = null, km: number | null = null, cotacoes: unknown[] = []) =>
    save({ modalidade: 'a_combinar', motivo, centro: perto ? centroOut(perto) : null, distancia_km: km, sedex: null, cotacoes })

  if (!centers.length) {
    await logError('configuracao', 'Nenhum centro de envio ativo cadastrado', { cep })
    return aCombinar('Nenhum centro de envio cadastrado')
  }

  // 1) Distância (linha reta × fator de rota) até cada centro com coordenadas
  let dest: { lat: number; lng: number } | null = null
  if (simular === 'coordenadas') {
    await logError('coordenadas', 'Falha simulada na conversão do CEP em coordenadas (modo de teste)', { cep })
  } else {
    try { dest = await geocodeCep(cep) } catch (e) { await logError('coordenadas', String(e), { cep }) }
    if (!dest) await logError('coordenadas', 'Não foi possível converter o CEP em coordenadas', { cep })
  }
  if (!dest) return aCombinar('Não foi possível localizar o CEP')

  const dist = centers.filter((c) => c.lat != null && c.lng != null)
    .map((c) => ({ c, km: Math.round(haversineKm(dest!, { lat: c.lat!, lng: c.lng! }) * fator * 10) / 10 }))
    .sort((a, b) => a.km - b.km)
  const semCoord = centers.filter((c) => c.lat == null || c.lng == null)
  for (const c of semCoord) await logError('configuracao', `Centro "${c.nome}" sem coordenadas: motoboy não é avaliado para ele`, { cep, centro_id: c.id })

  // dentro do raio de algum centro (cada centro tem o seu raio): motoboy, o mais próximo
  const perto = dist.find((d) => d.km <= Number(d.c.raio_motoboy_km ?? 40))
  if (perto) return save({ modalidade: 'motoboy', centro: centroOut(perto.c), distancia_km: perto.km, sedex: null, motivo: null,
    cotacoes: dist.map((d) => ({ centro: d.c.nome, centro_id: d.c.id, distancia_km: d.km, raio_km: Number(d.c.raio_motoboy_km) })) })
  const maisPerto = dist[0] ?? null

  // 2) Sedex: precisa das medidas de todos os produtos
  const { data: prods } = await db.from('products').select('id,nome,peso_g,altura_cm,largura_cm,comprimento_cm').in('id', items.map((i) => i.product_id))
  const semMedida = (prods ?? []).filter((p) => !(Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0))
  if (semMedida.length || (prods ?? []).length !== items.length) {
    await logError('produto_sem_medidas', `Sem peso/medidas: ${semMedida.map((p) => p.nome).join(', ') || 'produto não encontrado'}`, { cep, detalhe: { produtos: semMedida.map((p) => p.id) } })
    return aCombinar('Produto sem peso ou medidas cadastradas', maisPerto?.c ?? null, maisPerto?.km ?? null)
  }
  const pacote = items.map((i) => {
    const p = prods!.find((x) => x.id === i.product_id)!
    return { quantity: i.qtd, height: Number(p.altura_cm), width: Number(p.largura_cm), length: Number(p.comprimento_cm), weight: Number(p.peso_g) / 1000 }
  })

  // Modo de teste (painel): preço simulado pela distância — o centro mais perto sai mais barato. Não usar em produção.
  const cotarTeste = async (c: Center): Promise<Quote> => {
    const km = dist.find((d) => d.c.id === c.id)?.km
    if (km == null) throw new Error('Preço de teste precisa das coordenadas do centro')
    return { valor: Math.round((18 + km * 0.025) * 100) / 100, prazo_dias: 1 + Math.ceil(km / 400), servico: 'Sedex (simulado)', provedor: 'teste' }
  }
  const cotar = precoTeste ? (c: Center) => cotarTeste(c)
    : (c: Center) => (provedor === 'melhorenvio' ? quoteMelhorEnvio : quoteSuperFrete)(c.cep, cep, pacote)
  const results = await Promise.allSettled(centers.map(async (c, idx) => {
    if (simular === 'todos_centros' || (simular === 'primeiro_centro' && idx === 0)) throw new Error('Falha simulada na API de frete (modo de teste)')
    return { c, q: await cotar(c) }
  }))
  const ok: { c: Center; q: Quote }[] = []
  const cotacoes: unknown[] = []
  for (let i = 0; i < results.length; i++) {
    const r = results[i]
    const km = dist.find((d) => d.c.id === centers[i].id)?.km ?? null
    if (r.status === 'fulfilled') {
      ok.push(r.value)
      cotacoes.push({ centro: centers[i].nome, centro_id: centers[i].id, distancia_km: km, valor: r.value.q.valor, prazo_dias: r.value.q.prazo_dias, provedor: r.value.q.provedor })
    } else {
      const msg = String(r.reason?.message ?? r.reason)
      cotacoes.push({ centro: centers[i].nome, centro_id: centers[i].id, distancia_km: km, erro: msg })
      await logError('cotacao', msg, { cep, centro_id: centers[i].id, provedor: precoTeste ? 'teste' : provedor })
    }
  }
  if (!ok.length) return aCombinar('Falha na cotação do Sedex', maisPerto?.c ?? null, maisPerto?.km ?? null, cotacoes)
  ok.sort((a, b) => a.q.valor - b.q.valor || a.q.prazo_dias - b.q.prazo_dias)
  const best = ok[0]
  const kmBest = dist.find((d) => d.c.id === best.c.id)?.km ?? null
  return save({ modalidade: 'sedex', centro: centroOut(best.c), distancia_km: kmBest, motivo: null, sedex: best.q, cotacoes })
}

// ---------- Opções de frete para o painel (equipe) ----------
// Cota Sedex e Jadlog em TODOS os centros e devolve a lista para quem lança o pedido escolher.
// Também diz se o cliente está no raio de motoboy. Guarda a cotação: o pedido só aceita opções desta lista.
// body.pacote === 'padrao' (Novo pedido do ADM): peso e medidas fixos de Configurações, sem depender dos produtos.
// body.salvar === false: só consulta — não grava nada no banco (nem a cotação).
async function handleOptions(req: Request, body: { cep?: string; items?: Item[]; pacote?: string; salvar?: boolean }) {
  const auth = req.headers.get('Authorization') ?? ''
  const userDb = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: isStaff } = await userDb.rpc('is_staff')
  if (isStaff !== true) return json({ erro: 'sem_permissao', mensagem: 'Apenas a equipe.' }, 403)

  const pacoteFixo = body.pacote === 'padrao'
  const salvar = body.salvar !== false
  const cep = digits(body.cep)
  if (cep.length !== 8) return json({ erro: 'cep_invalido', mensagem: 'CEP inválido. Confira os 8 números.' }, 400)
  const items = (body.items ?? []).filter((i) => i?.product_id && Number(i.qtd) > 0).map((i) => ({ product_id: String(i.product_id), qtd: Math.floor(Number(i.qtd)) }))
  if (!items.length && !pacoteFixo) return json({ erro: 'carrinho_vazio', mensagem: 'Carrinho vazio.' }, 400)
  const itensChave = pacoteFixo ? 'pacote-fixo' : [...items].sort((a, b) => a.product_id.localeCompare(b.product_id)).map((i) => `${i.product_id}:${i.qtd}`).join(',')

  const [{ data: st }, { data: centersRaw }, { data: prods }] = await Promise.all([
    db.from('settings').select('fator_rota,frete_provedor,frete_preco_teste,pacote_peso_g,pacote_altura_cm,pacote_largura_cm,pacote_comprimento_cm').eq('id', 1).single(),
    db.from('shipping_centers').select('id,nome,cep,cidade,uf,lat,lng,ordem,raio_motoboy_km,jadlog_painel').eq('ativo', true).order('ordem').order('nome'),
    db.from('products').select('id,nome,peso_g,altura_cm,largura_cm,comprimento_cm').in('id', items.map((i) => i.product_id)),
  ])
  const centers = (centersRaw ?? []) as (Center & { jadlog_painel?: boolean })[]
  // Jadlog só nos centros marcados ("Jadlog no painel"); os outros ficam só com Sedex
  const temJadlog = (c: { jadlog_painel?: boolean }) => c.jadlog_painel === true
  const fator = Number(st?.fator_rota ?? 1.3)
  const precoTeste = st?.frete_preco_teste === true
  const centroOut = (c: Center) => ({ id: c.id, nome: c.nome, cidade: c.cidade, uf: c.uf })

  // motoboy: distância até cada centro
  let dest: { lat: number; lng: number } | null = null
  try { dest = await geocodeCep(cep, salvar) } catch { /* sem motoboy */ }
  const dist = dest ? centers.filter((c) => c.lat != null && c.lng != null)
    .map((c) => ({ c, km: Math.round(haversineKm(dest!, { lat: c.lat!, lng: c.lng! }) * fator * 10) / 10 }))
    .sort((a, b) => a.km - b.km) : []
  const perto = dist.find((d) => d.km <= Number(d.c.raio_motoboy_km ?? 40))
  const motoboy = perto ? { centro: centroOut(perto.c), distancia_km: perto.km } : null

  const opcoes: Record<string, unknown>[] = []
  const erros: { centro: string; erro: string }[] = []
  const semMedida = pacoteFixo ? [] : (prods ?? []).filter((p) => !(Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0))
  if (!pacoteFixo && (semMedida.length || (prods ?? []).length !== items.length)) {
    erros.push({ centro: 'todos', erro: `Sem peso/medidas: ${semMedida.map((p) => p.nome).join(', ') || 'produto não encontrado'}` })
  } else {
    const pacote = pacoteFixo
      ? [{ quantity: 1, height: Number(st?.pacote_altura_cm ?? 9), width: Number(st?.pacote_largura_cm ?? 8), length: Number(st?.pacote_comprimento_cm ?? 13), weight: Number(st?.pacote_peso_g ?? 300) / 1000 }]
      : items.map((i) => {
        const p = prods!.find((x) => x.id === i.product_id)!
        return { quantity: i.qtd, height: Number(p.altura_cm), width: Number(p.largura_cm), length: Number(p.comprimento_cm), weight: Number(p.peso_g) / 1000 }
      })
    const results = await Promise.allSettled(centers.map(async (c) => {
      if (precoTeste) {
        const km = dist.find((d) => d.c.id === c.id)?.km ?? 500
        const sedex = Math.round((18 + km * 0.025) * 100) / 100
        const list: Quote[] = [{ valor: sedex, prazo_dias: 1 + Math.ceil(km / 400), servico: 'Sedex', provedor: 'teste' }]
        if (temJadlog(c)) list.push({ valor: Math.round(sedex * 0.85 * 100) / 100, prazo_dias: 3 + Math.ceil(km / 400), servico: 'Jadlog', provedor: 'teste' })
        return { c, list }
      }
      if ((st?.frete_provedor ?? 'superfrete') === 'melhorenvio') return { c, list: [await quoteMelhorEnvio(c.cep, cep, pacote)] }
      return { c, list: (await superFreteServicos(c.cep, cep, pacote, temJadlog(c) ? '2,3' : '2')).list }
    }))
    results.forEach((r, i) => {
      const c = centers[i]
      if (r.status === 'rejected') {
        const msg = String(r.reason?.message ?? r.reason)
        erros.push({ centro: c.nome, erro: msg })
        if (salvar) logError('cotacao', `[painel] ${msg}`, { cep, centro_id: c.id })
        return
      }
      for (const q of r.value.list) {
        if (q.servico !== 'Sedex' && !(q.servico === 'Jadlog' && temJadlog(c))) continue
        opcoes.push({ key: `${c.id}:${q.servico}`, centro: centroOut(c), servico: q.servico, valor: q.valor, prazo_dias: q.prazo_dias, provedor: q.provedor,
          distancia_km: dist.find((d) => d.c.id === c.id)?.km ?? null })
      }
      if (temJadlog(c) && !r.value.list.some((q) => q.servico === 'Jadlog')) erros.push({ centro: c.nome, erro: 'Jadlog não atende este trecho' })
    })
    opcoes.sort((a: any, b: any) => a.valor - b.valor || a.prazo_dias - b.prazo_dias)
  }

  const resultado = { modalidade: 'opcoes', opcoes, motoboy, erros, ...(pacoteFixo ? { pacote_fixo: true } : {}),
    cotacoes: opcoes.map((o: any) => ({ centro: o.centro.nome, centro_id: o.centro.id, servico: o.servico, valor: o.valor, prazo_dias: o.prazo_dias, distancia_km: o.distancia_km })) }
  if (!salvar) return json({ quote_id: null, ...resultado })   // só consulta: nada gravado
  const now = Date.now()
  const { data, error } = await db.from('shipping_quotes').insert({
    chave: `painel|${cep}|${itensChave}|${now}`, cep_destino: cep, itens_chave: itensChave, resultado,
    expira_em: new Date(now).toISOString(), valido_ate: new Date(now + VALIDO_PARA_PEDIDO_MIN * 60_000).toISOString(),
  }).select('id').single()
  if (error) await logError('cotacao', `Falha ao guardar cotação do painel: ${error.message}`, { cep })
  return json({ quote_id: data?.id ?? null, ...resultado })
}

// ---------- Coordenadas de um centro (ADM) ----------
async function handleGeocodeCenter(req: Request, body: { center_id?: string }) {
  const auth = req.headers.get('Authorization') ?? ''
  const userDb = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: isAdmin } = await userDb.rpc('is_admin')
  if (isAdmin !== true) return json({ erro: 'sem_permissao', mensagem: 'Apenas o ADM.' }, 403)
  const { data: c } = await db.from('shipping_centers').select('id,cep,nome').eq('id', body.center_id ?? '').maybeSingle()
  if (!c) return json({ erro: 'nao_encontrado', mensagem: 'Centro não encontrado.' }, 404)
  const g = await geocodeCep(digits(c.cep))
  if (!g) {
    await logError('coordenadas', `Não foi possível calcular as coordenadas do centro "${c.nome}"`, { cep: c.cep, centro_id: c.id })
    return json({ erro: 'sem_coordenadas', mensagem: 'Não consegui calcular as coordenadas deste CEP. Informe latitude e longitude manualmente.' }, 422)
  }
  await db.from('shipping_centers').update({ lat: g.lat, lng: g.lng, geocode_fonte: g.fonte, geocodificado_em: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', c.id)
  return json({ lat: g.lat, lng: g.lng, fonte: g.fonte })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const body = await req.json().catch(() => ({}))
    if (body?.action === 'geocode_center') return await handleGeocodeCenter(req, body)
    if (body?.action === 'options') return await handleOptions(req, body)
    // limite por IP: 40 cotações a cada 10 min (protege a cota da SuperFrete contra abuso)
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'desconhecido'
    const { data: dentro } = await db.rpc('rl_hit', { p_chave: 'frete:' + ip, p_limite: 40, p_janela_seg: 600 })
    if (dentro === false) return json({ erro: 'limite', mensagem: 'Muitas consultas de frete. Aguarde alguns minutos.' }, 429)
    return await handleQuote(body)
  } catch (e) {
    await logError('servidor', String(e))
    // nunca travar a venda: devolve "a combinar"
    return json({ quote_id: null, modalidade: 'a_combinar', motivo: 'Erro inesperado na cotação', centro: null, distancia_km: null, sedex: null })
  }
})
