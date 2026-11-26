/**
 * Login da equipe (Convex Auth 2, método usuário + senha; o usuário é o e-mail).
 *
 * NÃO existe cadastro público: `signUpWithUsernamePassword` não é exportado. Contas são criadas só pelo ADM
 * (convex/equipe.ts → criarConta), que grava o usuário, o e-mail e a senha direto nos componentes.
 */
import { setupConvexAuth } from '@convex-dev/auth/server'
import { setupUsernamePassword } from '@convex-dev/auth/methods/username-password/server'
import { components, internal } from './_generated/api'
import { internalMutation } from './_generated/server'
import { ConvexError, v } from 'convex/values'

const auth = setupConvexAuth({
  component: components.auth,
  accessTokenTtlSeconds: 5 * 60,
  sessionMaxLifetimeSeconds: 60 * 24 * 3600,          // 60 dias: o celular da equipe fica logado
  refreshInactivityTimeoutSeconds: 30 * 24 * 3600,
})
export const { signOut, refreshSession, isAuthenticated } = auth

const metodo = setupUsernamePassword(auth, {
  component: components.authPassword,
  usernameComponent: components.authUsername,
}).attachUserCallbacks({ createUser: internal.auth.recusarCadastro })

export const { signInWithUsernamePassword, changePassword } = metodo

/** Nunca é chamada (o cadastro público não é exportado); existe só porque o método exige. */
export const recusarCadastro = internalMutation({
  args: { method: v.object({ name: v.string(), profile: v.any() }) },
  returns: v.id('users'),
  handler: async () => {
    throw new ConvexError('Cadastro fechado. Só o ADM cria contas.')
  },
})
