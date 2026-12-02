/**
 * Regras da área IA que não dependem do banco: cálculo dos preços novos (feito aqui, nunca pela IA),
 * filtro de produtos e formatação da prévia. Testadas em tests/backend/ia.test.ts.
 */
import type { Id } from '../_generated/dataModel'
import { cent } from './regras'

export type Operacao = 'percentual' | 'somar' | 'definir'
export type CampoPreco = 'preco_venda' | 'preco_atacado'

/** "12,9" → R$ 12,90; null → "—". */
export const brl = (n: number | null | undefined) =>
  n == null ? '—' : 'R$ ' + n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/**
 * Preço novo. `terminarEm` (0 a 0,99) arredonda PARA CIMA até o próximo valor com esses centavos
 * (ex.: 0,90 → 47,13 vira 47,90; 47,95 vira 48,90). Devolve null se o resultado ficar inválido (≤ 0).
 */
export function novoPreco(atual: number, op: Operacao, valor: number, terminarEm?: number | null): number | null {
  if (!Number.isFinite(valor)) return null
  let n = op === 'percentual' ? atual * (1 + valor / 100) : op === 'somar' ? atual + valor : valor
  n = cent(n)
  if (terminarEm != null) {
    if (!(terminarEm >= 0 && terminarEm < 1)) return null
    let c = cent(Math.floor(n) + terminarEm)
    if (c < n) c = cent(c + 1)
    n = c
  }
  return n > 0 ? n : null
}

const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Busca por nome: todas as palavras precisam aparecer (sem acento, sem maiúsculas). */
export function casaBusca(nome: string, busca: string | null | undefined) {
  if (!busca?.trim()) return true
  const n = sem(nome)
  return sem(busca).split(/\s+/).filter(Boolean).every((p) => n.includes(p))
}

export interface ProdutoResumo {
  id: string; nome: string; category_id: string | null; preco_venda: number; preco_atacado: number | null
  qtd_atacado: number | null; estoque: number; ativo: boolean
}

/** Produtos que a regra atinge: por ids, por categoria e/ou por busca (todos os filtros informados valem juntos). */
export function filtrar(produtos: ProdutoResumo[], f: { produto_ids?: string[] | null; categoria_id?: string | null; busca?: string | null }) {
  return produtos.filter((p) =>
    (!f.produto_ids?.length || f.produto_ids.includes(p.id))
    && (!f.categoria_id || p.category_id === f.categoria_id)
    && casaBusca(p.nome, f.busca))
}

/** Mesmo slug que admin.salvarProduto/salvarCategoria geram (para avisar de nome repetido já na prévia). */
export const slugDe = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'produto'

/** Ícones de categoria que o site sabe desenhar (src/components/ProductVisual.tsx). */
export const ICONES = ['pill', 'droplet', 'sparkles', 'dumbbell', 'leaf', 'heart', 'flower', 'flask', 'gem', 'package', 'headphones', 'watch',
  'battery-charging', 'lamp', 'gamepad-2', 'smartphone', 'camera']

/** Proposta em montagem durante um turno da conversa (vira uma linha de ia_propostas). */
export type Pendente = { titulo: string; categoria?: boolean; itens: { rotulo: string; antes: string; depois: string; acao: any; esperado?: any; imagens?: string[] }[] }
/** Contexto de um turno: a proposta em montagem e as imagens da última mensagem (fotos 1, 2, 3…). */
export type Turno = { pend: Pendente[]; anexos: Id<'_storage'>[] }

/** Telefone para exibir: (21) 99999-0001. */
export const fone = (t: string) => {
  const d = t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t
}

/**
 * Tira a marcação de markdown que o modelo às vezes escreve mesmo com a instrução contrária (a tela mostra o texto cru).
 * Não mexe em valores nem códigos: "R$ 11,68", "EL-1234" e "8 x 10 cm" ficam iguais.
 */
export function semMarkdown(t: string): string {
  return t
    .replace(/\*\*(.+?)\*\*/g, '$1')      // **negrito**
    .replace(/__(.+?)__/g, '$1')              // __negrito__
    .replace(/`([^`]+)`/g, '$1')              // `código`
    .replace(/^\s*#{1,6}\s+/gm, '')          // # títulos
    .replace(/^\s*[*+-]\s+/gm, '')           // * - + marcadores de lista
    .replace(/^\s*\d+\.\s+(?=\S)/gm, '')   // 1. itens numerados
    .replace(/\*(?!\s)([^*\n]+?)\*/g, '$1') // *itálico*
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
