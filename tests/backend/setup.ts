/**
 * Simula SÓ o `getAuthUserId` da biblioteca de login (@convex-dev/auth): ele valida a sessão num componente que exigiria um
 * login de verdade (chaves JWT, hash de senha). Aqui o `subject` da identidade de teste é "<userId>|<sessão>".
 * Tudo o que é NOSSO continua real: perfilLogado, exigirEquipe, exigirAdmin, papéis, conta desativada, etc.
 * (O login em si, a biblioteca de terceiros, não é coberto por estes testes.)
 */
import { vi } from 'vitest'

vi.mock('@convex-dev/auth/server', async (importOriginal) => {
  const original = await importOriginal<typeof import('@convex-dev/auth/server')>()
  return {
    ...original,
    getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) => {
      const identidade = await ctx.auth.getUserIdentity()
      return identidade ? identidade.subject.split('|')[0] : null
    },
  }
})
