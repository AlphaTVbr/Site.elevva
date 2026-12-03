import { getAuthUserId } from '@convex-dev/auth/server'
import type { MutationCtx, QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { ConvexError } from 'convex/values'

type Ctx = QueryCtx | MutationCtx

/** Perfil da equipe logado e ativo, ou null (visitante, sessão vencida, conta desativada/removida). */
export async function perfilLogado(ctx: Ctx): Promise<Doc<'profiles'> | null> {
  // sessão vencida ou inválida (ex.: token antigo mandado numa rota HTTP do site) = visitante, nunca erro
  let userId: Id<'users'> | null = null
  try { userId = await getAuthUserId(ctx) } catch { return null }
  if (!userId) return null
  const p = await ctx.db.query('profiles').withIndex('por_user', (q) => q.eq('user_id', userId)).unique()
  return p && perfilAtivo(p) ? p : null
}
export async function exigirEquipe(ctx: Ctx): Promise<Doc<'profiles'>> {
  const p = await perfilLogado(ctx)
  if (!p) throw new ConvexError('Sem permissão para esta ação')
  return p
}
export async function exigirAdmin(ctx: Ctx): Promise<Doc<'profiles'>> {
  const p = await exigirEquipe(ctx)
  if (p.role !== 'admin') throw new ConvexError('Sem permissão para esta ação')
  return p
}
export const ehAdmin = (p: Doc<'profiles'> | null) => p?.role === 'admin'

/** Registro de auditoria (Histórico do painel). */
export async function registrar(
  ctx: MutationCtx, ator: Doc<'profiles'> | null, acao: string, entidade: string,
  entidadeId: string | null, antes?: unknown, depois?: unknown,
) {
  await ctx.db.insert('audit_log', {
    ator_id: ator?._id ?? null, ator_nome: ator?.nome ?? null, acao, entidade, entidade_id: entidadeId,
    antes: antes ?? null, depois: depois ?? null, created_at: agora(),
  })
}

/** Conta que pode entrar e receber pedidos e avisos (desativada ou removida não). */
export const perfilAtivo = (p: { ativo: boolean; removido_em?: string | null }) => p.ativo && !p.removido_em

export const agora = () => new Date().toISOString()
