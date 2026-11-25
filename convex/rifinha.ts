/**
 * Rifinha (versão 2). Regra de ouro: o SERVIDOR decide tudo — quais números estão livres, quanto a pessoa deve
 * e até quando. A tela só mostra.
 *
 * - Cada reserva é um registro (`rifinhaReservas`) com os números, o valor (números × preço) e o status:
 *   aguardando (prazo de 5 min) → paga | expirada | cancelada.
 * - "Quanto falta pagar" = soma das reservas AGUARDANDO do telefone. Reserva paga nunca entra na conta
 *   (o erro da versão 1 — cobrar de novo números já pagos — não tem como acontecer).
 * - Número ocupado = existe linha em `rifinhaNumeros` (reserva aguardando dentro do prazo, ou paga).
 *   Reserva vencida libera os números (no começo de cada reserva e pelo agendador, a cada minuto).
 */
import { v } from 'convex/values'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { exigirAdmin } from './lib/acesso'
import { telefoneBR, telefoneValido } from './lib/telefone'

export const PADRAO = {
  total: 40, preco: 20, maxPorTelefone: 10, prazoMin: 5,
  premios: ['a gente seleciona no site', 'a gente seleciona no site (a que estiver disponível em estoque).', 'a gente seleciona no site'],
}
export const TOTAL_MIN = 5
export const TOTAL_MAX = 200
const reais = (n: number) => Math.round(n * 100) / 100

async function lerConfig(ctx: QueryCtx) {
  const c = await ctx.db.query('rifinhaConfig').first()
  return { ...PADRAO, ...(c ?? {}), _id: c?._id }
}

/** Reservas vencidas viram "expirada" e os números voltam a ficar livres. Devolve quantas expiraram. */
async function expirarVencidas(ctx: MutationCtx, agora: number): Promise<number> {
  const vencidas = await ctx.db.query('rifinhaReservas')
    .withIndex('por_status', (q) => q.eq('status', 'aguardando').lte('expiraEm', agora)).collect()
  for (const r of vencidas) {
    for (const n of await ctx.db.query('rifinhaNumeros').withIndex('por_reserva', (q) => q.eq('reservaId', r._id)).collect()) await ctx.db.delete(n._id)
    await ctx.db.patch(r._id, { status: 'expirada', expiradaEm: agora })
  }
  return vencidas.length
}

/** Situação de um telefone: o que falta pagar (só reservas aguardando, dentro do prazo) e o que já está pago. */
async function situacaoDo(ctx: QueryCtx, telefone: string, agora: number) {
  const aguardando = (await ctx.db.query('rifinhaReservas').withIndex('por_telefone', (q) => q.eq('telefone', telefone).eq('status', 'aguardando')).collect())
    .filter((r) => r.expiraEm > agora)
  const pagas = await ctx.db.query('rifinhaReservas').withIndex('por_telefone', (q) => q.eq('telefone', telefone).eq('status', 'paga')).collect()
  const ordena = (ns: number[]) => [...ns].sort((a, b) => a - b)
  return {
    aPagar: ordena(aguardando.flatMap((r) => r.numeros)),
    valor: reais(aguardando.reduce((s, r) => s + r.valor, 0)),
    expiraEm: aguardando.length ? Math.min(...aguardando.map((r) => r.expiraEm)) : null,
    pagos: ordena(pagas.flatMap((r) => r.numeros)),
  }
}

// ======================= público (site da rifa) =======================

/** Tela da rifa: quantidade, preço, prêmios e números ocupados. */
export const publico = query({
  args: {},
  handler: async (ctx) => {
    const c = await lerConfig(ctx)
    const agora = Date.now()
    const ocupados: number[] = []
    for (const linha of await ctx.db.query('rifinhaNumeros').collect()) {
      const r = await ctx.db.get(linha.reservaId)
      if (r && (r.status === 'paga' || (r.status === 'aguardando' && r.expiraEm > agora))) ocupados.push(linha.numero)
    }
    return { total: c.total, preco: c.preco, maxPorTelefone: c.maxPorTelefone, premios: c.premios, ocupados: ocupados.sort((a, b) => a - b) }
  },
})

/** A pessoa reserva números. Devolve a situação do telefone (o valor a pagar já vem certo) e o Pix. */
export const reservar = mutation({
  args: { numeros: v.array(v.number()), nome: v.string(), telefone: v.string() },
  handler: async (ctx, a) => {
    const c = await lerConfig(ctx)
    const agora = Date.now()
    const nome = a.nome.trim().replace(/\s+/g, ' ')
    const tel = telefoneBR(a.telefone)
    if (nome.length < 2 || nome.length > 100) return { ok: false as const, erro: 'nome_invalido' as const }
    if (!telefoneValido(tel)) return { ok: false as const, erro: 'telefone_invalido' as const }
    const pedidos = [...new Set(a.numeros.filter((n) => Number.isInteger(n)))].sort((x, y) => x - y)
    if (!pedidos.length || pedidos.length > c.maxPorTelefone || pedidos[0] < 1 || pedidos[pedidos.length - 1] > c.total)
      return { ok: false as const, erro: 'numero_invalido' as const }

    await expirarVencidas(ctx, agora)   // números vencidos voltam a ficar livres antes de reservar

    const novos: number[] = [], ocupados: number[] = []
    for (const n of pedidos) {
      const linha = await ctx.db.query('rifinhaNumeros').withIndex('por_numero', (q) => q.eq('numero', n)).first()
      if (!linha) { novos.push(n); continue }
      const dono = await ctx.db.get(linha.reservaId)
      if (dono?.telefone !== tel) ocupados.push(n)   // número que já é desta pessoa: não reserva de novo
    }
    if (ocupados.length) return { ok: false as const, erro: 'numero_ocupado' as const, ocupados }

    const s = await situacaoDo(ctx, tel, agora)
    const jaTem = s.aPagar.length + s.pagos.length
    if (jaTem + novos.length > c.maxPorTelefone)
      return { ok: false as const, erro: 'limite_por_telefone' as const, restantes: Math.max(c.maxPorTelefone - jaTem, 0) }

    if (novos.length) {
      const reservaId = await ctx.db.insert('rifinhaReservas', {
        nome, telefone: tel, numeros: novos, valor: reais(novos.length * c.preco), status: 'aguardando', expiraEm: agora + c.prazoMin * 60_000,
      })
      for (const n of novos) await ctx.db.insert('rifinhaNumeros', { numero: n, reservaId })
    }
    const config = await ctx.db.query('rifinhaConfig').first()
    return { ok: true as const, situacao: await situacaoDo(ctx, tel, agora), pix: config?.pix ?? null, contato: { nome: config?.contatoNome ?? null, whatsapp: config?.contatoWhatsapp ?? null } }
  },
})

/** A tela de pagamento pergunta a situação do telefone (relógio, valor, se a equipe já confirmou). */
export const minhaSituacao = query({
  args: { telefone: v.string() },
  handler: async (ctx, a) => {
    const tel = telefoneBR(a.telefone)
    if (!telefoneValido(tel)) return null
    return situacaoDo(ctx, tel, Date.now())
  },
})

// ======================= agendador =======================

export const expirar = internalMutation({ args: {}, handler: (ctx) => expirarVencidas(ctx, Date.now()) })

// ======================= ADM =======================

export const listar = query({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    const agora = Date.now()
    const ativas = [
      ...(await ctx.db.query('rifinhaReservas').withIndex('por_status', (q) => q.eq('status', 'aguardando')).collect()).filter((r) => r.expiraEm > agora),
      ...(await ctx.db.query('rifinhaReservas').withIndex('por_status', (q) => q.eq('status', 'paga')).collect()),
    ]
    const expiradas = (await ctx.db.query('rifinhaReservas').withIndex('por_status', (q) => q.eq('status', 'expirada')).collect())
      .filter((r) => (r.expiradaEm ?? 0) > agora - 24 * 3600_000)
    return { config: await lerConfig(ctx), ativas, expiradas }
  },
})

export const marcarPaga = mutation({
  args: { reservaId: v.id('rifinhaReservas'), paga: v.boolean() },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const r = await ctx.db.get(a.reservaId)
    if (!r || (r.status !== 'aguardando' && r.status !== 'paga')) return { ok: false as const, erro: 'nao_encontrada' as const }
    if (a.paga) await ctx.db.patch(r._id, { status: 'paga', pagaEm: Date.now(), pagaPor: adm._id })
    else {
      const c = await lerConfig(ctx)
      await ctx.db.patch(r._id, { status: 'aguardando', pagaEm: undefined, pagaPor: undefined, expiraEm: Date.now() + c.prazoMin * 60_000 })
    }
    return { ok: true as const }
  },
})

/** Tira UM número de uma reserva (ex.: a pessoa desistiu dele). O valor da reserva acompanha. */
export const liberarNumero = mutation({
  args: { numero: v.number() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const linha = await ctx.db.query('rifinhaNumeros').withIndex('por_numero', (q) => q.eq('numero', a.numero)).first()
    if (!linha) return { ok: false as const, erro: 'livre' as const }
    const r = (await ctx.db.get(linha.reservaId))!
    await ctx.db.delete(linha._id)
    const resto = r.numeros.filter((n) => n !== a.numero)
    const c = await lerConfig(ctx)
    await ctx.db.patch(r._id, resto.length ? { numeros: resto, valor: reais(resto.length * (r.valor / r.numeros.length || c.preco)) } : { numeros: resto, valor: 0, status: 'cancelada' })
    return { ok: true as const }
  },
})

/** Reativa uma reserva expirada (ex.: pagou em cima da hora). Só se todos os números ainda estiverem livres. */
export const reativar = mutation({
  args: { reservaId: v.id('rifinhaReservas'), paga: v.boolean() },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const agora = Date.now()
    await expirarVencidas(ctx, agora)
    const r = await ctx.db.get(a.reservaId)
    if (!r || r.status !== 'expirada') return { ok: false as const, erro: 'nao_encontrada' as const }
    const ocupados: number[] = []
    for (const n of r.numeros) if (await ctx.db.query('rifinhaNumeros').withIndex('por_numero', (q) => q.eq('numero', n)).first()) ocupados.push(n)
    if (ocupados.length) return { ok: false as const, erro: 'numero_ocupado' as const, ocupados }
    const c = await lerConfig(ctx)
    for (const n of r.numeros) await ctx.db.insert('rifinhaNumeros', { numero: n, reservaId: r._id })
    await ctx.db.patch(r._id, a.paga
      ? { status: 'paga', pagaEm: agora, pagaPor: adm._id, expiradaEm: undefined }
      : { status: 'aguardando', expiraEm: agora + c.prazoMin * 60_000, expiradaEm: undefined })
    return { ok: true as const }
  },
})

/** Zera a rifa (nova rodada). */
export const limpar = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    let n = 0
    for (const l of await ctx.db.query('rifinhaNumeros').collect()) { await ctx.db.delete(l._id); n++ }
    for (const r of await ctx.db.query('rifinhaReservas').collect()) await ctx.db.delete(r._id)
    return n
  },
})

async function salvarConfig(ctx: MutationCtx, campos: Partial<Doc<'rifinhaConfig'>>) {
  const atual = await ctx.db.query('rifinhaConfig').first()
  if (atual) await ctx.db.patch(atual._id, campos)
  else await ctx.db.insert('rifinhaConfig', { ...PADRAO, ...campos })
}

export const salvarTotal = mutation({
  args: { total: v.number() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    if (!Number.isInteger(a.total) || a.total < TOTAL_MIN || a.total > TOTAL_MAX) return { ok: false as const, erro: 'fora_do_limite' as const }
    await expirarVencidas(ctx, Date.now())
    const maior = Math.max(0, ...(await ctx.db.query('rifinhaNumeros').collect()).map((l) => l.numero))
    if (a.total < maior) return { ok: false as const, erro: 'abaixo_do_reservado' as const, maior }
    await salvarConfig(ctx, { total: a.total })
    return { ok: true as const, total: a.total }
  },
})

export const salvarPremios = mutation({
  args: { premios: v.array(v.string()) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const premios = a.premios.map((p) => p.trim()).filter(Boolean).slice(0, 5)
    if (!premios.length) return { ok: false as const, erro: 'vazio' as const }
    await salvarConfig(ctx, { premios })
    return { ok: true as const }
  },
})

export const salvarPix = mutation({
  args: {
    pix: v.object({ tipo: v.string(), chave: v.string(), recebedor: v.string(), cidade: v.string(), banco: v.optional(v.string()) }),
    contatoNome: v.optional(v.string()), contatoWhatsapp: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    await salvarConfig(ctx, { pix: a.pix, contatoNome: a.contatoNome?.trim() || undefined, contatoWhatsapp: a.contatoWhatsapp ? telefoneBR(a.contatoWhatsapp) : undefined })
    return { ok: true as const }
  },
})

export type ReservaId = Id<'rifinhaReservas'>
