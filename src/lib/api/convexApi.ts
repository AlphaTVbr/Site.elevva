/**
 * Implementação do contrato `Api` com o Convex (substitui a supabaseApi). As telas não mudam.
 *  • Consultas e ações da equipe: cliente Convex (WebSocket), com o token do login.
 *  • Pedido, cliente recorrente e cotação do site: rotas HTTP (convex/http.ts), que conhecem o IP (limite anti-abuso).
 *  • Login: Convex Auth 2 (usuário = e-mail). A sessão fica no navegador e é renovada sozinha.
 */
import { ConvexClient } from 'convex/browser'
import { AuthClient, defaultStorage } from '@convex-dev/auth/browser'
import { api as fn } from '../../../convex/_generated/api'
import type { Api } from './types'
import type { Category, Product, Profile, Settings } from '../types'
import { prepareImage } from '../image'

/** Traduz mensagens técnicas para português (mesmas regras da v1, adaptadas ao Convex). */
const PT: [RegExp, string][] = [
  [/Failed to fetch|NetworkError|Load failed|WebSocket/i, 'Sem conexão com o servidor. Verifique a internet'],
  [/payload too large|exceeded the maximum allowed size|too large/i, 'Arquivo muito grande (máx. 5 MB)'],
]
export function friendly(msg: string) {
  const limpo = String(msg ?? '')
    .replace(/^\[CONVEX [^\]]*\]\s*/, '').replace(/\[Request ID: [^\]]*\]\s*/, '').replace(/^Server Error\s*/, '')
    .replace(/^(Uncaught )?Error:\s*/, '').split('\n')[0].replace(/\s+at .*$/, '').trim()
  for (const [re, pt] of PT) if (re.test(limpo)) return pt
  return limpo || 'Não foi possível concluir. Tente de novo.'
}
async function tenta<T>(p: Promise<T>): Promise<T> {
  try { return await p } catch (e) { throw new Error(friendly((e as Error)?.message ?? String(e))) }
}
const ERRO_LOGIN: Record<string, string> = {
  INVALID_CREDENTIALS: 'E-mail ou senha inválidos', USER_NOT_FOUND: 'E-mail ou senha inválidos',
  RATE_LIMITED: 'Muitas tentativas. Aguarde um minuto e tente de novo',
  PASSWORD_TOO_SHORT: 'E-mail ou senha inválidos', PASSWORD_HAS_SURROUNDING_WHITESPACE: 'A senha não pode começar nem terminar com espaço',
}

export function createConvexApi(url: string, siteUrl: string): Api {
  const cx = new ConvexClient(url)

  // ───── sessão (Convex Auth 2) ─────
  const auth = new AuthClient({
    mode: 'spa', storage: defaultStorage(), storageNamespace: url,
    authApi: {
      refreshSession: (refreshToken) => cx.mutation(fn.auth.refreshSession, { refreshToken }),
      signOut: async (refreshToken) => { await cx.mutation(fn.auth.signOut, { refreshToken }) },
    },
  })
  const pronto = auth.init()
  cx.setAuth(auth.fetchAccessToken)
  const ouvintes = new Set<() => void>()
  let logadoAntes: boolean | null = null
  auth.subscribe(() => {
    const s = auth.getSnapshot()
    if (s.isLoading || s.isAuthenticated === logadoAntes) return
    logadoAntes = s.isAuthenticated
    cx.setAuth(auth.fetchAccessToken)
    ouvintes.forEach((cb) => cb())
  })

  const q = async <T>(ref: any, args: any = {}): Promise<T> => { await pronto; return tenta(cx.query(ref, args)) as Promise<T> }
  const m = async <T>(ref: any, args: any = {}): Promise<T> => { await pronto; return tenta(cx.mutation(ref, args)) as Promise<T> }
  const a = async <T>(ref: any, args: any = {}): Promise<T> => { await pronto; return tenta(cx.action(ref, args)) as Promise<T> }

  /** Rota HTTP do site (manda o token se a pessoa da equipe estiver logada). */
  async function http<T>(path: string, body: unknown): Promise<{ status: number; data: T }> {
    await pronto
    const token = auth.getAccessToken()
    const r = await fetch(siteUrl.replace(/\/$/, '') + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
    return { status: r.status, data: (await r.json().catch(() => ({}))) as T }
  }

  /** Envia um arquivo para o storage do Convex e devolve o id. */
  async function enviarArquivo(urlEnvio: string, arquivo: Blob) {
    const r = await fetch(urlEnvio, { method: 'POST', headers: { 'Content-Type': arquivo.type || 'application/octet-stream' }, body: arquivo })
    if (!r.ok) throw new Error('Não foi possível enviar a imagem. Tente de novo.')
    return (await r.json()).storageId as string
  }

  const pendente = (nome: string) => () => Promise.reject(new Error(`"${nome}" ainda não foi migrado para o Convex`))

  const impl: Partial<Api> = {
    mode: 'convex' as Api['mode'],

    // ───── público ─────
    async getSettings() { return q<Settings>(fn.loja.configuracoes) },
    async listCategories(includeInactive) { return q<Category[]>(fn.loja.categorias, { incluirInativas: !!includeInactive }) },
    async listProducts(includeInactive) {
      const rows = await q<Product[]>(fn.loja.produtos, { incluirInativos: !!includeInactive })
      return rows.map((p) => ({ ...p, images: [...(p.images ?? [])].sort((x, y) => x.ordem - y.ordem) }))
    },
    async listReservations() { return q(fn.loja.reservas) },
    async listPublicSellers() { return q(fn.equipe.vendedoresPublicos) },
    async businessStatus() { return q(fn.loja.horario) },
    async getOrderLink(token) { return q(fn.loja.linkPedido, { token }) },
    async lookupCustomer(telefone) {
      const r = await http<any>('/loja/cliente', { telefone })
      return r.status === 200 ? r.data : { found: false }
    },
    async createOrder(input) {
      if (input.canal === 'vendedor') return m(fn.loja.criarPedidoEquipe, { pedido: input })
      const r = await http<any>('/loja/pedido', { pedido: input })
      if (r.status !== 200) throw new Error(friendly(r.data?.error ?? 'Não foi possível enviar o pedido. Tente de novo.'))
      return r.data
    },
    async quoteShipping(cep, items) {
      const fallback = (motivo: string) => ({ quote_id: null, modalidade: 'a_combinar' as const, motivo, centro: null, distancia_km: null, sedex: null })
      try {
        const r = await http<any>('/loja/frete', { cep, items })
        if (r.data?.erro === 'cep_invalido') return { ...fallback(r.data.mensagem), modalidade: 'invalido' as const, mensagem: r.data.mensagem }
        if (r.status !== 200) return fallback(r.data?.mensagem ?? 'Falha ao consultar o frete')
        return r.data
      } catch {
        return fallback('Falha ao consultar o frete')
      }
    },
    async quoteShippingOptions(cep, items, opts) {
      const vazio = (erro: string) => ({ quote_id: null, opcoes: [], motoboy: null, erros: [{ centro: 'todos', erro }] })
      try {
        const r = await a<any>(fn.frete.opcoes, { cep, items, ...(opts ?? {}) })
        if (r.erro) return vazio(r.mensagem)
        return r
      } catch (e) {
        return vazio((e as Error).message || 'Falha ao consultar o frete')
      }
    },

    // ───── login ─────
    async signIn(email, password) {
      await pronto
      const r = await cx.mutation(fn.auth.signInWithUsernamePassword, { username: email.trim().toLowerCase(), password })
      if (r.status !== 'complete') throw new Error(ERRO_LOGIN[r.userError.error] ?? 'E-mail ou senha inválidos')
      await auth.setSession(r.tokens)
      const p = await q<Profile | null>(fn.equipe.atual)
      if (!p) { await auth.signOut(); throw new Error('Usuário desativado. Fale com o ADM') }
    },
    async signOut() { await pronto; await auth.signOut() },
    async currentProfile() {
      await pronto
      if (!auth.getSnapshot().isAuthenticated) return null
      try { return await q<Profile | null>(fn.equipe.atual) } catch { return null }
    },
    onAuthChange(cb) { ouvintes.add(cb); return () => { ouvintes.delete(cb) } },

    // ───── equipe ─────
    async listStaff() { return q(fn.equipe.listar) },
    async createSeller(s) { await m(fn.equipe.criar, { email: s.email, password: s.password, nome: s.nome, whatsapp: s.whatsapp, role: s.role }) },
    async updateSeller(id, nome, whatsapp) { await m(fn.equipe.atualizar, { id, nome, whatsapp }) },
    async setSellerActive(id, ativo) { await m(fn.equipe.definirAtivo, { id, ativo }) },
    async removeSeller(id) { await m(fn.equipe.remover, { id }) },
    async resetSellerPassword(id, password) { await m(fn.equipe.redefinirSenha, { id, password }) },
    async setSellerFlag(userId, vende) { await m(fn.equipe.definirVende, { id: userId, vende }) },
    async setAbsent(userId, ausente) { await m(fn.equipe.definirAusente, { id: userId, ausente }) },
    async setMyAvatar(foto) {
      let storageId: string | null = null
      if (foto) storageId = await enviarArquivo(await m<string>(fn.equipe.urlEnvioFoto), foto)
      return m<string | null>(fn.equipe.definirFoto, { storageId })
    },
  }
  void prepareImage

  const naoMigrado = (nome: string) => new Proxy({}, { get: (_t, k) => pendente(`${nome}.${String(k)}`) })
  const completo = { arremates: naoMigrado('arremates'), sorteio: naoMigrado('sorteio'), rifinha: naoMigrado('rifinha'), ...impl }
  return new Proxy(completo, {
    get: (t, k) => (k in t ? (t as any)[k] : typeof k === 'string' ? pendente(k) : undefined),
  }) as Api
}
