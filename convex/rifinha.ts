/**
 * Rifinha (traduzida das funções rifinha_* da v1).
 * Anti duplicidade: cada número tem no máximo um dono. As mutações do Convex são transacionais e serializáveis,
 * então "conferir se está livre e gravar" acontece de forma atômica (dois clientes não pegam o mesmo número).
 * Reserva não paga vence em 5 minutos e vai para "expiradas" (o ADM pode reativar em até 24 h).
 */
import { ConvexError, v } from 'convex/values'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import type { Doc } from './_generated/dataModel'
import { agora, exigirAdmin, perfilLogado } from './lib/acesso'
import { dentroDoLimite } from './lib/base'
import { brPhone } from './lib/regras'
import { momento, vAgora } from './loja'

const PRAZO_MS = 5 * 60_000
const MAX_POR_TELEFONE = 10
const TOTAL_PADRAO = 40
/** Preço por número quando o ADM ainda não salvou um. */
export const PRECO_PADRAO = 20

async function cfg(ctx: QueryCtx | MutationCtx): Promise<Doc<'rifinha_config'> | null> {
  return await ctx.db.query('rifinha_config').first()
}
async function totalAtual(ctx: QueryCtx | MutationCtx) {
  return (await cfg(ctx))?.total ?? TOTAL_PADRAO
}
export async function precoAtual(ctx: QueryCtx | MutationCtx): Promise<number> {
  return (await cfg(ctx))?.preco ?? PRECO_PADRAO
}
async function salvarCfg(ctx: MutationCtx, campos: Partial<Doc<'rifinha_config'>>) {
  const c = await cfg(ctx)
  if (c) await ctx.db.patch(c._id, { ...campos, updated_at: agora() })
  else await ctx.db.insert('rifinha_config', { total: TOTAL_PADRAO, premios: null, ...campos, updated_at: agora() })
}
const pixDe = (c: Doc<'rifinha_config'> | null) => (c?.pix_chave ? {
  tipo: c.pix_tipo ?? '', chave: c.pix_chave, recebedor: c.pix_recebedor ?? '', cidade: c.pix_cidade ?? '', banco: c.pix_banco ?? null,
  contato_nome: c.contato_nome ?? null, contato_whatsapp: c.contato_whatsapp ?? null,
} : null)
const vivo = (r: Doc<'rifinha_numeros'>, ms: number) => r.pago || !r.expira_em || Date.parse(r.expira_em) > ms

/** Move as reservas vencidas para "expiradas" e apaga expiradas com mais de 3 dias. */
async function expirarVencidas(ctx: MutationCtx) {
  const ms = Date.now(), iso = new Date(ms).toISOString()
  const vencidas = await ctx.db.query('rifinha_numeros').withIndex('por_expira', (q) => q.eq('pago', false).lte('expira_em', iso)).collect()
  let n = 0
  for (const r of vencidas) {
    if (!r.expira_em) continue
    await ctx.db.delete(r._id)
    await ctx.db.insert('rifinha_expiradas', { numero: r.numero, nome: r.nome, telefone: r.telefone, reservado_em: r.created_at, expirou_em: iso })
    n++
  }
  const velhas = await ctx.db.query('rifinha_expiradas').withIndex('por_expirou', (q) => q.lt('expirou_em', new Date(ms - 3 * 86400_000).toISOString())).collect()
  for (const e of velhas) await ctx.db.delete(e._id)
  return n
}

export const expirar = internalMutation({ args: {}, handler: (ctx) => expirarVencidas(ctx) })

// ───────────── público ─────────────

export const total = query({ args: {}, handler: (ctx) => totalAtual(ctx) })

export const ocupados = query({
  args: { agora: vAgora },
  handler: async (ctx, a) => {
    const ms = momento(a.agora)
    return (await ctx.db.query('rifinha_numeros').collect()).filter((r) => vivo(r, ms)).map((r) => r.numero).sort((a, b) => a - b)
  },
})

export const premios = query({
  args: {},
  handler: async (ctx) => {
    const p = (await cfg(ctx))?.premios
    return p?.length ? p : null
  },
})

/** Reserva vários números de uma vez (tudo ou nada). Reservar de novo os próprios números vale como sucesso. */
export const reservar = internalMutation({   // interna: o site chama por POST /rifinha/reservar (que conhece o IP)
  args: { numeros: v.array(v.number()), nome: v.string(), telefone: v.string(), ip: v.string() },
  handler: async (ctx, a) => {
    // anti-abuso: 15 tentativas a cada 10 min por IP (a equipe logada não tem limite)
    if (!(await perfilLogado(ctx)) && !(await dentroDoLimite(ctx, 'rifinha:' + a.ip, 15, 600))) {
      throw new ConvexError('Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.')
    }
    const nome = a.nome.trim()
    const tel = brPhone(a.telefone)
    if (nome.length < 2 || nome.length > 100) return { ok: false as const, erro: 'nome_invalido' }
    if (tel.length < 10 || tel.length > 11) return { ok: false as const, erro: 'telefone_invalido' }
    const total = await totalAtual(ctx)
    const nums = [...new Set(a.numeros.filter((n) => n != null))].sort((x, y) => x - y)
    if (!nums.length || nums.length > MAX_POR_TELEFONE || nums.some((n) => !Number.isInteger(n)) || nums[0] < 1 || nums[nums.length - 1] > total) {
      return { ok: false as const, erro: 'numero_invalido' }
    }
    await expirarVencidas(ctx)

    const doTelefone = await ctx.db.query('rifinha_numeros').withIndex('por_telefone', (q) => q.eq('telefone', tel)).collect()
    const proprios = new Set(doTelefone.map((r) => r.numero))
    const novos = nums.filter((n) => !proprios.has(n))
    if (doTelefone.length + novos.length > MAX_POR_TELEFONE) {
      return { ok: false as const, erro: 'limite_por_telefone', restantes: Math.max(MAX_POR_TELEFONE - doTelefone.length, 0) }
    }
    const ocup: number[] = []
    for (const n of novos) if (await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', n)).first()) ocup.push(n)
    if (ocup.length) return { ok: false as const, erro: 'numero_ocupado', ocupados: ocup }

    const ms = Date.now()
    for (const n of novos) {
      await ctx.db.insert('rifinha_numeros', { numero: n, nome, telefone: tel, pago: false, created_at: new Date(ms).toISOString(),
        expira_em: new Date(ms + PRAZO_MS).toISOString() })
    }
    const meus = (await ctx.db.query('rifinha_numeros').withIndex('por_telefone', (q) => q.eq('telefone', tel)).collect())
      .filter((r) => nums.includes(r.numero) && !r.pago && r.expira_em)
    const fim = meus.length ? Math.min(...meus.map((r) => Date.parse(r.expira_em!))) : null
    return { ok: true as const, numeros: nums, pix: pixDe(await cfg(ctx)), segundos: fim ? Math.ceil((fim - Date.now()) / 1000) : null }
  },
})

/** Situação dos PRÓPRIOS números (pelo telefone): nunca mostra dados de outra pessoa. */
export const status = query({
  args: { telefone: v.string(), numeros: v.array(v.number()), agora: vAgora },
  handler: async (ctx, a) => {
    const tel = brPhone(a.telefone), ms = momento(a.agora), total = await totalAtual(ctx)
    const nums = [...new Set(a.numeros)].filter((n) => n >= 1 && n <= total).sort((x, y) => x - y).slice(0, MAX_POR_TELEFONE)
    const out = []
    for (const numero of nums) {
      const r = await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', numero)).first()
      let estado: string, segundos: number | null = null
      if (!r) estado = 'livre'
      else if (r.pago) estado = r.telefone === tel ? 'pago' : 'outro'
      else if (r.expira_em && Date.parse(r.expira_em) <= ms) estado = r.telefone === tel ? 'expirado' : 'livre'
      else if (r.telefone === tel) { estado = 'reservado'; segundos = r.expira_em ? Math.ceil((Date.parse(r.expira_em) - ms) / 1000) : null }
      else estado = 'outro'
      out.push({ numero, estado, segundos })
    }
    return out
  },
})

// ───────────── ADM ─────────────

export const listar = mutation({   // mutation: expira as vencidas antes de listar (como na v1)
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    await expirarVencidas(ctx)
    return (await ctx.db.query('rifinha_numeros').withIndex('por_numero').collect())
      .map((r) => ({ numero: r.numero, nome: r.nome, telefone: r.telefone, pago: r.pago, created_at: r.created_at, expira_em: r.expira_em ?? null }))
  },
})

export const expiradas = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    await expirarVencidas(ctx)
    const desde = new Date(Date.now() - 86400_000).toISOString()
    return (await ctx.db.query('rifinha_expiradas').withIndex('por_expirou', (q) => q.gt('expirou_em', desde)).order('desc').collect())
      .map((e) => ({ id: e._id as string, numero: e.numero, nome: e.nome, telefone: e.telefone, reservado_em: e.reservado_em, expirou_em: e.expirou_em }))
  },
})

export const reativar = mutation({
  args: { id: v.string(), pago: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    await expirarVencidas(ctx)
    const eid = ctx.db.normalizeId('rifinha_expiradas', a.id)
    const e = eid && (await ctx.db.get(eid))
    if (!e) return { ok: false, erro: 'nao_encontrada' }
    if (await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', e.numero)).first()) return { ok: false, erro: 'numero_ocupado' }
    const pago = a.pago ?? true
    const pagoEm = pago ? agora() : null
    await ctx.db.insert('rifinha_numeros', { numero: e.numero, nome: e.nome, telefone: e.telefone, pago, created_at: e.reservado_em,
      expira_em: pago ? null : new Date(Date.now() + PRAZO_MS).toISOString(),
      pago_em: pagoEm, pago_valor: pago ? await precoAtual(ctx) : null, pago_por: pago ? eu._id : null })
    await ctx.db.delete(e._id)
    return { ok: true, numero: e.numero }
  },
})

export const marcarPago = mutation({
  args: { numero: v.number(), pago: v.boolean() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const r = await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', a.numero)).first()
    // desmarcar o pagamento devolve a reserva ao prazo normal (senão o número ficaria preso para sempre: o cron só expira quem tem prazo)
    // ao marcar como pago, guarda a data, o valor do momento e quem confirmou (o caixa lê isso)
    if (r) await ctx.db.patch(r._id, {
      pago: a.pago, expira_em: a.pago ? null : new Date(Date.now() + PRAZO_MS).toISOString(),
      pago_em: a.pago ? agora() : null, pago_valor: a.pago ? await precoAtual(ctx) : null, pago_por: a.pago ? eu._id : null,
    })
    return !!r
  },
})

export const liberar = mutation({
  args: { numero: v.number() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const r = await ctx.db.query('rifinha_numeros').withIndex('por_numero', (q) => q.eq('numero', a.numero)).first()
    if (r) await ctx.db.delete(r._id)
    return !!r
  },
})

export const limpar = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    const todos = await ctx.db.query('rifinha_numeros').collect()
    for (const r of todos) await ctx.db.delete(r._id)
    for (const e of await ctx.db.query('rifinha_expiradas').collect()) await ctx.db.delete(e._id)
    return todos.length
  },
})

export const preco = query({ args: {}, handler: (ctx) => precoAtual(ctx) })

export const precoSalvar = mutation({
  args: { preco: v.number() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    // reais com centavos: de R$ 1 a R$ 1.000, até 2 casas (o valor dos números já pagos não muda)
    const p = Math.round(a.preco * 100) / 100
    if (!(p >= 1 && p <= 1000)) return { ok: false, erro: 'fora_do_limite' }
    await salvarCfg(ctx, { preco: p })
    return { ok: true, preco: p }
  },
})

export const totalSalvar = mutation({
  args: { total: v.number() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    if (!Number.isInteger(a.total) || a.total < 5 || a.total > 200) return { ok: false, erro: 'fora_do_limite' }
    const maior = (await ctx.db.query('rifinha_numeros').withIndex('por_numero').order('desc').first())?.numero ?? 0
    if (a.total < maior) return { ok: false, erro: 'abaixo_do_reservado', maior }
    await salvarCfg(ctx, { total: a.total })
    return { ok: true, total: a.total }
  },
})

export const configObter = query({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    const c = await cfg(ctx)
    if (!c || (!c.pix_chave && !c.contato_nome && !c.contato_whatsapp)) return null
    return { tipo: c.pix_tipo ?? '', chave: c.pix_chave ?? '', recebedor: c.pix_recebedor ?? '', cidade: c.pix_cidade ?? '', banco: c.pix_banco ?? null,
      contato_nome: c.contato_nome ?? null, contato_whatsapp: c.contato_whatsapp ?? null }
  },
})

/** Contato (nome/WhatsApp) `undefined` = mantém o atual; texto vazio = apaga. WhatsApp guardado com 55. */
export const configSalvar = mutation({
  args: { tipo: v.string(), chave: v.string(), recebedor: v.string(), cidade: v.string(), banco: v.optional(v.union(v.string(), v.null())),
    contato_nome: v.optional(v.union(v.string(), v.null())), contato_whatsapp: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const campos: Partial<Doc<'rifinha_config'>> = { pix_tipo: a.tipo, pix_chave: a.chave.trim(), pix_recebedor: a.recebedor.trim(),
      pix_cidade: a.cidade.trim(), pix_banco: (a.banco ?? '').trim() || null }
    if (a.contato_nome != null) campos.contato_nome = a.contato_nome.trim() || null
    if (a.contato_whatsapp != null) {
      const d = a.contato_whatsapp.replace(/\D/g, '')
      campos.contato_whatsapp = d ? '55' + brPhone(a.contato_whatsapp) : null
    }
    await salvarCfg(ctx, campos)
  },
})

export const premiosSalvar = mutation({
  args: { premios: v.array(v.string()) },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const limpos = a.premios.map((p) => p.trim())
    if (limpos.length < 1 || limpos.length > 5 || limpos.some((p) => p.length < 2 || p.length > 120)) {
      throw new ConvexError('Prêmios inválidos: use de 1 a 5 prêmios, cada um com 2 a 120 caracteres.')
    }
    await salvarCfg(ctx, { premios: limpos })
  },
})
