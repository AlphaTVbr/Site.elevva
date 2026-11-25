import type { QueryCtx } from '../_generated/server'
import type { Doc } from '../_generated/dataModel'

/** Perfil da equipe logado (ou null). Com Convex Auth, o `subject` é "userId|sessão". */
export async function perfilLogado(ctx: QueryCtx): Promise<Doc<'perfis'> | null> {
  const id = await ctx.auth.getUserIdentity()
  if (!id) return null
  const userId = id.subject.split('|')[0]
  const p = await ctx.db.query('perfis').withIndex('por_user', (q) => q.eq('userId', userId)).unique()
  return p && p.ativo && !p.removidoEm ? p : null
}
export async function exigirEquipe(ctx: QueryCtx): Promise<Doc<'perfis'>> {
  const p = await perfilLogado(ctx)
  if (!p) throw new Error('acesso negado')
  return p
}
export async function exigirAdmin(ctx: QueryCtx): Promise<Doc<'perfis'>> {
  const p = await exigirEquipe(ctx)
  if (p.papel !== 'admin') throw new Error('acesso negado')
  return p
}
