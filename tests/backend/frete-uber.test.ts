import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, internal } from '../../convex/_generated/api'
import { dividirPagamento } from '../../convex/lib/pedido'
import { valorComMargem } from '../../convex/lib/uber'
import { cenario, centro, erros, geoOk, internet, RJ, so, trocarConfig, type Rota } from './frete-base'
import { equipe, pedidoPublico } from './base'

// Motoboy com preço da Uber Direct (só cotação): preço da Uber + margem, validade curta, cache por CEP + centro.
const ENV = { UBER_CLIENT_ID: 'id-teste', UBER_CLIENT_SECRET: 'segredo-teste', UBER_CUSTOMER_ID: 'cliente-teste' }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-03T15:00:00Z')); Object.assign(process.env, ENV) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); for (const k of Object.keys(ENV)) delete process.env[k] })

type Cenario = Awaited<ReturnType<typeof cenario>>
const CEP = '20230010'   // ~2 km do Centro RJ: dentro do raio do motoboy
const cotar = (c: Cenario, qtd = 1) => c.t.action(internal.frete.cotar, { cep: CEP, items: [{ product_id: c.produto, qtd }] }) as Promise<Record<string, any>>
const umCentro = () => cenario({ centros: [centro('Centro RJ', '20040020', RJ)] })

const token: Rota = () => ({ access_token: 'tk-1', expires_in: 2592000, token_type: 'Bearer' })
const cotacao = (fee = 2000, duracao = 35, validadeMin = 15): Rota => () =>
  ({ kind: 'delivery_quote', id: 'dqt_1', fee, currency: 'brl', duration: duracao, expires: new Date(Date.now() + validadeMin * 60_000).toISOString() })

describe('margem sobre o preço da Uber', () => {
  it('soma a margem e arredonda para cima ao R$ 0,50', () => {
    expect(valorComMargem(20, 15)).toBe(23)
    expect(valorComMargem(20, 0)).toBe(20)
    expect(valorComMargem(20.1, 0)).toBe(20.5)
    expect(valorComMargem(21.7, 15)).toBe(25)   // 24,955 → 25,00
    expect(valorComMargem(10, -5)).toBe(10)     // margem negativa não baixa o preço
  })
})

describe('cotar (site): motoboy com preço da Uber', () => {
  it('cobra o preço da Uber + margem e mostra o prazo; a cotação vale até o "expires" da Uber', async () => {
    const c = await umCentro(); const chamadas = internet({ ...geoOk, 'uber-token': token, uber: cotacao(2000, 35) })
    const r = await cotar(c)
    expect(r.modalidade).toBe('motoboy')
    expect(r.uber).toMatchObject({ valor: 23, valor_uber: 20, prazo_min: 35, provedor: 'uber', uber_quote_id: 'dqt_1' })
    expect(r.uber.expira_em).toBe('2026-12-03T15:15:00.000Z')
    const pedidoUber = so(chamadas, 'uber')[0]
    expect(pedidoUber.url.pathname).toBe('/v1/customers/cliente-teste/delivery_quotes')
    expect(pedidoUber.corpo).toMatchObject({ pickup_latitude: RJ.lat, dropoff_latitude: -22.9035 })
    expect(JSON.parse(pedidoUber.corpo.dropoff_address)).toMatchObject({ zip_code: CEP, city: 'Rio de Janeiro', state: 'RJ', country: 'BR' })
  })

  it('margem configurável (0 % = preço da Uber arredondado)', async () => {
    const c = await umCentro(); internet({ ...geoOk, 'uber-token': token, uber: cotacao(1830) })
    await trocarConfig(c.t, { uber_margem_pct: 0 })
    expect((await cotar(c)).uber).toMatchObject({ valor: 18.5, valor_uber: 18.3 })
  })

  it('token e preço ficam em cache: outro carrinho no mesmo CEP não chama a Uber de novo', async () => {
    const c = await umCentro(); const chamadas = internet({ ...geoOk, 'uber-token': token, uber: cotacao() })
    await cotar(c, 1); await cotar(c, 2)
    expect(so(chamadas, 'uber-token')).toHaveLength(1)
    expect(so(chamadas, 'uber')).toHaveLength(1)
  })

  it('passado o cache da Uber (5 min), cota de novo, mas reaproveita o token', async () => {
    const c = await umCentro(); const chamadas = internet({ ...geoOk, 'uber-token': token, uber: cotacao() })
    await cotar(c, 1)
    vi.setSystemTime(new Date('2026-12-03T15:11:00Z'))   // passou o cache do site (10 min) e o da Uber (5 min)
    await cotar(c, 1)
    expect(so(chamadas, 'uber')).toHaveLength(2)
    expect(so(chamadas, 'uber-token')).toHaveLength(1)
  })

  it('token recusado (401): pede outro uma vez e cota', async () => {
    const c = await umCentro(); let n = 0
    const chamadas = internet({ ...geoOk, 'uber-token': token,
      uber: (u, b) => (++n === 1 ? new Response('{"code":"unauthorized"}', { status: 401 }) : cotacao()(u, b)) })
    expect((await cotar(c)).uber).toMatchObject({ valor: 23 })
    expect(so(chamadas, 'uber-token')).toHaveLength(2)
  })

  it('Uber não atende o trecho: motoboy continua, sem valor ("a combinar"), e o erro é registrado', async () => {
    const c = await umCentro()
    internet({ ...geoOk, 'uber-token': token, uber: () => new Response('{"code":"address_undeliverable","message":"fora da área"}', { status: 400 }) })
    const r = await cotar(c)
    expect(r.modalidade).toBe('motoboy')
    expect(r.uber).toBeNull()
    const e = (await erros(c.t)).find((x) => x.etapa === 'uber')
    expect(e?.mensagem).toMatch(/address_undeliverable/)
  })

  it('sem as variáveis da Uber: motoboy "a combinar" como antes, sem chamar a Uber nem registrar erro', async () => {
    for (const k of Object.keys(ENV)) delete process.env[k]
    const c = await umCentro(); const chamadas = internet({ ...geoOk, 'uber-token': token, uber: cotacao() })
    const r = await cotar(c)
    expect(r).toMatchObject({ modalidade: 'motoboy', uber: null })
    expect(so(chamadas, 'uber')).toHaveLength(0)
    expect((await erros(c.t)).filter((x) => x.etapa === 'uber')).toHaveLength(0)
  })

  it('modo de teste: preço simulado pela distância (R$ 8 + R$ 2/km, com margem), sem chamar a Uber', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet(geoOk)
    const r = await cotar(c)
    expect(r.uber.provedor).toBe('teste')
    expect(r.uber.valor_uber).toBe(Math.round((8 + r.distancia_km * 2) * 100) / 100)
    expect(r.uber.valor).toBe(valorComMargem(r.uber.valor_uber, 15))
    expect(so(chamadas, 'uber')).toHaveLength(0)
  })
})

describe('pedido com motoboy pela Uber', () => {
  const criar = (c: Cenario, quote: string, ip = '203.0.113.50') => c.t.mutation(internal.loja.criarPedido, {
    pedido: pedidoPublico(c.produto, { frete_cotacao_id: quote }, { cep: CEP }) as never, ip })

  it('o valor do motoboy entra no total (como o Sedex) e fica registrado como Uber', async () => {
    const c = await umCentro(); internet({ ...geoOk, 'uber-token': token, uber: cotacao(2000) })
    const r = await cotar(c)
    const p = await criar(c, r.quote_id)
    expect(p).toMatchObject({ entrega: 'motoboy', frete_valor: 23, frete_pendente: false })
    expect(p.total).toBe(p.subtotal + 23)
    const o = await c.t.run((ctx) => ctx.db.get(p.id as never)) as any
    expect(o).toMatchObject({ frete_sedex_valor: 23, frete_sedex_servico: 'Uber', frete_provedor: 'uber' })
  })

  it('cotação da Uber vencida há mais de 10 min: frete fica a definir', async () => {
    const c = await umCentro(); internet({ ...geoOk, 'uber-token': token, uber: cotacao(2000) })
    const r = await cotar(c)
    vi.setSystemTime(new Date('2026-12-03T15:26:00Z'))   // venceu 15:15 + 10 min de folga
    const p = await criar(c, r.quote_id)
    expect(p).toMatchObject({ entrega: 'a_combinar', frete_pendente: true })
    const o = await c.t.run((ctx) => ctx.db.get(p.id as never)) as any
    expect(o.frete_pendente_motivo).toBe('Cotação do motoboy (Uber) vencida')
  })

  it('dentro da folga (venceu há menos de 10 min) ainda vale o preço cotado', async () => {
    const c = await umCentro(); internet({ ...geoOk, 'uber-token': token, uber: cotacao(2000) })
    const r = await cotar(c)
    vi.setSystemTime(new Date('2026-12-03T15:20:00Z'))
    expect(await criar(c, r.quote_id)).toMatchObject({ entrega: 'motoboy', frete_valor: 23 })
  })

  it('motoboy sem preço da Uber continua fora do total (combinado à parte)', async () => {
    for (const k of Object.keys(ENV)) delete process.env[k]
    const c = await umCentro(); internet(geoOk)
    const r = await cotar(c)
    const p = await criar(c, r.quote_id)
    expect(p).toMatchObject({ entrega: 'motoboy', frete_valor: null })
    expect(p.total).toBe(p.subtotal)
  })

  it('no pagamento, o frete do motoboy é separado dos produtos (fora de metas e lucro)', () => {
    expect(dividirPagamento({ entrega: 'motoboy', frete_sedex_valor: 23 }, 123)).toEqual({ frete: 23, produtos: 100 })
    expect(dividirPagamento({ entrega: 'motoboy', frete_sedex_valor: null }, 100)).toEqual({ frete: 0, produtos: 100 })
    expect(dividirPagamento({ entrega: 'a_combinar', frete_sedex_valor: 23 }, 100)).toEqual({ frete: 0, produtos: 100 })
  })
})

describe('opcoes (painel): motoboy com preço da Uber', () => {
  it('o motoboy vem com o preço da Uber e, escolhido no painel, entra no total do pedido', async () => {
    const c = await umCentro(); internet({ ...geoOk, 'uber-token': token, uber: cotacao(2000, 30) })
    const adm = await equipe(c.t, 'admin')
    const r = await adm.como.action(api.frete.opcoes, { cep: CEP, items: [{ product_id: c.produto, qtd: 1 }] }) as Record<string, any>
    expect(r.motoboy.uber).toMatchObject({ valor: 23, prazo_min: 30, provedor: 'uber' })
    const p = await adm.como.mutation(api.pedidos.registrarPainel, {
      pedido: pedidoPublico(c.produto, { canal: 'vendedor', frete_cotacao_id: r.quote_id, frete_opcao: 'motoboy' }, { cep: CEP }) as never,
      valor: 123, forma: 'pix',
    }) as any
    const o = await c.t.run((ctx) => ctx.db.get(p.id as never)) as any
    expect(o).toMatchObject({ entrega: 'motoboy', frete_sedex_valor: 23, frete_sedex_servico: 'Uber', pago_frete: 23, pago_produtos: 100 })
  })

  it('consulta sem gravar (salvar: false) não guarda o preço da Uber no cache', async () => {
    const c = await umCentro(); internet({ ...geoOk, 'uber-token': token, uber: cotacao() })
    const adm = await equipe(c.t, 'admin')
    await adm.como.action(api.frete.opcoes, { cep: CEP, items: [], pacote: 'padrao', salvar: false })
    expect(await c.t.run((ctx) => ctx.db.query('uber_cache').collect())).toHaveLength(0)
  })
})
