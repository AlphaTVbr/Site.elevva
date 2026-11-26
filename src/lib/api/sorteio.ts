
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
