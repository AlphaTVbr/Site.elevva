import { describe, expect, it } from 'vitest'
import { brPhone, precoUnitario } from '../../convex/lib/regras'
import { estaAberto, estaPago } from '../../convex/lib/pedido'

describe('regras de negócio puras', () => {
  it('brPhone tira o 55 e o 0 de operadora e deixa só dígitos', () => {
    expect(brPhone('+55 (21) 99999-0001')).toBe('21999990001')
    expect(brPhone('021 99999-0001')).toBe('21999990001')
    expect(brPhone('(21) 99999-0001')).toBe('21999990001')
    expect(brPhone('abc')).toBe('')
  })
  it('precoUnitario: atacado só a partir da quantidade, e só se os dois campos existirem', () => {
    const p = { preco_venda: 100, qtd_atacado: 5, preco_atacado: 80 }
    expect(precoUnitario(p, 4)).toBe(100)
    expect(precoUnitario(p, 5)).toBe(80)
    expect(precoUnitario({ preco_venda: 100 }, 50)).toBe(100)
    expect(precoUnitario({ preco_venda: 100, qtd_atacado: 5 }, 50)).toBe(100)
  })
  it('estaPago e estaAberto separam os status', () => {
    for (const s of ['pago', 'enviado', 'entregue']) expect(estaPago(s)).toBe(true)
    for (const s of ['recebido', 'cancelado', 'reserva_expirada']) expect(estaPago(s)).toBe(false)
    for (const s of ['recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento']) expect(estaAberto(s)).toBe(true)
    for (const s of ['pago', 'cancelado', 'reserva_expirada']) expect(estaAberto(s)).toBe(false)
  })
})
