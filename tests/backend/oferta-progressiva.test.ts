import { describe, expect, it } from 'vitest'
import { api, internal } from '../../convex/_generated/api'
import { precoDaLinha } from '../../convex/lib/regras'
import { equipe, novoBanco, pedidoPublico, semear } from './base'

/** Oferta do produto de teste: 1 por R$ 199,99 · 2 por R$ 389,99 · 3 por R$ 579,99 (pacotes, não preço unitário). */
const OFERTA = [{ qtd: 1, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }, { qtd: 3, preco_total: 579.99 }]
const ip = (n: number) => `203.0.113.${100 + n}`
const criar = (t: ReturnType<typeof novoBanco>, produto: string, qtd: number, n: number, extra: Record<string, unknown> = {}) =>
  t.mutation(internal.loja.criarPedido, {
    pedido: pedidoPublico(produto, { items: [{ product_id: produto, qtd }], ...extra }, { telefone: `2199999${String(1000 + n)}` }) as never,
    ip: ip(n),
  })

async function comOferta(t: ReturnType<typeof novoBanco>, estoque = 20, extra: Record<string, unknown> = {}) {
  const { produto } = await semear(t, { estoque, preco: 199.99, ...(extra as object) })
  await t.run((ctx) => ctx.db.patch(produto, { oferta_progressiva: OFERTA }))
  return produto as string
}

describe('oferta progressiva: os três cenários de compra', () => {
  it('1 ampola: 1 unidade, R$ 199,99, estoque -1', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const r = await criar(t, produto, 1, 1)
    expect(r.subtotal).toBe(199.99)
    expect(r.total).toBe(199.99)
    expect((await t.run((ctx) => ctx.db.get(produto as never)))?.estoque).toBe(19)
  })

  it('2 ampolas: 2 unidades, pacote de R$ 389,99 (não 2 × preço), estoque -2', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const r = await criar(t, produto, 2, 2)
    expect(r.subtotal).toBe(389.99)
    expect((await t.run((ctx) => ctx.db.get(produto as never)))?.estoque).toBe(18)
  })

  it('3 ampolas: 3 unidades, pacote de R$ 579,99, estoque -3', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const r = await criar(t, produto, 3, 3)
    expect(r.subtotal).toBe(579.99)
    expect((await t.run((ctx) => ctx.db.get(produto as never)))?.estoque).toBe(17)
  })
})

describe('oferta progressiva: registro do pedido', () => {
  it('a linha guarda quantidade, modalidade, total negociado e preço unitário equivalente', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const r = await criar(t, produto, 2, 4)
    const itens = await t.run((ctx) => ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', r.id as never)).collect())
    expect(itens).toHaveLength(1)
    expect(itens[0]).toMatchObject({ qtd: 2, preco_total: 389.99, oferta: 'progressiva', preco_unit: 195 })
    const pedido = await t.run((ctx) => ctx.db.get(r.id as never))
    expect(pedido?.total).toBe(389.99)
  })

  it('pedido sem oferta continua com preço × quantidade (demais produtos não mudam)', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 10, preco: 50 })
    const r = await criar(t, produto, 3, 5)
    expect(r.subtotal).toBe(150)
    const itens = await t.run((ctx) => ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', r.id as never)).collect())
    expect(itens[0]).toMatchObject({ preco_unit: 50, preco_total: 150, oferta: null })
  })
})

describe('oferta progressiva: segurança e regras', () => {
  it('quantidade fora das opções é recusada e não mexe no estoque', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    await expect(criar(t, produto, 4, 6)).rejects.toThrow(/opções de oferta/i)
    await expect(criar(t, produto, 1, 7, {})).resolves.toBeTruthy()   // controle: opção válida passa
    expect((await t.run((ctx) => ctx.db.get(produto as never)))?.estoque).toBe(19)
  })

  it('o preço vem do banco: não há como o navegador pedir um valor diferente', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    // o pedido só carrega produto e quantidade; o total sai da opção do banco
    const r = await criar(t, produto, 3, 8)
    expect(r.subtotal).toBe(579.99)
  })

  it('a oferta vale no lugar do preço por quantidade do mesmo produto', async () => {
    const t = novoBanco(); const produto = await comOferta(t, 20, { atacado: { qtd: 2, preco: 10 } })
    const r = await criar(t, produto, 2, 9)
    expect(r.subtotal).toBe(389.99)
  })

  it('estoque insuficiente para o pacote recusa o pedido inteiro', async () => {
    const t = novoBanco(); const produto = await comOferta(t, 2)
    await expect(criar(t, produto, 3, 10)).rejects.toThrow(/Estoque insuficiente/)
    expect((await t.run((ctx) => ctx.db.get(produto as never)))?.estoque).toBe(2)
    expect(await t.run((ctx) => ctx.db.query('orders').collect())).toHaveLength(0)
  })

  it('preço de atacado continua valendo em produtos sem oferta', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { preco: 100, atacado: { qtd: 5, preco: 80 } })
    const r = await criar(t, produto, 5, 11)
    expect(r.subtotal).toBe(400)
  })
})

describe('oferta progressiva: cadastro pelo painel do ADM', () => {
  it('salva as 3 opções e registra a alteração no histórico', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    await adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: OFERTA } })
    const p = await t.run((ctx) => ctx.db.get(produto))
    expect(p?.oferta_progressiva).toEqual(OFERTA)
    const log = await t.run((ctx) => ctx.db.query('audit_log').collect())
    expect(log.some((l: any) => l.acao === 'alterar_preco')).toBe(true)
  })

  it('aceita quantidades editadas (ex.: 1, 2 e 4) e ordena pela quantidade', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    await adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: [
      { qtd: 4, preco_total: 700 }, { qtd: 1, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }] } })
    const p = await t.run((ctx) => ctx.db.get(produto))
    expect(p?.oferta_progressiva?.map((o) => o.qtd)).toEqual([1, 2, 4])
  })

  it('desliga a oferta com null (volta ao preço normal)', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const adm = await equipe(t, 'admin')
    await adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: null } })
    const p = await t.run((ctx) => ctx.db.get(produto as never))
    expect(p?.oferta_progressiva ?? null).toBeNull()
    const r = await criar(t, produto as string, 2, 12)
    expect(r.subtotal).toBe(399.98)   // 2 × R$ 199,99: sem oferta, vale o preço normal
  })

  it('recusa oferta sem exatamente 3 opções', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    await expect(adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: OFERTA.slice(0, 2) } }))
      .rejects.toThrow(/exatamente 3/)
  })

  it('recusa quantidades repetidas', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    await expect(adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: [
      { qtd: 2, preco_total: 300 }, { qtd: 2, preco_total: 280 }, { qtd: 3, preco_total: 400 }] } }))
      .rejects.toThrow(/não podem repetir/)
  })

  it('recusa opção que sai por unidade mais cara que a anterior (preço progressivamente menor)', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    // 3 unidades por R$ 620 = R$ 206,67 cada, mais caro que os R$ 194,99 do pacote de 2
    await expect(adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: [
      { qtd: 1, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }, { qtd: 3, preco_total: 620 }] } }))
      .rejects.toThrow(/mais barata|menos que/)
  })

  it('vendedor não consegue alterar a oferta', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const vend = await equipe(t, 'vendedor')
    await expect(vend.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: OFERTA } })).rejects.toThrow()
  })
})

describe('oferta progressiva: canal da equipe e entradas inválidas', () => {
  it('pedido lançado pela equipe usa o mesmo preço de pacote', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const vend = await equipe(t, 'vendedor')
    const r: any = await vend.como.mutation(api.loja.criarPedidoEquipe, {
      pedido: { ...pedidoPublico(produto, { items: [{ product_id: produto, qtd: 3 }], canal: 'vendedor' }), canal: 'vendedor' } as any,
    })
    expect(r.subtotal).toBe(579.99)
    expect((await t.run((ctx) => ctx.db.get(produto as never)))?.estoque).toBe(17)
  })

  it('equipe: quantidade fora da oferta é recusada', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const vend = await equipe(t, 'vendedor')
    await expect(vend.como.mutation(api.loja.criarPedidoEquipe, {
      pedido: { ...pedidoPublico(produto, { items: [{ product_id: produto, qtd: 5 }], canal: 'vendedor' }), canal: 'vendedor' } as any,
    })).rejects.toThrow(/opções de oferta/)
  })

  it('quantidade zero ou negativa é recusada, mesmo com oferta', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    await expect(criar(t, produto, 0, 20)).rejects.toThrow(/Quantidade inválida/)
    await expect(criar(t, produto, -2, 21)).rejects.toThrow(/Quantidade inválida/)
  })

  it('quantidade fracionária vira a opção inteira (nunca preço de quantidade quebrada)', async () => {
    const t = novoBanco(); const produto = await comOferta(t)
    const r = await criar(t, produto, 2.9, 22)   // Math.floor → 2 → pacote de 2
    expect(r.subtotal).toBe(389.99)
  })

  it('admin não aceita preço de oferta acima do teto', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    await expect(adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: [
      { qtd: 1, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }, { qtd: 3, preco_total: 2_000_000 }] } }))
      .rejects.toThrow(/Preço total da oferta inválido/)
  })

  it('admin não aceita quantidade fracionária nem zero na oferta', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const adm = await equipe(t, 'admin')
    await expect(adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: [
      { qtd: 1.5, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }, { qtd: 3, preco_total: 579.99 }] } }))
      .rejects.toThrow(/Quantidade da oferta inválida/)
    await expect(adm.como.mutation(api.admin.salvarProduto, { produto: { id: produto, oferta_progressiva: [
      { qtd: 0, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }, { qtd: 3, preco_total: 579.99 }] } }))
      .rejects.toThrow(/Quantidade da oferta inválida/)
  })
})

describe('oferta progressiva: regra pura', () => {
  it('precoDaLinha devolve o pacote e null para quantidade fora da oferta', () => {
    const p = { preco_venda: 199.99, qtd_atacado: null, preco_atacado: null, oferta_progressiva: OFERTA }
    expect(precoDaLinha(p, 2)).toEqual({ preco_unit: 195, preco_total: 389.99, oferta: 'progressiva' })
    expect(precoDaLinha(p, 4)).toBeNull()
  })
})
