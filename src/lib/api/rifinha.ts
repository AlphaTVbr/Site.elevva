import type { SupabaseClient } from '@supabase/supabase-js'
import { brPhone } from '../format'
import type { PixConfig } from '../../features/rifinha/pix'

/** Rifinha de 40 números. Anti duplicidade garantida no banco: cada número tem no máximo um dono. */
export interface RifinhaNumero { numero: number; nome: string; telefone: string; pago: boolean; created_at: string }
export type RifinhaErro = 'nome_invalido' | 'telefone_invalido' | 'numero_invalido' | 'numero_ocupado' | 'limite_por_telefone' | 'desconhecido'
export type RifinhaResultado =
  | { ok: true; numeros: number[]; pix: PixConfig | null }
  | { ok: false; erro: RifinhaErro; ocupados?: number[]; restantes?: number }

export interface RifinhaApi {
  /** Público: só os números ocupados (nunca nomes ou telefones). */
  ocupados(): Promise<number[]>
  /** Público: reserva vários números de uma vez (tudo ou nada). */
  reservar(numeros: number[], nome: string, telefone: string): Promise<RifinhaResultado>
  /** ADM: lista completa. */
  listar(): Promise<RifinhaNumero[]>
  marcarPago(numero: number, pago: boolean): Promise<void>
  /** ADM: o número volta a ficar livre. */
  liberar(numero: number): Promise<void>
  /** ADM: zera a rifinha. Devolve quantos números estavam reservados. */
  limpar(): Promise<number>
  /** ADM: chave Pix usada na cobrança (null se ainda não configurada). */
  configObter(): Promise<PixConfig | null>
  configSalvar(c: PixConfig): Promise<void>
  /** Público: prêmios editados pelo ADM (null = ainda não editados, usar os padrão). */
  premios(): Promise<string[] | null>
  /** ADM: salva de 1 a 5 prêmios. */
  premiosSalvar(premios: string[]): Promise<void>
}

const ERROS: RifinhaErro[] = ['nome_invalido', 'telefone_invalido', 'numero_invalido', 'numero_ocupado', 'limite_por_telefone']

export function makeRifinhaApi(sb: SupabaseClient, friendly: (m: string) => string): RifinhaApi {
  const falha = (e: { message: string }) =>
    new Error(/denied|negado|permission/i.test(e.message) ? 'Acesso negado: só o ADM pode fazer isto.' : friendly(e.message))
  return {
    async ocupados() {
      const { data, error } = await sb.rpc('rifinha_ocupados')
      if (error) throw falha(error)
      return ((data ?? []) as number[]).map(Number)
    },
    async reservar(numeros, nome, telefone) {
      const { data, error } = await sb.rpc('rifinha_reservar', { p_numeros: numeros, p_nome: nome, p_telefone: telefone })
      if (error) throw falha(error)
      const r = (typeof data === 'string' ? JSON.parse(data) : data) as any
      if (r?.ok) return { ok: true, numeros: (r.numeros ?? []).map(Number), pix: r.pix ?? null }
      const erro: RifinhaErro = ERROS.includes(r?.erro) ? r.erro : 'desconhecido'
      return { ok: false, erro, ocupados: (r?.ocupados ?? []).map(Number), restantes: r?.restantes != null ? Number(r.restantes) : undefined }
    },
    async listar() {
      const { data, error } = await sb.rpc('rifinha_listar')
      if (error) throw falha(error)
      return ((data ?? []) as RifinhaNumero[]).map((r) => ({ ...r, numero: Number(r.numero) }))
    },
    async marcarPago(numero, pago) {
      const { error } = await sb.rpc('rifinha_marcar_pago', { p_numero: numero, p_pago: pago })
      if (error) throw falha(error)
    },
    async liberar(numero) {
      const { error } = await sb.rpc('rifinha_liberar', { p_numero: numero })
      if (error) throw falha(error)
    },
    async limpar() {
      const { data, error } = await sb.rpc('rifinha_limpar')
      if (error) throw falha(error)
      return Number(data ?? 0)
    },
    async configObter() {
      const { data, error } = await sb.rpc('rifinha_config_obter')
      if (error) throw falha(error)
      return (data as PixConfig | null) ?? null
    },
    async configSalvar(c) {
      const { error } = await sb.rpc('rifinha_config_salvar', { p_tipo: c.tipo, p_chave: c.chave, p_recebedor: c.recebedor, p_cidade: c.cidade, p_banco: c.banco ?? null, p_contato_nome: c.contato_nome === undefined ? null : (c.contato_nome ?? ''), p_contato_whatsapp: c.contato_whatsapp === undefined ? null : (c.contato_whatsapp ?? '') })
      if (error) throw falha(error)
    },
    async premios() {
      const { data, error } = await sb.rpc('rifinha_premios')
      if (error) throw falha(error)
      return Array.isArray(data) && data.length ? (data as unknown[]).map(String) : null
    },
    async premiosSalvar(premios) {
      const { error } = await sb.rpc('rifinha_premios_salvar', { p_premios: premios })
      if (error) throw falha(/premios_invalidos/.test(error.message) ? { message: 'Prêmios inválidos: use de 1 a 5 prêmios, cada um com 2 a 120 caracteres.' } : error)
    },
  }
}

/** Modo demonstração: mesmas regras, guardado só neste navegador. */
export function makeRifinhaDemo(): RifinhaApi {
  const KEY = 'elevva-demo-rifinha'
  const ler = (): RifinhaNumero[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }
  const gravar = (l: RifinhaNumero[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)) } catch { /* noop */ } }
  const lerConfig = (): PixConfig | null => { try { return JSON.parse(localStorage.getItem(KEY + '-pix') ?? 'null') } catch { return null } }
  return {
    async ocupados() { return ler().map((p) => p.numero).sort((a, b) => a - b) },
    async reservar(numeros, nome, telefone) {
      const n = nome.trim().replace(/\s+/g, ' ')
      const tel = brPhone(telefone)
      if (n.length < 2 || n.length > 100) return { ok: false, erro: 'nome_invalido' }
      if (tel.length < 10 || tel.length > 11) return { ok: false, erro: 'telefone_invalido' }
      const nums = [...new Set(numeros)].sort((a, b) => a - b)
      if (!nums.length || nums.length > 10 || nums[0] < 1 || nums[nums.length - 1] > 40) return { ok: false, erro: 'numero_invalido' }
      const lista = ler()
      // reservar de novo números que já são deste telefone vale como sucesso (internet caiu e a pessoa tocou de novo)
      const novos = nums.filter((x) => !lista.some((p) => p.numero === x && p.telefone === tel))
      const ja = lista.filter((p) => p.telefone === tel).length
      if (ja + novos.length > 10) return { ok: false, erro: 'limite_por_telefone', restantes: Math.max(10 - ja, 0) }
      const ocup = novos.filter((x) => lista.some((p) => p.numero === x))
      if (ocup.length) return { ok: false, erro: 'numero_ocupado', ocupados: ocup }
      const agora = new Date().toISOString()
      gravar([...lista, ...novos.map((x) => ({ numero: x, nome: n, telefone: tel, pago: false, created_at: agora }))])
      return { ok: true, numeros: nums, pix: lerConfig() }
    },
    async listar() { return ler().sort((a, b) => a.numero - b.numero) },
    async marcarPago(numero, pago) { gravar(ler().map((p) => (p.numero === numero ? { ...p, pago } : p))) },
    async liberar(numero) { gravar(ler().filter((p) => p.numero !== numero)) },
    async limpar() { const n = ler().length; gravar([]); return n },
    async configObter() { return lerConfig() },
    async configSalvar(c) {
      const atual = lerConfig()   // sem informar o contato (undefined), mantém o atual, como no banco
      const novo = { ...c, contato_nome: c.contato_nome === undefined ? atual?.contato_nome ?? null : c.contato_nome, contato_whatsapp: c.contato_whatsapp === undefined ? atual?.contato_whatsapp ?? null : c.contato_whatsapp }
      try { localStorage.setItem(KEY + '-pix', JSON.stringify(novo)) } catch { /* noop */ }
    },
    async premios() { try { return JSON.parse(localStorage.getItem(KEY + '-premios') ?? 'null') } catch { return null } },
    async premiosSalvar(premios) { try { localStorage.setItem(KEY + '-premios', JSON.stringify(premios.map((t) => t.trim()))) } catch { /* noop */ } },
  }
}
