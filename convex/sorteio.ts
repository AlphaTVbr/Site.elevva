/** Lista misteriosa: inscrição pública (um cadastro por telefone) e lista/limpeza só para o ADM. */
import { ConvexError, v } from 'convex/values'
import { internalMutation, mutation, query } from './_generated/server'
import { agora, exigirAdmin, perfilLogado } from './lib/acesso'
import { dentroDoLimite } from './lib/base'
import { brPhone } from './lib/regras'

export const inscrever = internalMutation({   // interna: o site chama por POST /sorteio/inscrever (que conhece o IP)
  args: { nome: v.string(), telefone: v.string(), ip: v.string() },
  handler: async (ctx, a) => {
    // anti-abuso: 10 inscrições por hora por IP (a equipe logada não tem limite)
    if (!(await perfilLogado(ctx)) && !(await dentroDoLimite(ctx, 'sorteio:' + a.ip, 10, 3600))) {
      throw new ConvexError('Muitas inscrições em pouco tempo. Tente de novo mais tarde.')
    }
    const nome = a.nome.trim()
    const tel = brPhone(a.telefone)
    if (nome.length < 2 || nome.length > 100) return { ok: false, erro: 'nome_invalido' }
    if (tel.length < 10 || tel.length > 11) return { ok: false, erro: 'telefone_invalido' }
    if (await ctx.db.query('sorteio_participantes').withIndex('por_telefone', (q) => q.eq('telefone', tel)).first()) {
      return { ok: false, erro: 'ja_cadastrado' }
    }
    await ctx.db.insert('sorteio_participantes', { nome, telefone: tel, created_at: agora() })
    return { ok: true }
  },
})

export const listar = query({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    return (await ctx.db.query('sorteio_participantes').withIndex('por_criacao').collect())
      .map((p) => ({ id: p._id as string, nome: p.nome, telefone: p.telefone, created_at: p.created_at }))
  },
})

export const limpar = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirAdmin(ctx)
    const todos = await ctx.db.query('sorteio_participantes').collect()
    for (const p of todos) await ctx.db.delete(p._id)
    return todos.length
  },
})
