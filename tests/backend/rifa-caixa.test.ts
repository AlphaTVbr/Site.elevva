import { describe, expect, it } from 'vitest'
import { api } from '../../convex/_generated/api'
import { equipe, novoBanco } from './base'

const DIA = '2026-11-28'
const MEIO_DO_DIA = `${DIA}T15:00:00.000Z`   // 12:00 em Brasília: cai no dia certo em qualquer fuso de referência

/** Uma reserva de número (como a página pública grava) e, se `pagoEm`, a marcação de pagamento do ADM. */
async function reservar(t: ReturnType<typeof novoBanco>, numero: number, nome = 'Ana') {
  await t.run((ctx) => ctx.db.insert('rifinha_numeros', { numero, nome, telefone: '21999990001', pago: false,
    created_at: MEIO_DO_DIA, expira_em: '2099-01-01T00:00:00.000Z' }))
}

describe('preço da rifa salvo no banco', () => {
  it('começa em R$ 20; o ADM muda; valor fora da faixa é recusado; só o ADM mexe', async () => {
    const t = novoBanco()
    const adm = await equipe(t, 'admin')
    const vend = await equipe(t, 'vendedor')
    expect(await t.query(api.rifinha.preco, {})).toBe(20)
    expect(await adm.como.mutation(api.rifinha.precoSalvar, { preco: 25.5 })).toEqual({ ok: true, preco: 25.5 })
    expect(await t.query(api.rifinha.preco, {})).toBe(25.5)
    expect(await adm.como.mutation(api.rifinha.precoSalvar, { preco: 0 })).toEqual({ ok: false, erro: 'fora_do_limite' })
    await expect(vend.como.mutation(api.rifinha.precoSalvar, { preco: 30 })).rejects.toThrow(/Sem permissão/)
  })
})

describe('pagamento da rifa guarda data, valor e quem confirmou', () => {
  it('marcar como pago grava o preço do momento; mudar o preço depois não mexe nos já pagos', async () => {
    const t = novoBanco()
    const adm = await equipe(t, 'admin', 'Carla ADM')
    await reservar(t, 7)
    await adm.como.mutation(api.rifinha.marcarPago, { numero: 7, pago: true })
    const pago = await t.run((ctx) => ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', 7)).first())
    expect(pago).toMatchObject({ pago: true, pago_valor: 20, expira_em: null })
    expect(pago!.pago_em).toBeTruthy()
    expect(pago!.pago_por).toBe(adm.perfil)

    await adm.como.mutation(api.rifinha.precoSalvar, { preco: 50 })
    const depois = await t.run((ctx) => ctx.db.get(pago!._id))
    expect(depois!.pago_valor).toBe(20)
  })

  it('desmarcar limpa o pagamento e devolve o prazo', async () => {
    const t = novoBanco()
    const adm = await equipe(t, 'admin')
    await reservar(t, 3)
    await adm.como.mutation(api.rifinha.marcarPago, { numero: 3, pago: true })
    await adm.como.mutation(api.rifinha.marcarPago, { numero: 3, pago: false })
    const r = await t.run((ctx) => ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', 3)).first())
    expect(r).toMatchObject({ pago: false, pago_em: null, pago_valor: null, pago_por: null })
    expect(r!.expira_em).toBeTruthy()
  })
})

describe('caixa do dia inclui a rifa', () => {
  it('soma os números pagos no dia como uma linha Rifinha (Pix), com o valor de cada um', async () => {
    const t = novoBanco()
    const adm = await equipe(t, 'admin', 'Carla ADM')
    await adm.como.mutation(api.rifinha.precoSalvar, { preco: 20 })
    await reservar(t, 1); await reservar(t, 2); await reservar(t, 3)
    await adm.como.mutation(api.rifinha.marcarPago, { numero: 1, pago: true })
    await adm.como.mutation(api.rifinha.marcarPago, { numero: 2, pago: true })
    await adm.como.mutation(api.rifinha.precoSalvar, { preco: 30 })
    await adm.como.mutation(api.rifinha.marcarPago, { numero: 3, pago: true })
    // o teste usa um dia fixo: os pagamentos recebem o horário do dia dele (marcarPago usa o relógio real)
    // pagamento de ontem (outro dia) não entra no caixa de hoje
    await t.run(async (ctx) => {
      for (const n of [2, 3]) {
        const r = await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', n)).first()
        await ctx.db.patch(r!._id, { pago_em: MEIO_DO_DIA })
      }
      const r = await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', 1)).first()
      await ctx.db.patch(r!._id, { pago_em: '2026-11-27T15:00:00.000Z' })
    })

    const linhas = await adm.como.query(api.relatorios.caixa, { dia: DIA })
    const rifa = linhas.find((l: any) => l.vendedor === 'Rifinha')!
    expect(rifa).toMatchObject({ forma: 'pix', pagamentos: 2, valor_recebido: 50, frete_repasse: 0 })
    expect(rifa.confirmado_por).toBe('Carla ADM')
  })

  it('números pagos antes da coluna de data ficam fora do caixa (sem data não dá para saber o dia)', async () => {
    const t = novoBanco()
    const adm = await equipe(t, 'admin')
    await t.run((ctx) => ctx.db.insert('rifinha_numeros', { numero: 9, nome: 'Antiga', telefone: '21999990009', pago: true,
      created_at: MEIO_DO_DIA, expira_em: null }))
    const linhas = await adm.como.query(api.relatorios.caixa, { dia: DIA })
    expect(linhas.find((l: any) => l.vendedor === 'Rifinha')).toBeUndefined()
  })
})
