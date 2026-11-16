import type { SupabaseClient } from '@supabase/supabase-js'

/** "Lista misteriosa": inscrição pública (sem login) e lista para o ADM. Separado do resto do site. */
export interface SorteioParticipante { id: string; nome: string; telefone: string; created_at: string }
export type SorteioErro = 'nome_invalido' | 'telefone_invalido' | 'ja_cadastrado'
export type SorteioResultado = { ok: true } | { ok: false; erro: SorteioErro | 'desconhecido' }

export interface SorteioApi {
  /** Público: a função do banco devolve {ok:true} ou {ok:false, erro}. Nunca lança por regra de negócio. */
  inscrever(nome: string, telefone: string): Promise<SorteioResultado>
  /** Só ADM logado (o banco recusa os demais). Mais antigos primeiro. */
  listar(): Promise<SorteioParticipante[]>
  /** Só ADM logado: apaga TODOS os cadastros. Devolve quantos foram apagados. */
  limpar(): Promise<number>
}

export function makeSorteioApi(sb: SupabaseClient, friendly: (m: string) => string): SorteioApi {
  return {
    async inscrever(nome, telefone) {
      const { data, error } = await sb.rpc('sorteio_inscrever', { p_nome: nome, p_telefone: telefone })
      if (error) throw new Error(friendly(error.message))
      const r = (typeof data === 'string' ? JSON.parse(data) : data) as { ok?: boolean; erro?: string } | null
      if (r?.ok) return { ok: true }
      const erro = r?.erro
      return { ok: false, erro: erro === 'nome_invalido' || erro === 'telefone_invalido' || erro === 'ja_cadastrado' ? erro : 'desconhecido' }
    },
    async listar() {
      const { data, error } = await sb.rpc('sorteio_listar')
      if (error) throw new Error(/denied|negado|permission/i.test(error.message) ? 'Acesso negado: só o ADM pode ver esta lista.' : friendly(error.message))
      return (data ?? []) as SorteioParticipante[]
    },
    async limpar() {
      const { data, error } = await sb.rpc('sorteio_limpar')
      if (error) throw new Error(/denied|negado|permission/i.test(error.message) ? 'Acesso negado: só o ADM pode limpar a lista.' : friendly(error.message))
      return Number(data ?? 0)
    },
  }
}

/** Modo demonstração: guarda só neste navegador. */
export function makeSorteioDemo(): SorteioApi {
  const KEY = 'elevva-demo-sorteio'
  const ler = (): SorteioParticipante[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }
  return {
    async inscrever(nome, telefone) {
      const n = nome.trim().replace(/\s+/g, ' ')
      const t = telefone.replace(/\D/g, '')
      if (n.length < 2) return { ok: false, erro: 'nome_invalido' }
      if (t.length < 10 || t.length > 11) return { ok: false, erro: 'telefone_invalido' }
      const lista = ler()
      if (lista.some((p) => p.telefone === t)) return { ok: false, erro: 'ja_cadastrado' }
      lista.push({ id: crypto.randomUUID(), nome: n, telefone: t, created_at: new Date().toISOString() })
      try { localStorage.setItem(KEY, JSON.stringify(lista)) } catch { /* noop */ }
      return { ok: true }
    },
    async listar() { return ler() },
    async limpar() { const n = ler().length; try { localStorage.removeItem(KEY) } catch { /* noop */ } return n },
  }
}
