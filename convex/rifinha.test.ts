// Rifinha (versão 2): regras no servidor, testadas sem conta Convex (convex-test).
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import schema from './schema'

const modulos = import.meta.glob('./**/*.ts')
const MARIA = { nome: 'Maria Lima', telefone: '(21) 98765-4321' }

async function preparar() {
  const t = convexTest(schema, modulos)
  await t.run((ctx) => ctx.db.insert('perfis', { userId: 'adm1', nome: 'Ana', papel: 'admin', ativo: true, vende: true, ausente: false }))
  await t.run((ctx) => ctx.db.insert('perfis', { userId: 'ven1', nome: 'Bia', papel: 'vendedor', ativo: true, vende: true, ausente: false }))
  return { t, adm: t.withIdentity({ subject: 'adm1|s' }), vendedora: t.withIdentity({ subject: 'ven1|s' }) }
}
// o simulador avança o relógio 1 ms por operação: prazo confere com folga de 1 s
const perto = (valor: number | null, esperado: number) => expect(Math.abs((valor ?? 0) - esperado)).toBeLessThan(1000)
const reservaDe = async (t: any, numero: number) => t.run(async (ctx: any) => {
  const l = await ctx.db.query('rifinhaNumeros').withIndex('por_numero', (q: any) => q.eq('numero', numero)).first()
  return l ? ctx.db.get(l.reservaId) : null
})

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-25T12:00:00Z')) })
afterEach(() => vi.useRealTimers())

describe('reservar', () => {
  test('reserva números e cobra números × preço (R$ 20 cada)', async () => {
    const { t } = await preparar()
    const r = await t.mutation(api.rifinha.reservar, { numeros: [7, 3], ...MARIA })
    expect(r.ok).toBe(true)
    expect(r.situacao).toMatchObject({ aPagar: [3, 7], valor: 40, pagos: [] })
    perto(r.situacao.expiraEm, Date.now() + 5 * 60_000)
    expect((await t.query(api.rifinha.publico, {})).ocupados).toEqual([3, 7])
  })

  test('BUG DA V1 NÃO VOLTA: depois de pago, reservar outro cobra SÓ o novo', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [3, 7], ...MARIA })
    const r1 = await reservaDe(t, 3)
    await adm.mutation(api.rifinha.marcarPaga, { reservaId: r1._id, paga: true })
    const r = await t.mutation(api.rifinha.reservar, { numeros: [12], ...MARIA })
    expect(r.situacao).toMatchObject({ aPagar: [12], valor: 20, pagos: [3, 7] })
    perto(r.situacao.expiraEm, Date.now() + 5 * 60_000)   // prazo novo (não herda o da compra antiga)
  })

  test('dois pedidos aguardando do mesmo telefone somam; o prazo é o que vence primeiro', async () => {
    const { t } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [1], ...MARIA })
    vi.advanceTimersByTime(2 * 60_000)
    const r = await t.mutation(api.rifinha.reservar, { numeros: [2], ...MARIA })
    expect(r.situacao).toMatchObject({ aPagar: [1, 2], valor: 40 })
    perto(r.situacao.expiraEm, Date.now() + 3 * 60_000)
  })

  test('número de outra pessoa: recusa e diz quais', async () => {
    const { t } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [5], nome: 'João', telefone: '11999998888' })
    expect(await t.mutation(api.rifinha.reservar, { numeros: [5, 6], ...MARIA })).toEqual({ ok: false, erro: 'numero_ocupado', ocupados: [5] })
    expect((await t.query(api.rifinha.publico, {})).ocupados).toEqual([5])   // o 6 não ficou reservado pela metade
  })

  test('pedir de novo um número que já é seu não duplica nem cobra duas vezes', async () => {
    const { t } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [9], ...MARIA })
    const r = await t.mutation(api.rifinha.reservar, { numeros: [9], ...MARIA })
    expect(r.situacao).toMatchObject({ aPagar: [9], valor: 20 })
  })

  test('limite de 10 números por telefone (contando os já pagos)', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [1, 2, 3, 4, 5, 6, 7, 8], ...MARIA })
    await adm.mutation(api.rifinha.marcarPaga, { reservaId: (await reservaDe(t, 1))._id, paga: true })
    expect(await t.mutation(api.rifinha.reservar, { numeros: [9, 10, 11], ...MARIA })).toEqual({ ok: false, erro: 'limite_por_telefone', restantes: 2 })
  })

  test('validações: nome, telefone, números fora da rifa', async () => {
    const { t } = await preparar()
    expect((await t.mutation(api.rifinha.reservar, { numeros: [1], nome: 'A', telefone: '21987654321' })).erro).toBe('nome_invalido')
    expect((await t.mutation(api.rifinha.reservar, { numeros: [1], nome: 'Ana', telefone: '1234' })).erro).toBe('telefone_invalido')
    expect((await t.mutation(api.rifinha.reservar, { numeros: [41], ...MARIA })).erro).toBe('numero_invalido')
    expect((await t.mutation(api.rifinha.reservar, { numeros: [], ...MARIA })).erro).toBe('numero_invalido')
  })

  test('telefone com +55, espaços e traços é o mesmo telefone', async () => {
    const { t } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [4], nome: 'Maria', telefone: '+55 21 98765-4321' })
    expect(await t.query(api.rifinha.minhaSituacao, { telefone: '21987654321' })).toMatchObject({ aPagar: [4], valor: 20 })
  })
})

describe('prazo de 5 minutos', () => {
  test('passou o prazo: o número volta a ficar livre e outra pessoa pode reservar', async () => {
    const { t } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [8], ...MARIA })
    vi.advanceTimersByTime(5 * 60_000 + 1000)
    expect((await t.query(api.rifinha.publico, {})).ocupados).toEqual([])
    expect(await t.query(api.rifinha.minhaSituacao, { telefone: MARIA.telefone })).toMatchObject({ aPagar: [], valor: 0, expiraEm: null })
    expect((await t.mutation(api.rifinha.reservar, { numeros: [8], nome: 'João', telefone: '11999998888' })).ok).toBe(true)
  })

  test('o agendador expira as vencidas e não mexe nas pagas', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [1], ...MARIA })
    await t.mutation(api.rifinha.reservar, { numeros: [2], nome: 'João', telefone: '11999998888' })
    await adm.mutation(api.rifinha.marcarPaga, { reservaId: (await reservaDe(t, 2))._id, paga: true })
    vi.advanceTimersByTime(6 * 60_000)
    expect(await t.mutation(internal.rifinha.expirar, {})).toBe(1)
    expect((await t.query(api.rifinha.publico, {})).ocupados).toEqual([2])
  })

  test('ADM reativa reserva expirada como paga (pagou em cima da hora)', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [15, 16], ...MARIA })
    vi.advanceTimersByTime(6 * 60_000)
    await t.mutation(internal.rifinha.expirar, {})
    const { expiradas } = await adm.query(api.rifinha.listar, {})
    expect(await adm.mutation(api.rifinha.reativar, { reservaId: expiradas[0]._id, paga: true })).toEqual({ ok: true })
    expect(await t.query(api.rifinha.minhaSituacao, { telefone: MARIA.telefone })).toMatchObject({ aPagar: [], pagos: [15, 16] })
  })

  test('não reativa se alguém já pegou o número', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [15], ...MARIA })
    vi.advanceTimersByTime(6 * 60_000)
    await t.mutation(api.rifinha.reservar, { numeros: [15], nome: 'João', telefone: '11999998888' })
    const { expiradas } = await adm.query(api.rifinha.listar, {})
    expect(await adm.mutation(api.rifinha.reativar, { reservaId: expiradas[0]._id, paga: true })).toEqual({ ok: false, erro: 'numero_ocupado', ocupados: [15] })
  })
})

describe('painel (só ADM)', () => {
  test('pagamento parcial: liberar um número reduz o valor da reserva', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [20, 21], ...MARIA })
    await adm.mutation(api.rifinha.liberarNumero, { numero: 20 })
    expect(await t.query(api.rifinha.minhaSituacao, { telefone: MARIA.telefone })).toMatchObject({ aPagar: [21], valor: 20 })
  })

  test('vendedora e visitante não acessam funções de ADM', async () => {
    const { t, vendedora } = await preparar()
    await expect(vendedora.query(api.rifinha.listar, {})).rejects.toThrow('acesso negado')
    await expect(t.mutation(api.rifinha.limpar, {})).rejects.toThrow('acesso negado')
  })

  test('quantidade de números: 5 a 200 e nunca abaixo do maior reservado', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [30], ...MARIA })
    expect(await adm.mutation(api.rifinha.salvarTotal, { total: 4 })).toEqual({ ok: false, erro: 'fora_do_limite' })
    expect(await adm.mutation(api.rifinha.salvarTotal, { total: 20 })).toEqual({ ok: false, erro: 'abaixo_do_reservado', maior: 30 })
    expect(await adm.mutation(api.rifinha.salvarTotal, { total: 60 })).toEqual({ ok: true, total: 60 })
    expect((await t.query(api.rifinha.publico, {})).total).toBe(60)
    expect((await t.mutation(api.rifinha.reservar, { numeros: [55], nome: 'João', telefone: '11999998888' })).ok).toBe(true)
  })

  test('zerar a rifa libera tudo', async () => {
    const { t, adm } = await preparar()
    await t.mutation(api.rifinha.reservar, { numeros: [1, 2], ...MARIA })
    expect(await adm.mutation(api.rifinha.limpar, {})).toBe(2)
    expect((await t.query(api.rifinha.publico, {})).ocupados).toEqual([])
  })
})
