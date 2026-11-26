/**
 * Equipe: perfil logado, lista, vendedores públicos, criar/editar/desativar/remover contas, senha, ausência, foto.
 * Regras herdadas da v1 (Edge Function admin-users + set_absent/set_vende/set_avatar/public_sellers).
 */
import { ConvexError, v } from 'convex/values'
import { internalMutation, mutation, query, type MutationCtx } from './_generated/server'
import { components } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { agora, exigirAdmin, exigirEquipe, perfilLogado, registrar } from './lib/acesso'
import { saida } from './lib/doc'
import { exigirImagem } from './lib/imagens'
import { vRole } from './schema'

const MIN_SENHA = 10   // vale para senhas NOVAS (criar membro, redefinir); quem já tem senha de 8 ou 9 continua entrando
const LIMITE_VENDEDORES = 4

const perfilSaida = (p: Doc<'profiles'>) => {
  const { user_id, avatar_storage, ...resto } = saida(p)
  void user_id; void avatar_storage
  return resto
}

/** Perfil de quem está logado (null = visitante ou conta desativada). */
export const atual = query({
  args: {},
  handler: async (ctx) => {
    const p = await perfilLogado(ctx)
    return p ? perfilSaida(p) : null
  },
})

export const listar = query({
  args: {},
  handler: async (ctx) => {
    const eu = await exigirEquipe(ctx)
    // como na v1: a ADM vê a equipe toda; a vendedora vê só o próprio perfil
    if (eu.role !== 'admin') return [perfilSaida(eu)]
    const todos = await ctx.db.query('profiles').collect()
    return todos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map(perfilSaida)
  },
})

/** Público: quem vende (para o cliente escolher no checkout). */
export const vendedoresPublicos = query({
  args: {},
  handler: async (ctx) => {
    const todos = await ctx.db.query('profiles').collect()
    return todos.filter((p) => p.vende && p.ativo && !p.removido_em)
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((p) => ({ id: p._id as string, nome: p.nome, whatsapp: p.whatsapp ?? null }))
  },
})

// ───────────── contas (só ADM) ─────────────

function erroSenha(e: { error: string; minimumLength?: number }) {
  switch (e.error) {
    case 'PASSWORD_TOO_SHORT': return `A senha precisa ter pelo menos ${e.minimumLength} caracteres`
    case 'PASSWORD_TOO_LONG': return 'Senha muito longa'
    case 'PASSWORD_HAS_SURROUNDING_WHITESPACE': return 'A senha não pode começar nem terminar com espaço'
    case 'PASSWORD_TOO_COMMON': return 'Senha muito fraca. Use letras, números e símbolos'
    default: return 'Senha inválida'
  }
}

async function definirSenha(ctx: MutationCtx, userId: Id<'users'>, senha: string) {
  if (!senha || senha.length < MIN_SENHA) throw new ConvexError(`A senha precisa ter pelo menos ${MIN_SENHA} caracteres`)
  const r = await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, {
    userId, password: senha, minimumLength: MIN_SENHA,
  })
  if ('userError' in r) throw new ConvexError(erroSenha(r.userError))
}

/** Encerra todas as sessões abertas da pessoa (desativar/remover/trocar senha). */
async function derrubarSessoes(ctx: MutationCtx, userId: Id<'users'> | undefined) {
  if (!userId) return
  const sessoes = await ctx.runQuery(components.auth.public.listSessions, { userId })
  if (sessoes.length) await ctx.runMutation(components.auth.public.revokeSessions, { sessionIds: sessoes.map((s) => s.sessionId) })
}

/** Cria a conta de login + o perfil. Usada pelo ADM e pela cópia dos dados da v1. */
export async function criarConta(
  ctx: MutationCtx, d: { email: string; senha: string; nome: string; whatsapp: string | null; role: 'admin' | 'vendedor'; legado_id?: string },
) {
  const email = d.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ConvexError('E-mail inválido')
  const existe = await ctx.db.query('profiles').withIndex('por_email', (q) => q.eq('email', email)).first()
  if (existe) throw new ConvexError('Este e-mail já está cadastrado')

  const userId = await ctx.db.insert('users', { criado_em: agora() })
  await ctx.runMutation(components.auth.public.markUserIdCreated, { userId })
  const u = await ctx.runMutation(components.authUsername.public.setUsername, { userId, username: email })
  if (!u.success) throw new ConvexError(u.userError.error === 'USERNAME_TAKEN' ? 'Este e-mail já está cadastrado' : 'E-mail inválido')
  await definirSenha(ctx, userId, d.senha)

  return await ctx.db.insert('profiles', {
    user_id: userId, nome: d.nome.trim() || email.split('@')[0], email, role: d.role, whatsapp: d.whatsapp || null,
    ativo: true, removido_em: null, vende: d.role === 'vendedor', ausente: false, ausente_desde: null,
    avatar_url: null, created_at: agora(), legado_id: d.legado_id,
  })
}

/** Só pelo terminal (`npx convex run equipe:criarPrimeiroAdm '{...}'`): recusa se já existir algum ADM. */
export const criarPrimeiroAdm = internalMutation({
  args: { email: v.string(), senha: v.string(), nome: v.string() },
  handler: async (ctx, a) => {
    const adms = (await ctx.db.query('profiles').collect()).filter((p) => p.role === 'admin' && !p.removido_em)
    if (adms.length) throw new ConvexError('Já existe ADM. Crie as próximas contas pelo painel.')
    return await criarConta(ctx, { email: a.email, senha: a.senha, nome: a.nome, whatsapp: null, role: 'admin' })
  },
})

export const criar = mutation({
  args: { email: v.string(), password: v.string(), nome: v.string(), whatsapp: v.string(), role: v.optional(vRole) },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const role = a.role ?? 'vendedor'
    if (role === 'vendedor') {
      const vendedores = (await ctx.db.query('profiles').collect()).filter((p) => p.role === 'vendedor' && !p.removido_em)
      if (vendedores.length >= LIMITE_VENDEDORES) throw new ConvexError(`Limite de ${LIMITE_VENDEDORES} vendedores atingido`)
    }
    const id = await criarConta(ctx, { email: a.email, senha: a.password, nome: a.nome, whatsapp: a.whatsapp, role })
    await registrar(ctx, adm, 'adicionar_vendedor', 'vendedor', id, null, { nome: a.nome, email: a.email, role })
    return id
  },
})

async function alvo(ctx: MutationCtx, id: string) {
  const pid = ctx.db.normalizeId('profiles', id)
  const p = pid && (await ctx.db.get(pid))
  if (!p) throw new ConvexError('Usuário não encontrado')
  return p
}

export const atualizar = mutation({
  args: { id: v.string(), nome: v.string(), whatsapp: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const p = await alvo(ctx, a.id)
    await ctx.db.patch(p._id, { nome: a.nome.trim() || p.nome, whatsapp: a.whatsapp || null })
  },
})

export const definirAtivo = mutation({
  args: { id: v.string(), ativo: v.boolean() },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const p = await alvo(ctx, a.id)
    if (p._id === adm._id && !a.ativo) throw new ConvexError('Você não pode desativar a si mesmo')
    await ctx.db.patch(p._id, { ativo: a.ativo })
    if (!a.ativo) await derrubarSessoes(ctx, p.user_id)
    await registrar(ctx, adm, a.ativo ? 'reativar_vendedor' : 'desativar_vendedor', 'vendedor', p._id, null, { ativo: a.ativo })
  },
})

const SUFIXO_REMOVIDO = '@removido.invalid'

/** Libera o e-mail de quem foi removido: o login e o cadastro passam a usar um marcador, e o nome fica no histórico. */
async function liberarEmail(ctx: MutationCtx, p: Doc<'profiles'>) {
  if ((p.email ?? '').endsWith(SUFIXO_REMOVIDO)) return false
  const marca = `removido-${p._id}${SUFIXO_REMOVIDO}`
  if (p.user_id) {
    const r = await ctx.runMutation(components.authUsername.public.setUsername, { userId: p.user_id, username: marca })
    if (!r.success) throw new ConvexError('Não foi possível liberar o e-mail do login antigo')
  }
  await ctx.db.patch(p._id, { email: marca })
  return true
}

/** Uma vez só: libera os e-mails de todas as contas já removidas (rodar com `npx convex run --prod equipe:liberarRemovidos`). */
export const liberarRemovidos = internalMutation({
  args: {},
  handler: async (ctx) => {
    const liberados: string[] = []
    for (const p of await ctx.db.query('profiles').collect()) {
      if (p.removido_em && await liberarEmail(ctx, p)) liberados.push(p.nome)
    }
    return liberados
  },
})

/** Remove preservando o histórico de vendas: bloqueia o login, libera o e-mail e marca como removido. */
export const remover = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const p = await alvo(ctx, a.id)
    if (p._id === adm._id) throw new ConvexError('Você não pode remover a si mesmo')
    await ctx.db.patch(p._id, { ativo: false, removido_em: agora() })
    await derrubarSessoes(ctx, p.user_id)
    for (const s of await ctx.db.query('push_subscriptions').withIndex('por_usuario', (q) => q.eq('user_id', p._id)).collect()) {
      await ctx.db.delete(s._id)
    }
    await registrar(ctx, adm, 'remover_vendedor', 'vendedor', p._id, { nome: p.nome, email: p.email }, { removido: true })
    await liberarEmail(ctx, p)   // depois do registro, para o histórico guardar o e-mail verdadeiro
  },
})

export const redefinirSenha = mutation({
  args: { id: v.string(), password: v.string() },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const p = await alvo(ctx, a.id)
    if (!p.user_id) throw new ConvexError('Esta pessoa não tem login')
    await definirSenha(ctx, p.user_id, a.password)
    if (p._id !== adm._id) await derrubarSessoes(ctx, p.user_id)
    await registrar(ctx, adm, 'redefinir_senha', 'vendedor', p._id, null, null)
  },
})

/** ADM que também vende (aparece no ranking, metas e links). */
export const definirVende = mutation({
  args: { id: v.string(), vende: v.boolean() },
  handler: async (ctx, a) => {
    const adm = await exigirAdmin(ctx)
    const p = await alvo(ctx, a.id)
    await ctx.db.patch(p._id, { vende: a.vende })
    await registrar(ctx, adm, 'alterar_papel', 'usuario', p.nome, { vende: p.vende }, { vende: a.vende })
  },
})

/** Ausência: o ADM marca qualquer pessoa; cada um pode marcar a si mesmo. */
export const definirAusente = mutation({
  args: { id: v.string(), ausente: v.boolean() },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const p = await alvo(ctx, a.id)
    if (eu.role !== 'admin' && p._id !== eu._id) throw new ConvexError('Sem permissão para esta ação')
    await ctx.db.patch(p._id, { ausente: a.ausente, ausente_desde: a.ausente ? agora() : null })
    await registrar(ctx, eu, a.ausente ? 'marcar_ausencia' : 'desmarcar_ausencia', 'usuario', p.nome, { ausente: p.ausente }, { ausente: a.ausente })
  },
})

// ───────────── foto de perfil ─────────────

export const urlEnvioFoto = mutation({
  args: {},
  handler: async (ctx) => {
    await exigirEquipe(ctx)
    return await ctx.storage.generateUploadUrl()
  },
})

/** O arquivo já é usado em outro lugar (foto de produto, folha de ação, foto de outra pessoa, imagem do site)? */
async function arquivoEmUso(ctx: MutationCtx, id: Id<'_storage'>, exceto: Id<'profiles'>) {
  const url = await ctx.storage.getUrl(id)
  if ((await ctx.db.query('product_images').collect()).some((f) => f.storage_id === id)) return true
  if ((await ctx.db.query('arremate_folhas').collect()).some((f) => f.foto_storage === id)) return true
  if ((await ctx.db.query('profiles').collect()).some((p) => p._id !== exceto && p.avatar_storage === id)) return true
  const s = await ctx.db.query('settings').first()
  return !!(url && s && JSON.stringify(s.conteudo ?? {}).includes(url))
}

/**
 * Grava (ou remove, com null) a foto de perfil já enviada pela URL de envio. Apaga a anterior.
 * Segurança: só aceita um arquivo enviado há pouco e que não seja usado em nenhum outro lugar — senão alguém poderia
 * "adotar" a foto de um produto (o id aparece na URL pública) e depois apagá-la ao trocar a própria foto.
 */
export const definirFoto = mutation({
  args: { storageId: v.union(v.id('_storage'), v.null()) },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    let url: string | null = null
    if (a.storageId) {
      const arq = await ctx.db.system.get(a.storageId)
      if (!arq || Date.now() - arq._creationTime > 15 * 60_000) throw new ConvexError('Foto inválida. Envie a foto de novo.')
      if (await arquivoEmUso(ctx, a.storageId, eu._id)) throw new ConvexError('Foto inválida. Envie a foto de novo.')
      await exigirImagem(ctx, a.storageId)
      url = await ctx.storage.getUrl(a.storageId)
      if (!url) throw new ConvexError('Foto inválida')
    }
    if (eu.avatar_storage && eu.avatar_storage !== a.storageId && !(await arquivoEmUso(ctx, eu.avatar_storage, eu._id))) {
      await ctx.storage.delete(eu.avatar_storage)
    }
    await ctx.db.patch(eu._id, { avatar_url: url, avatar_storage: a.storageId ?? undefined })
    return url
  },
})
