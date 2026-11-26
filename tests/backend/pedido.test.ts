import { describe, expect, it } from 'vitest'
import { internal } from '../../convex/_generated/api'
import { novoBanco, pedidoPublico, semear } from './base'

const ip = '203.0.113.10'
const criar = (t: ReturnType<typeof novoBanco>, pedido: ReturnType<typeof pedidoPublico>, enderecoIp = ip) =>
  t.mutation(internal.loja.criarPedido, { pedido: pedido as never, ip: enderecoIp })

describe('criarPedido (visitante)', () => {
  it('o total vem do preço do banco, e o estoque baixa pela quantidade', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 10, preco: 100 })
    const r = await criar(t, pedidoPublico(produto, { items: [{ product_id: produto, qtd: 3 }] }))
    expect(r.subtotal).toBe(300)
    const p = await t.run((ctx) => ctx.db.get(produto))
    expect(p?.estoque).toBe(7)
  })

  it('preço de atacado só vale a partir da quantidade configurada', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { preco: 100, atacado: { qtd: 5, preco: 80 } })
    expect((await criar(t, pedidoPublico(produto, { items: [{ product_id: produto, qtd: 4 }] }), '203.0.113.1')).subtotal).toBe(400)
    expect((await criar(t, pedidoPublico(produto, { items: [{ product_id: produto, qtd: 5 }] }, { telefone: '21999990002' }), '203.0.113.2')).subtotal).toBe(400)
  })

  it('estoque insuficiente recusa o pedido e não mexe no estoque', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 2 })
    await expect(criar(t, pedidoPublico(produto, { items: [{ product_id: produto, qtd: 3 }] }))).rejects.toThrow(/Estoque insuficiente/)
    expect((await t.run((ctx) => ctx.db.get(produto)))?.estoque).toBe(2)
    expect(await t.run((ctx) => ctx.db.query('orders').collect())).toHaveLength(0)
  })

  it('produto inexistente ou inativo é recusado', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    await t.run((ctx) => ctx.db.patch(produto, { ativo: false }))
    await expect(criar(t, pedidoPublico(produto))).rejects.toThrow(/indisponível/i)
  })

  it('parcelas acima do máximo configurado são recusadas; Pix sempre vira 1x', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    await expect(criar(t, pedidoPublico(produto, { forma_pagamento: 'credito', parcelas: 999 }))).rejects.toThrow(/máximo de parcelas/i)
    const pix = await criar(t, pedidoPublico(produto, { forma_pagamento: 'pix', parcelas: 5 }), '203.0.113.20')
    expect(pix.parcelas).toBe(1)
    const cred = await criar(t, pedidoPublico(produto, { forma_pagamento: 'credito', parcelas: 3 }, { telefone: '21999990003' }), '203.0.113.21')
    expect(cred.parcelas).toBe(3)
  })

  it('no máximo 3 pedidos em aberto por telefone', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 })
    for (let i = 0; i < 3; i++) await criar(t, pedidoPublico(produto), `203.0.113.${30 + i}`)
    await expect(criar(t, pedidoPublico(produto), '203.0.113.40')).rejects.toThrow(/pedidos em aberto/i)
  })

  it('a resposta traz só o primeiro nome (o telefone pode ser de outra pessoa)', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const r = await criar(t, pedidoPublico(produto, {}, { nome: 'Maria da Silva Santos' }))
    expect(r.cliente.nome).toBe('Maria')
  })

  it('visitante NÃO sobrescreve o cadastro de um cliente que já existe', async () => {
    const t = novoBanco(); const { produto } = await semear(t)
    const original = await t.run((ctx) => ctx.db.insert('customers', {
      telefone: '21999990001', nome: 'Cliente Original', cep: '99999999', logradouro: 'Rua Original', bairro: 'Bairro Original',
      cidade: 'Niterói', uf: 'RJ', numero: '1', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }))
    // outra pessoa digita o telefone do cliente com dados dela
    await criar(t, pedidoPublico(produto, {}, { nome: 'Invasor', cep: '11111111', logradouro: 'Rua do Invasor', cidade: 'Outra' }))
    const depois = await t.run((ctx) => ctx.db.get(original))
    expect(depois?.nome).toBe('Cliente Original')
    expect(depois?.logradouro).toBe('Rua Original')
    expect(depois?.cep).toBe('99999999')
  })

  it('limite por IP: o 21º pedido na mesma hora é recusado, outro IP continua passando', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 100 })
    for (let i = 0; i < 20; i++) await criar(t, pedidoPublico(produto, {}, { telefone: `2199999${String(1000 + i)}` }), '198.51.100.7')
    await expect(criar(t, pedidoPublico(produto, {}, { telefone: '21988887777' }), '198.51.100.7')).rejects.toThrow(/Muitos pedidos/i)
    await expect(criar(t, pedidoPublico(produto, {}, { telefone: '21988887778' }), '198.51.100.8')).resolves.toBeTruthy()
  })
})
