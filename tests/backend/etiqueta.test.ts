import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, internal } from '../../convex/_generated/api'
import { LIMITE_TRAVA_MS } from '../../convex/etiqueta'
import { equipe, novoBanco, pedidoPublico, semear } from './base'

const CPF_VALIDO = '52998224725'
type Banco = ReturnType<typeof novoBanco>

beforeEach(() => { process.env.SUPERFRETE_TOKEN = 'token-de-teste' })
afterEach(() => { delete process.env.SUPERFRETE_TOKEN; vi.unstubAllGlobals() })

/** SuperFrete de mentira: devolve respostas fixas e anota quais endereços foram chamados. */
function superFrete(c: { cartFalha?: boolean; checkoutFalha?: boolean } = {}) {
  const chamadas: string[] = []
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const caminho = new URL(url).pathname
    chamadas.push(caminho)
    if (caminho === '/api/v0/calculator') return json([{ id: 2, price: 25, has_error: false, delivery_time: 4, packages: [{ dimensions: { height: 5, width: 10, length: 20 }, weight: 0.3 }] }])
    if (caminho === '/api/v0/cart') return c.cartFalha ? json({ message: 'erro no carrinho' }, 500) : json({ id: 'ET123', price: 25 })
    if (caminho === '/api/v0/checkout') return c.checkoutFalha ? json({ message: 'saldo insuficiente' }, 402) : json({ purchase: { orders: [{ id: 'ET123', tracking: 'AB123456789BR', price: 25 }] } })
    return json({}, 404)
  }))
  return chamadas
}

/** Pedido pago, com envio Sedex, centro completo e produto com medidas: pronto para gerar etiqueta. */
async function pedidoPronto(t: Banco) {
  const { produto } = await semear(t, { estoque: 10 })
  await t.run((ctx) => ctx.db.patch(produto, { peso_g: 300, altura_cm: 5, largura_cm: 10, comprimento_cm: 20 }))
  const r = await t.mutation(internal.loja.criarPedido, { pedido: pedidoPublico(produto) as never, ip: '203.0.113.5' })
  const agora = new Date().toISOString()
  const centro = await t.run((ctx) => ctx.db.insert('shipping_centers', {
    nome: 'Centro RJ', cep: '20040020', logradouro: 'Rua A', numero: '10', complemento: null, bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ',
    lat: null, lng: null, geocodificado_em: null, geocode_fonte: null, ativo: true, ordem: 1, responsavel_id: null, substituta_id: null,
    raio_motoboy_km: 40, jadlog_painel: false, created_at: agora, updated_at: agora,
  }))
  const id = r.id as never
  await t.run((ctx) => ctx.db.patch(id, { status: 'pago', entrega: 'sedex', envio_centro_id: centro, frete_sedex_servico: 'Sedex' }))
  return id
}
const pedido = (t: Banco, id: never) => t.run((ctx) => ctx.db.get(id))
const acao = (adm: Awaited<ReturnType<typeof equipe>>, acaoNome: string, orderId: string) =>
  adm.como.action(api.etiqueta.executar, { acao: acaoNome, orderId, documento: CPF_VALIDO }) as Promise<Record<string, unknown>>

describe('etiqueta: gerar', () => {
  it('cria, paga e grava a etiqueta e o rastreio', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); superFrete()
    const r = await acao(adm, 'gerar', id)
    expect(r).toMatchObject({ ok: true, status: 'released', tracking: 'AB123456789BR', etiqueta_id: 'ET123' })
    expect(await pedido(t, id)).toMatchObject({ etiqueta_id: 'ET123', etiqueta_status: 'released', rastreio: 'AB123456789BR', etiqueta_erro: null })
    const trilha = await t.run((ctx) => ctx.db.query('audit_log').collect())
    expect(trilha.map((x) => x.acao)).toEqual(expect.arrayContaining(['etiqueta_criada', 'etiqueta_paga']))
  })

  it('um pedido que já tem etiqueta não gera outra (e não chama o SuperFrete de novo)', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); const chamadas = superFrete()
    await acao(adm, 'gerar', id)
    const antes = chamadas.length
    const r = await acao(adm, 'gerar', id)
    expect(r).toMatchObject({ erro: true })
    expect(String(r.mensagem)).toMatch(/já tem etiqueta/i)
    expect(chamadas.length).toBe(antes)
  })

  it('se o SuperFrete falha ao criar, o pedido é destravado, o erro fica registrado e dá para tentar de novo', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); superFrete({ cartFalha: true })
    const r = await acao(adm, 'gerar', id)
    expect(r).toMatchObject({ erro: true })
    const p = await pedido(t, id)
    expect(p?.etiqueta_status ?? null).toBeNull()   // não ficou preso em "gerando"
    expect(String(p?.etiqueta_erro)).toMatch(/SuperFrete 500/)
    superFrete()   // agora o SuperFrete responde
    expect(await acao(adm, 'gerar', id)).toMatchObject({ ok: true, status: 'released' })
  })

  it('pagamento recusado na geração: a etiqueta fica "aguardando pagamento" (não presa em "gerando"); depois "pagar" funciona uma vez só', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); superFrete({ checkoutFalha: true })
    const r = await acao(adm, 'gerar', id)
    expect(r).toMatchObject({ ok: true, status: 'pending' })
    expect(await pedido(t, id)).toMatchObject({ etiqueta_id: 'ET123', etiqueta_status: 'pending' })
    superFrete()   // saldo entrou
    expect(await acao(adm, 'pagar', id)).toMatchObject({ ok: true, status: 'released' })
    const chamadas = superFrete()
    const segunda = await acao(adm, 'pagar', id)
    expect(String(segunda.mensagem)).toMatch(/já foi paga/i)
    expect(chamadas).not.toContain('/api/v0/checkout')   // não cobrou de novo
  })

  it('só o ADM gera etiqueta', async () => {
    const t = novoBanco(); const vendedor = await equipe(t, 'vendedor'); const id = await pedidoPronto(t); const chamadas = superFrete()
    const r = await acao(vendedor, 'gerar', id)
    expect(String(r.mensagem)).toMatch(/Apenas ADM/)
    expect(chamadas).toHaveLength(0)
  })
})

describe('etiqueta: pagar', () => {
  it('se o pagamento falha, volta para "aguardando pagamento" e guarda o motivo (não fica preso em "gerando")', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); superFrete({ checkoutFalha: true })
    await acao(adm, 'gerar', id)   // fica "pending"
    const r = await acao(adm, 'pagar', id)
    expect(r).toMatchObject({ erro: true })
    expect(await pedido(t, id)).toMatchObject({ etiqueta_status: 'pending' })
    expect(String((await pedido(t, id))?.etiqueta_erro)).toMatch(/Pagamento: .*402/)
  })

  it('com um pagamento em andamento, um segundo "Pagar" é recusado sem chamar o SuperFrete', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); const chamadas = superFrete()
    await t.run((ctx) => ctx.db.patch(id, { etiqueta_id: 'ET123', etiqueta_status: 'gerando' }))   // outro clique já está pagando
    const r = await acao(adm, 'pagar', id)
    expect(String(r.mensagem)).toMatch(/não está aguardando pagamento|já está sendo feito/i)
    expect(chamadas).not.toContain('/api/v0/checkout')
  })

  it('dois "Pagar" ao mesmo tempo: só um chega ao SuperFrete', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); superFrete({ checkoutFalha: true })
    await acao(adm, 'gerar', id)   // "pending"
    const chamadas = superFrete()
    const [a, b] = await Promise.all([acao(adm, 'pagar', id), acao(adm, 'pagar', id)])
    expect(chamadas.filter((c) => c === '/api/v0/checkout')).toHaveLength(1)
    expect([a, b].filter((r) => r.ok === true)).toHaveLength(1)
  })
})

describe('etiqueta: trava de "gerando"', () => {
  it('trava recente bloqueia; trava de uma execução que morreu (mais de 12 min, sem etiqueta) deixa gerar de novo', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin'); const id = await pedidoPronto(t); superFrete()
    await t.run((ctx) => ctx.db.patch(id, { etiqueta_status: 'gerando' }))   // updated_at = agora
    expect(String((await acao(adm, 'gerar', id)).mensagem)).toMatch(/já está sendo gerada/i)
    await t.run((ctx) => ctx.db.patch(id, { updated_at: new Date(Date.now() - LIMITE_TRAVA_MS - 60_000).toISOString() }))
    expect(await acao(adm, 'gerar', id)).toMatchObject({ ok: true, status: 'released' })
  })

  it('"travar" só passa uma vez e a trava de pagamento só sai de "pending"', async () => {
    const t = novoBanco(); const id = await pedidoPronto(t)
    expect(await t.mutation(internal.etiqueta.travar, { orderId: id })).toBe(true)
    expect(await t.mutation(internal.etiqueta.travar, { orderId: id })).toBe(false)
    expect(await t.mutation(internal.etiqueta.travarPagamento, { orderId: id })).toBe(false)   // "gerando" não é "pending"
    await t.run((ctx) => ctx.db.patch(id, { etiqueta_status: 'pending' }))
    expect(await t.mutation(internal.etiqueta.travarPagamento, { orderId: id })).toBe(true)
    expect(await t.mutation(internal.etiqueta.travarPagamento, { orderId: id })).toBe(false)
  })
})
