/**
 * Frete (traduzido da Edge Function shipping-quote da v1).
 *  • cotar (público, via HTTP com limite por IP): motoboy (no raio de algum centro) ou Sedex (melhor centro) ou "a combinar".
 *    Guarda a cotação; o pedido só aceita o id dela (o valor do frete nunca vem do navegador).
 *  • opcoes (equipe): Sedex de todos os centros, Jadlog dos centros marcados, + motoboy. O site do cliente nunca vê Jadlog.
 *  • coordenadasCentro (ADM): latitude/longitude do centro a partir do CEP.
 *
 * Variáveis de ambiente (painel do Convex › Settings › Environment Variables):
 *   SUPERFRETE_TOKEN, SUPERFRETE_USER_AGENT (opcional), SUPERFRETE_SANDBOX=true (opcional)
 *   MELHOR_ENVIO_TOKEN, MELHOR_ENVIO_USER_AGENT, MELHOR_ENVIO_SANDBOX   (alternativa)
 */
import { ConvexError, v } from 'convex/values'
import { action, internalAction, internalMutation, internalQuery, type ActionCtx } from './_generated/server'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { agora, ehAdmin, perfilLogado } from './lib/acesso'
import { config } from './lib/base'
import { digitos, haversineKm } from './lib/regras'
import { CONFIG_PADRAO } from './lib/configuracoes'

const UA_GEO = 'ElevvaPharmaShop/1.0 (frete)'
const TIMEOUT_MS = 8000
const VALIDO_PARA_PEDIDO_MIN = 120

type Centro = Pick<Doc<'shipping_centers'>, 'nome' | 'cep' | 'cidade' | 'uf' | 'lat' | 'lng' | 'ordem' | 'raio_motoboy_km' | 'jadlog_painel' | 'updated_at'> & { id: string }
type Cot = { valor: number; prazo_dias: number; servico: string; provedor: string }
type Item = { product_id: string; qtd: number }
type Dados = {
  cfg: { fator_rota: number; cotacao_cache_min: number; frete_provedor: string; frete_simular_falha: string; frete_preco_teste: boolean; updated_at: string
    pacote: { peso_g: number; altura_cm: number; largura_cm: number; comprimento_cm: number } }
  centros: Centro[]
  produtos: { id: string; nome: string; peso_g?: number | null; altura_cm?: number | null; largura_cm?: number | null; comprimento_cm?: number | null }[]
}
type Pacote = { quantity: number; height: number; width: number; length: number; weight: number }

function comTempo<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`tempo esgotado (${ms / 1000}s)`)), ms))])
}
const centroOut = (c: Centro) => ({ id: c.id, nome: c.nome, cidade: c.cidade ?? null, uf: c.uf ?? null })
const normalizarItens = (items: Item[] | undefined) => (items ?? []).filter((i) => i?.product_id && Number(i.qtd) > 0)
  .map((i) => ({ product_id: String(i.product_id), qtd: Math.floor(Number(i.qtd)) }))
const chaveItens = (items: Item[]) => [...items].sort((a, b) => (a.product_id < b.product_id ? -1 : 1)).map((i) => `${i.product_id}:${i.qtd}`).join(',')
const temMedidas = (p: Pick<Doc<'products'>, 'peso_g' | 'altura_cm' | 'largura_cm' | 'comprimento_cm'>) =>
  Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0

// ───────────── leituras e gravações (internas) ─────────────

export const dados = internalQuery({
  args: { produtos: v.array(v.string()) },
  handler: async (ctx, a) => {
    const s = await config(ctx)
    const centros = (await ctx.db.query('shipping_centers').withIndex('por_ordem').collect())
      .filter((c) => c.ativo)
      .sort((x, y) => x.ordem - y.ordem || x.nome.localeCompare(y.nome))
      .map((c) => ({ id: c._id as string, nome: c.nome, cep: c.cep, cidade: c.cidade, uf: c.uf, lat: c.lat, lng: c.lng, ordem: c.ordem,
        raio_motoboy_km: c.raio_motoboy_km, jadlog_painel: c.jadlog_painel, updated_at: c.updated_at }))
    const produtos = []
    for (const id of a.produtos) {
      const pid = ctx.db.normalizeId('products', id)
      const p = pid && (await ctx.db.get(pid))
      if (p) produtos.push({ id: p._id as string, nome: p.nome, peso_g: p.peso_g, altura_cm: p.altura_cm, largura_cm: p.largura_cm, comprimento_cm: p.comprimento_cm })
    }
    return {
      cfg: { fator_rota: s.fator_rota, cotacao_cache_min: s.cotacao_cache_min, frete_provedor: s.frete_provedor,
        frete_simular_falha: s.frete_simular_falha, frete_preco_teste: s.frete_preco_teste, updated_at: s.updated_at,
        pacote: { peso_g: s.pacote_peso_g, altura_cm: s.pacote_altura_cm, largura_cm: s.pacote_largura_cm, comprimento_cm: s.pacote_comprimento_cm } },
      centros, produtos,
    }
  },
})

export const geoCache = internalQuery({
  args: { cep: v.string() },
  handler: async (ctx, a) => {
    const g = await ctx.db.query('cep_geocache').withIndex('por_cep', (q) => q.eq('cep', a.cep)).first()
    return g ? { lat: g.lat, lng: g.lng, fonte: g.fonte } : null
  },
})
export const salvarGeo = internalMutation({
  args: { cep: v.string(), lat: v.number(), lng: v.number(), fonte: v.string() },
  handler: async (ctx, a) => {
    const g = await ctx.db.query('cep_geocache').withIndex('por_cep', (q) => q.eq('cep', a.cep)).first()
    if (g) await ctx.db.patch(g._id, { lat: a.lat, lng: a.lng, fonte: a.fonte })
    else await ctx.db.insert('cep_geocache', { ...a, created_at: agora() })
  },
})

export const cotacaoEmCache = internalQuery({
  args: { chave: v.string() },
  handler: async (ctx, a) => {
    const q = await ctx.db.query('shipping_quotes').withIndex('por_chave', (x) => x.eq('chave', a.chave).gt('expira_em', agora()))
      .order('desc').first()
    return q ? { id: q._id as string, resultado: q.resultado } : null
  },
})
export const salvarCotacao = internalMutation({
  args: { id: v.optional(v.string()), chave: v.string(), cep: v.string(), itens_chave: v.string(), resultado: v.any(), cache_min: v.number() },
  handler: async (ctx, a) => {
    const ms = Date.now()
    const valido = new Date(ms + VALIDO_PARA_PEDIDO_MIN * 60_000).toISOString()
    const existente = a.id ? ctx.db.normalizeId('shipping_quotes', a.id) : null
    if (existente) { await ctx.db.patch(existente, { valido_ate: valido }); return existente as string }
    return (await ctx.db.insert('shipping_quotes', {
      chave: a.chave, cep_destino: a.cep, itens_chave: a.itens_chave, resultado: a.resultado, criado_em: new Date(ms).toISOString(),
      expira_em: new Date(ms + a.cache_min * 60_000).toISOString(), valido_ate: valido,
    })) as string
  },
})
export const registrarErro = internalMutation({
  args: { etapa: v.string(), mensagem: v.string(), cep: v.optional(v.string()), centro_id: v.optional(v.string()), provedor: v.optional(v.string()), detalhe: v.optional(v.any()) },
  handler: async (ctx, a) => {
    await ctx.db.insert('shipping_errors', {
      etapa: a.etapa, mensagem: a.mensagem.slice(0, 500), cep: a.cep ?? null,
      centro_id: a.centro_id ? ctx.db.normalizeId('shipping_centers', a.centro_id) : null,
      provedor: a.provedor ?? null, detalhe: a.detalhe ?? null, order_id: null, created_at: agora(),
    })
  },
})
export const quemSou = internalQuery({
  args: {},
  handler: async (ctx) => {
    const p = await perfilLogado(ctx)
    return { equipe: !!p, admin: ehAdmin(p) }
  },
})

// ───────────── CEP → coordenadas ─────────────

async function viaCep(cep: string) {
  const r = await comTempo(fetch(`https://viacep.com.br/ws/${cep}/json/`))
  if (!r.ok) throw new ConvexError(`ViaCEP ${r.status}`)
  const j = await r.json()
  return j?.erro ? null : (j as { logradouro: string; bairro: string; localidade: string; uf: string; estado?: string })
}

async function localizar(cep: string): Promise<{ lat: number; lng: number; fonte: string } | null> {
  let v: Awaited<ReturnType<typeof viaCep>> = null
  try { v = await viaCep(cep) } catch { /* segue */ }
  const photon = async (q: string) => {
    const r = await comTempo(fetch(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': UA_GEO } }))
    const f = r.ok ? (await r.json())?.features?.[0] : null
    if (!f) return null
    const estado = (v?.estado ?? '').toLowerCase()
    if (estado && f.properties?.state && !String(f.properties.state).toLowerCase().includes(estado)) return null
    const [lng, lat] = f.geometry.coordinates
    return { lat: Number(lat), lng: Number(lng) }
  }
  const osm = async (q: string) => {
    const r = await comTempo(fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&${q}`, { headers: { 'User-Agent': UA_GEO } }))
    const j = r.ok ? await r.json() : []
    return j?.[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null
  }
  // 1) rua + bairro + cidade
  if (v?.localidade && v.logradouro) {
    const tentativas = [
      () => photon(`${v!.logradouro}, ${v!.bairro}, ${v!.localidade}, ${v!.uf}`),
      () => photon(`${v!.logradouro}, ${v!.localidade}, ${v!.uf}`),
      () => osm(`street=${encodeURIComponent(v!.logradouro)}&city=${encodeURIComponent(v!.localidade)}&state=${encodeURIComponent(v!.uf)}`),
    ]
    for (const t of tentativas) {
      try { const g = await t(); if (g) return { ...g, fonte: 'osm' } } catch { /* próxima */ }
    }
  }
  // 1b) só bairro + cidade
  if (v?.localidade && v.bairro) {
    try { const g = await photon(`${v.bairro}, ${v.localidade}, ${v.uf}`); if (g) return { ...g, fonte: 'osm-bairro' } } catch { /* segue */ }
  }
  // 2) BrasilAPI
  try {
    const r = await comTempo(fetch(`https://brasilapi.com.br/api/cep/v2/${cep}`))
    if (r.ok) {
      const c = (await r.json())?.location?.coordinates
      if (c?.latitude && c?.longitude) return { lat: Number(c.latitude), lng: Number(c.longitude), fonte: 'brasilapi' }
    }
  } catch { /* segue */ }
  // 3) só a cidade (aproximado)
  if (v?.localidade) {
    try { const g = await photon(`${v.localidade}, ${v.uf}`); if (g) return { ...g, fonte: 'osm-cidade' } } catch { /* segue */ }
  }
  return null
}

// ───────────── partes comuns de cotar (site) e opcoes (painel) ─────────────

type Ponto = { lat: number; lng: number }

/**
 * Coordenadas do CEP de destino: primeiro o cache, depois as fontes (localizar). Guarda no cache de CEP, exceto a cidade
 * aproximada ("osm-cidade") e quando `gravarCache` é false. Qualquer falha devolve null (e chama `aoFalhar`, se houver).
 */
async function destinoDoCep(ctx: ActionCtx, cep: string, o: { gravarCache?: boolean; aoFalhar?: (e: unknown) => Promise<unknown> } = {}): Promise<Ponto | null> {
  try {
    let dest: Ponto | null = await ctx.runQuery(internal.frete.geoCache, { cep })
    if (!dest) {
      const g = await localizar(cep)
      if (g && (o.gravarCache ?? true) && g.fonte !== 'osm-cidade') await ctx.runMutation(internal.frete.salvarGeo, { cep, ...g })
      dest = g
    }
    return dest
  } catch (e) { await o.aoFalhar?.(e); return null }
}

/** Distância (linha reta x fator de rota) do destino até cada centro com coordenadas, do mais perto ao mais longe. */
function distanciasAteCentros(dest: Ponto | null, centros: Centro[], fator: number) {
  if (!dest) return []
  return centros.filter((c) => c.lat != null && c.lng != null)
    .map((c) => ({ c, km: Math.round(haversineKm(dest, { lat: c.lat!, lng: c.lng! }) * fator * 10) / 10 }))
    .sort((x, y) => x.km - y.km)
}
type Distancias = ReturnType<typeof distanciasAteCentros>

/** O centro mais perto cujo raio de motoboy alcança o destino. */
const centroNoRaio = (dist: Distancias) => dist.find((x) => x.km <= Number(x.c.raio_motoboy_km ?? CONFIG_PADRAO.raio_motoboy_km))

/** Pacote da transportadora a partir dos itens e das medidas dos produtos (peso em kg). */
const pacoteDosItens = (items: Item[], produtos: Dados['produtos']): Pacote[] => items.map((i) => {
  const p = produtos.find((x) => x.id === i.product_id)!
  return { quantity: i.qtd, height: Number(p.altura_cm), width: Number(p.largura_cm), length: Number(p.comprimento_cm), weight: Number(p.peso_g) / 1000 }
})

/** Produtos sem peso ou medidas (ou que não existem mais): sem isso não dá para cotar Sedex. null = tudo certo. */
function problemaDeMedidas(produtos: Dados['produtos'], items: Item[]): { ids: string[]; texto: string } | null {
  const sem = produtos.filter((p) => !temMedidas(p))
  if (!sem.length && produtos.length === items.length) return null
  return { ids: sem.map((p) => p.id), texto: `Sem peso/medidas: ${sem.map((p) => p.nome).join(', ') || 'produto não encontrado'}` }
}

/** Preço e prazo simulados do Sedex (modo de teste, sem transportadora). */
const sedexDeTeste = (km: number) => ({ valor: Math.round((18 + km * 0.025) * 100) / 100, prazo_dias: 1 + Math.ceil(km / 400) })

// ───────────── provedores ─────────────

async function superFreteServicos(from: string, to: string, pacote: Pacote[], servicos: string): Promise<{ lista: Cot[]; bruto: string }> {
  const token = process.env.SUPERFRETE_TOKEN
  if (!token) throw new ConvexError('SUPERFRETE_TOKEN não configurado')
  const base = process.env.SUPERFRETE_SANDBOX === 'true' ? 'https://sandbox.superfrete.com' : 'https://api.superfrete.com'
  const r = await comTempo(fetch(`${base}/api/v0/calculator`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': process.env.SUPERFRETE_USER_AGENT ?? 'Elevva Pharma Shop' },
    body: JSON.stringify({
      from: { postal_code: from }, to: { postal_code: to }, services: servicos,
      options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false },
      products: pacote,
    }),
  }))
  const bruto = await r.text()
  if (!r.ok) throw new ConvexError(`SuperFrete ${r.status}: ${bruto.slice(0, 200)}`)
  const arr = JSON.parse(bruto)
  const lista = (Array.isArray(arr) ? arr : []).filter((o: any) => !o.has_error && !o.error && Number(o.price) > 0).map((o: any) => {
    const nome = String(o.name ?? '')
    const servico = /sedex/i.test(nome) ? 'Sedex' : /jadlog/i.test(nome) || /jadlog/i.test(String(o.company?.name ?? '')) ? 'Jadlog' : nome || 'Transportadora'
    return { valor: Number(o.price), prazo_dias: Number(o.delivery_time ?? o.delivery_range?.max ?? 0), servico, provedor: 'superfrete' }
  })
  return { lista, bruto }
}
async function sedexSuperFrete(from: string, to: string, pacote: Pacote[]): Promise<Cot> {
  const { lista, bruto } = await superFreteServicos(from, to, pacote, '2')
  const s = lista.find((q) => q.servico === 'Sedex')
  if (!s) throw new ConvexError(`SuperFrete sem Sedex para este trecho: ${bruto.slice(0, 200)}`)
  return s
}
async function sedexMelhorEnvio(from: string, to: string, pacote: Pacote[]): Promise<Cot> {
  const token = process.env.MELHOR_ENVIO_TOKEN
  if (!token) throw new ConvexError('MELHOR_ENVIO_TOKEN não configurado')
  const base = process.env.MELHOR_ENVIO_SANDBOX === 'true' ? 'https://sandbox.melhorenvio.com.br' : 'https://melhorenvio.com.br'
  const r = await comTempo(fetch(`${base}/api/v2/me/shipment/calculate`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': process.env.MELHOR_ENVIO_USER_AGENT ?? 'Elevva Pharma Shop' },
    body: JSON.stringify({ from: { postal_code: from }, to: { postal_code: to }, products: pacote.map((p, i) => ({ id: String(i), ...p, insurance_value: 0 })), services: '2' }),
  }))
  const bruto = await r.text()
  if (!r.ok) throw new ConvexError(`Melhor Envio ${r.status}: ${bruto.slice(0, 200)}`)
  const d = JSON.parse(bruto)
  const s = (Array.isArray(d) ? d : [d]).find((o: any) => !o.error && /sedex/i.test(o.name ?? '') && Number(o.custom_price ?? o.price) > 0)
  if (!s) throw new ConvexError(`Melhor Envio sem Sedex para este trecho: ${bruto.slice(0, 200)}`)
  return { valor: Number(s.custom_price ?? s.price), prazo_dias: Number(s.custom_delivery_time ?? s.delivery_time ?? 0), servico: 'Sedex', provedor: 'melhorenvio' }
}

// ───────────── cotação pública ─────────────

type Erro = { erro: string; mensagem: string; status: number }

export const cotar = internalAction({
  args: { cep: v.string(), items: v.array(v.object({ product_id: v.string(), qtd: v.number() })) },
  handler: async (ctx, a): Promise<Record<string, unknown> | Erro> => {
    const cep = digitos(a.cep)
    if (cep.length !== 8) return { erro: 'cep_invalido', mensagem: 'CEP inválido. Confira os 8 números.', status: 400 }
    const items = normalizarItens(a.items)
    if (!items.length) return { erro: 'carrinho_vazio', mensagem: 'Carrinho vazio.', status: 400 }
    const itensChave = chaveItens(items)
    const log = (etapa: string, mensagem: string, extra: { centro_id?: string; provedor?: string; detalhe?: unknown } = {}) =>
      ctx.runMutation(internal.frete.registrarErro, { etapa, mensagem, cep, ...extra }).catch(() => undefined)

    const d: Dados = await ctx.runQuery(internal.frete.dados, { produtos: items.map((i) => i.product_id) })
    const { cfg, centros } = d
    const versao = [cfg.updated_at, ...centros.map((c) => c.updated_at)].join('|')
    const chave = `${cep}|${itensChave}|${versao}`

    if (cfg.frete_simular_falha === 'nenhuma') {
      const hit: { id: string; resultado: any } | null = await ctx.runQuery(internal.frete.cotacaoEmCache, { chave })
      if (hit) {
        await ctx.runMutation(internal.frete.salvarCotacao, { id: hit.id, chave, cep, itens_chave: itensChave, resultado: hit.resultado, cache_min: cfg.cotacao_cache_min })
        return { quote_id: hit.id, ...hit.resultado, cache: true }
      }
    }
    const salvar = async (resultado: Record<string, unknown>) => {
      try {
        const id: string = await ctx.runMutation(internal.frete.salvarCotacao, { chave, cep, itens_chave: itensChave, resultado, cache_min: cfg.cotacao_cache_min })
        return { quote_id: id, ...resultado }
      } catch (e) {
        await log('cotacao', `Falha ao guardar cotação: ${String(e)}`)
        return { quote_id: null, ...resultado }
      }
    }
    const aCombinar = (motivo: string, perto: Centro | null = null, km: number | null = null, cotacoes: unknown[] = []) =>
      salvar({ modalidade: 'a_combinar', motivo, centro: perto ? centroOut(perto) : null, distancia_km: km, sedex: null, cotacoes })

    if (!centros.length) {
      await log('configuracao', 'Nenhum centro de envio ativo cadastrado')
      return aCombinar('Nenhum centro de envio cadastrado')
    }

    // 1) distância (linha reta × fator de rota) até cada centro com coordenadas
    let dest: { lat: number; lng: number } | null = null
    if (cfg.frete_simular_falha === 'coordenadas') {
      await log('coordenadas', 'Falha simulada na conversão do CEP em coordenadas (modo de teste)')
    } else {
      dest = await destinoDoCep(ctx, cep, { aoFalhar: (e) => log('coordenadas', String(e)) })
      if (!dest) await log('coordenadas', 'Não foi possível converter o CEP em coordenadas')
    }
    if (!dest) return aCombinar('Não foi possível localizar o CEP')

    const dist = distanciasAteCentros(dest, centros, cfg.fator_rota)
    for (const c of centros.filter((c) => c.lat == null || c.lng == null)) {
      await log('configuracao', `Centro "${c.nome}" sem coordenadas: motoboy não é avaliado para ele`, { centro_id: c.id })
    }
    const perto = centroNoRaio(dist)
    if (perto) return salvar({ modalidade: 'motoboy', centro: centroOut(perto.c), distancia_km: perto.km, sedex: null, motivo: null,
      cotacoes: dist.map((x) => ({ centro: x.c.nome, centro_id: x.c.id, distancia_km: x.km, raio_km: Number(x.c.raio_motoboy_km) })) })
    const maisPerto = dist[0] ?? null

    // 2) Sedex: precisa das medidas de todos os produtos
    const medidas = problemaDeMedidas(d.produtos, items)
    if (medidas) {
      await log('produto_sem_medidas', medidas.texto, { detalhe: { produtos: medidas.ids } })
      return aCombinar('Produto sem peso ou medidas cadastradas', maisPerto?.c ?? null, maisPerto?.km ?? null)
    }
    const pacote = pacoteDosItens(items, d.produtos)
    const cotarCentro = async (c: Centro): Promise<Cot> => {
      if (cfg.frete_preco_teste) {
        const km = dist.find((x) => x.c.id === c.id)?.km
        if (km == null) throw new ConvexError('Preço de teste precisa das coordenadas do centro')
        return { ...sedexDeTeste(km), servico: 'Sedex (simulado)', provedor: 'teste' }
      }
      return (cfg.frete_provedor === 'melhorenvio' ? sedexMelhorEnvio : sedexSuperFrete)(c.cep, cep, pacote)
    }
    const res = await Promise.allSettled(centros.map(async (c, i) => {
      if (cfg.frete_simular_falha === 'todos_centros' || (cfg.frete_simular_falha === 'primeiro_centro' && i === 0)) {
        throw new ConvexError('Falha simulada na API de frete (modo de teste)')
      }
      return { c, q: await cotarCentro(c) }
    }))
    const ok: { c: Centro; q: Cot }[] = []
    const cotacoes: unknown[] = []
    for (let i = 0; i < res.length; i++) {
      const r = res[i], c = centros[i]
      const km = dist.find((x) => x.c.id === c.id)?.km ?? null
      if (r.status === 'fulfilled') {
        ok.push(r.value)
        cotacoes.push({ centro: c.nome, centro_id: c.id, distancia_km: km, valor: r.value.q.valor, prazo_dias: r.value.q.prazo_dias, provedor: r.value.q.provedor })
      } else {
        const msg = String((r.reason as Error)?.message ?? r.reason)
        cotacoes.push({ centro: c.nome, centro_id: c.id, distancia_km: km, erro: msg })
        await log('cotacao', msg, { centro_id: c.id, provedor: cfg.frete_preco_teste ? 'teste' : cfg.frete_provedor })
      }
    }
    if (!ok.length) return aCombinar('Falha na cotação do Sedex', maisPerto?.c ?? null, maisPerto?.km ?? null, cotacoes)
    ok.sort((x, y) => x.q.valor - y.q.valor || x.q.prazo_dias - y.q.prazo_dias)
    const best = ok[0]
    return salvar({ modalidade: 'sedex', centro: centroOut(best.c), distancia_km: dist.find((x) => x.c.id === best.c.id)?.km ?? null,
      motivo: null, sedex: best.q, cotacoes })
  },
})

// ───────────── opções do painel (equipe) ─────────────

export const opcoes = action({
  args: {
    cep: v.string(), items: v.array(v.object({ product_id: v.string(), qtd: v.number() })),
    pacote: v.optional(v.string()), salvar: v.optional(v.boolean()),
  },
  handler: async (ctx, a): Promise<Record<string, unknown>> => {
    const eu: { equipe: boolean; admin: boolean } = await ctx.runQuery(internal.frete.quemSou, {})
    if (!eu.equipe) return { erro: 'sem_permissao', mensagem: 'Apenas a equipe.' }
    const pacoteFixo = a.pacote === 'padrao'
    const salvar = a.salvar !== false
    const cep = digitos(a.cep)
    const vazio = (erro: string, extra: Record<string, unknown> = {}) => ({ quote_id: null, opcoes: [], motoboy: null, erros: [{ centro: 'todos', erro }], ...extra })
    if (cep.length !== 8) return vazio('CEP inválido. Confira os 8 números.', { invalido: 'CEP inválido. Confira os 8 números.' })
    const items = normalizarItens(a.items)
    if (!items.length && !pacoteFixo) return vazio('Carrinho vazio.')
    const itensChave = pacoteFixo ? 'pacote-fixo' : chaveItens(items)
    const d: Dados = await ctx.runQuery(internal.frete.dados, { produtos: items.map((i) => i.product_id) })
    const { cfg, centros } = d
    const temJadlog = (c: Centro) => c.jadlog_painel === true

    // sem aoFalhar: aqui uma falha na localização só tira o motoboy (não é registrada, ao contrário do cotar do site)
    const dest = await destinoDoCep(ctx, cep, { gravarCache: salvar })
    const dist = distanciasAteCentros(dest, centros, cfg.fator_rota)
    const perto = centroNoRaio(dist)
    const motoboy = perto ? { centro: centroOut(perto.c), distancia_km: perto.km } : null

    const lista: { key: string; centro: ReturnType<typeof centroOut>; servico: string; valor: number; prazo_dias: number; provedor: string; distancia_km: number | null }[] = []
    const erros: { centro: string; erro: string }[] = []
    const medidas = pacoteFixo ? null : problemaDeMedidas(d.produtos, items)
    if (medidas) {
      erros.push({ centro: 'todos', erro: medidas.texto })
    } else {
      const pacote: Pacote[] = pacoteFixo
        ? [{ quantity: 1, height: cfg.pacote.altura_cm, width: cfg.pacote.largura_cm, length: cfg.pacote.comprimento_cm, weight: cfg.pacote.peso_g / 1000 }]
        : pacoteDosItens(items, d.produtos)
      const res = await Promise.allSettled(centros.map(async (c) => {
        if (cfg.frete_preco_teste) {
          const km = dist.find((x) => x.c.id === c.id)?.km ?? 500   // sem coordenadas, o preço de teste assume 500 km
          const sedex = sedexDeTeste(km)
          const l: Cot[] = [{ ...sedex, servico: 'Sedex', provedor: 'teste' }]
          if (temJadlog(c)) l.push({ valor: Math.round(sedex.valor * 0.85 * 100) / 100, prazo_dias: 3 + Math.ceil(km / 400), servico: 'Jadlog', provedor: 'teste' })
          return { c, l }
        }
        if (cfg.frete_provedor === 'melhorenvio') return { c, l: [await sedexMelhorEnvio(c.cep, cep, pacote)] }
        return { c, l: (await superFreteServicos(c.cep, cep, pacote, temJadlog(c) ? '2,3' : '2')).lista }
      }))
      for (let i = 0; i < res.length; i++) {
        const r = res[i], c = centros[i]
        if (r.status === 'rejected') {
          const msg = String((r.reason as Error)?.message ?? r.reason)
          erros.push({ centro: c.nome, erro: msg })
          if (salvar) await ctx.runMutation(internal.frete.registrarErro, { etapa: 'cotacao', mensagem: `[painel] ${msg}`, cep, centro_id: c.id })
          continue
        }
        for (const q of r.value.l) {
          if (q.servico !== 'Sedex' && !(q.servico === 'Jadlog' && temJadlog(c))) continue
          lista.push({ key: `${c.id}:${q.servico}`, centro: centroOut(c), servico: q.servico, valor: q.valor, prazo_dias: q.prazo_dias,
            provedor: q.provedor, distancia_km: dist.find((x) => x.c.id === c.id)?.km ?? null })
        }
        if (temJadlog(c) && !r.value.l.some((q) => q.servico === 'Jadlog')) erros.push({ centro: c.nome, erro: 'Jadlog não atende este trecho' })
      }
      lista.sort((x, y) => x.valor - y.valor || x.prazo_dias - y.prazo_dias)
    }
    const resultado = { modalidade: 'opcoes', opcoes: lista, motoboy, erros, ...(pacoteFixo ? { pacote_fixo: true } : {}),
      cotacoes: lista.map((o) => ({ centro: o.centro.nome, centro_id: o.centro.id, servico: o.servico, valor: o.valor, prazo_dias: o.prazo_dias, distancia_km: o.distancia_km })) }
    if (!salvar) return { quote_id: null, ...resultado }
    const id: string = await ctx.runMutation(internal.frete.salvarCotacao, {
      chave: `painel|${cep}|${itensChave}|${Date.now()}`, cep, itens_chave: itensChave, resultado, cache_min: 0,
    })
    return { quote_id: id, ...resultado }
  },
})

// ───────────── coordenadas de um centro (ADM) ─────────────

export const gravarCoordenadasCentro = internalMutation({
  args: { id: v.string(), lat: v.number(), lng: v.number(), fonte: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('shipping_centers', a.id)
    if (id) await ctx.db.patch(id, { lat: a.lat, lng: a.lng, geocode_fonte: a.fonte, geocodificado_em: agora(), updated_at: agora() })
  },
})
export const centroPorId = internalQuery({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId('shipping_centers', a.id)
    const c = id && (await ctx.db.get(id))
    return c ? { id: c._id as Id<'shipping_centers'>, cep: c.cep, nome: c.nome } : null
  },
})

export const coordenadasCentro = action({
  args: { centroId: v.string() },
  handler: async (ctx, a): Promise<{ ok: true; lat: number; lng: number; fonte: string } | { ok: false; mensagem: string }> => {
    const eu: { equipe: boolean; admin: boolean } = await ctx.runQuery(internal.frete.quemSou, {})
    if (!eu.admin) return { ok: false, mensagem: 'Apenas o ADM.' }
    const c: { id: Id<'shipping_centers'>; cep: string; nome: string } | null = await ctx.runQuery(internal.frete.centroPorId, { id: a.centroId })
    if (!c) return { ok: false, mensagem: 'Centro não encontrado.' }
    const g = await localizar(digitos(c.cep)).catch(() => null)
    if (!g) {
      await ctx.runMutation(internal.frete.registrarErro, { etapa: 'coordenadas', mensagem: `Não foi possível calcular as coordenadas do centro "${c.nome}"`, cep: c.cep, centro_id: c.id })
      return { ok: false, mensagem: 'Não consegui calcular as coordenadas deste CEP. Informe latitude e longitude manualmente.' }
    }
    if (g.fonte !== 'osm-cidade') await ctx.runMutation(internal.frete.salvarGeo, { cep: digitos(c.cep), ...g })
    await ctx.runMutation(internal.frete.gravarCoordenadasCentro, { id: c.id, ...g })
    return { ok: true, ...g }
  },
})
