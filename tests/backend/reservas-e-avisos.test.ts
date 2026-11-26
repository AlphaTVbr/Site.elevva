import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { internal } from '../../convex/_generated/api'
import { novoBanco, pedidoPublico, semear } from './base'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

async function pedidoComReserva(t: ReturnType<typeof novoBanco>, qtd = 3) {
  const { produto } = await semear(t, { estoque: 10 })
  const r = await t.mutation(internal.loja.criarPedido, { pedido: pedidoPublico(produto, { items: [{ product_id: produto, qtd }] }) as never, ip: '203.0.113.5' })
  const id = r.id as never
  return { produto, id, estoque: () => t.run(async (ctx) => (await ctx.db.get(produto))!.estoque) }
}
const venceEm = (t: ReturnType<typeof novoBanco>, id: never, minutos: number) =>
  t.run((ctx) => ctx.db.patch(id, { reservado_ate: new Date(Date.now() + minutos * 60_000).toISOString() }))
const outbox = (t: ReturnType<typeof novoBanco>, tipo: string) =>
  t.run(async (ctx) => (await ctx.db.query('notifications_outbox').collect()).filter((n) => n.tipo === tipo))

describe('reservas: expiração devolve o estoque', () => {
  it('reserva vencida vira "reserva expirada" e o estoque volta (uma vez só)', async () => {
    const t = novoBanco(); const { id, estoque } = await pedidoComReserva(t)
    expect(await estoque()).toBe(7)
    await venceEm(t, id, -5)
    await t.mutation(internal.rotinas.aplicarPedido, { id })
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('reserva_expirada')
    expect(await estoque()).toBe(10)
    await t.mutation(internal.rotinas.aplicarPedido, { id })   // de novo: não pode devolver em dobro
    expect(await estoque()).toBe(10)
    const hist = await t.run((ctx) => ctx.db.query('order_status_history').collect())
    expect(hist.filter((h) => h.para === 'reserva_expirada')).toHaveLength(1)
  })

  it('reserva ainda válida não é tocada', async () => {
    const t = novoBanco(); const { id, estoque } = await pedidoComReserva(t)
    await venceEm(t, id, 120)
    await t.mutation(internal.rotinas.aplicarPedido, { id })
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).not.toBe('reserva_expirada')
    expect(await estoque()).toBe(7)
  })

  it('aviso de "vence em até 30 min" sai uma vez só', async () => {
    const t = novoBanco(); const { id } = await pedidoComReserva(t)
    await venceEm(t, id, 20)
    await t.mutation(internal.rotinas.aplicarPedido, { id })
    await t.mutation(internal.rotinas.aplicarPedido, { id })
    expect(await outbox(t, 'reserva_expirando')).toHaveLength(1)
  })

  it('o cron agenda um processamento por pedido e expira os vencidos', async () => {
    const t = novoBanco(); const { id, estoque } = await pedidoComReserva(t)
    await venceEm(t, id, -1)
    expect(await t.mutation(internal.rotinas.reservas, {})).toBe(1)   // 1 pedido com ação pendente
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('reserva_expirada')
    expect(await estoque()).toBe(10)
    expect(await t.mutation(internal.rotinas.reservas, {})).toBe(0)   // nada mais a fazer
  })

  it('falha ao processar um pedido gera alerta urgente ao ADM, no máximo 1 por hora', async () => {
    const t = novoBanco(); const { id } = await pedidoComReserva(t)
    for (let i = 0; i < 3; i++) await t.mutation(internal.rotinas.registrarFalhaPedido, { id, erro: 'falha simulada' })
    const alertas = await outbox(t, 'alerta_rotina')
    expect(alertas).toHaveLength(1)
    expect(alertas[0].urgente).toBe(true)
  })
})

describe('fila de avisos push: nada se perde', () => {
  const semearAviso = (t: ReturnType<typeof novoBanco>) => t.run((ctx) => ctx.db.insert('notifications_outbox', {
    tipo: 'teste', titulo: 't', corpo: 'c', urgente: false, created_at: new Date().toISOString(), enviado_em: null, erro: null }))
  const lote = async (t: ReturnType<typeof novoBanco>) => (await t.mutation(internal.avisosFila.reservarLote, {})).lote.map((n) => n.id)
  const estado = (t: ReturnType<typeof novoBanco>, id: never) => t.run((ctx) => ctx.db.get(id))

  it('a reserva traz o aviso uma vez e não repete enquanto está em envio', async () => {
    const t = novoBanco(); const id = await semearAviso(t)
    expect(await lote(t)).toEqual([id])
    expect(await lote(t)).toEqual([])
  })

  it('reserva que passou de 5 min sem concluir (execução caiu) é reassumida', async () => {
    const t = novoBanco(); const id = await semearAviso(t)
    await lote(t)
    await t.run((ctx) => ctx.db.patch(id, { reservado_em: new Date(Date.now() - 6 * 60_000).toISOString() }))
    expect(await lote(t)).toEqual([id])
  })

  it('falha passageira volta para a fila; na 3ª tentativa encerra com o erro', async () => {
    const t = novoBanco(); const id = await semearAviso(t)
    await lote(t)
    await t.mutation(internal.avisosFila.registrarErro, { id, erro: 'rede fora' })
    expect(await estado(t, id)).toMatchObject({ enviado_em: null, reservado_em: null, tentativas: 1 })
    expect(await lote(t)).toEqual([id])
    await t.mutation(internal.avisosFila.registrarErro, { id, erro: 'rede fora' })
    await t.mutation(internal.avisosFila.registrarErro, { id, erro: 'rede fora' })
    const fim = await estado(t, id)
    expect(fim?.enviado_em).toBeTruthy()
    expect(fim?.erro).toBe('rede fora')
    expect(await lote(t)).toEqual([])
  })

  it('aviso concluído não volta; aviso agendado para depois não sai antes da hora', async () => {
    const t = novoBanco(); const id = await semearAviso(t)
    await lote(t)
    await t.mutation(internal.avisosFila.concluirAviso, { id })
    expect(await lote(t)).toEqual([])
    const futuro = await t.run((ctx) => ctx.db.insert('notifications_outbox', { tipo: 'teste', titulo: 't', corpo: 'c', urgente: false,
      created_at: new Date().toISOString(), enviado_em: null, erro: null, enviar_apos: new Date(Date.now() + 3600_000).toISOString() }))
    expect(await lote(t)).not.toContain(futuro)
  })
})
