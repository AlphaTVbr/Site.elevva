import { MAX_POR_TELEFONE, PRECO_PADRAO, TOTAL_PADRAO } from '../../../convex/lib/rifinhaRegras'
export { MAX_PREMIOS } from '../../../convex/lib/rifinhaRegras'

/** Valores de partida da Rifinha: quantidade e preço reais vêm do banco (o ADM escolhe no painel). */
export const RIFINHA = {
  total: TOTAL_PADRAO,
  preco: PRECO_PADRAO,
  maxPorPessoa: MAX_POR_TELEFONE,
  frete: 'Frete por conta do ganhador.',
} as const

export const pad2 = (n: number) => String(n).padStart(2, '0')

/** Prêmios usados enquanto o ADM não editar (o texto vem depois de "1º prêmio:"). */
export const PREMIOS_PADRAO: string[] = [
  'a gente seleciona no site',
  'a gente seleciona no site (a que estiver disponível em estoque).',
  'a gente seleciona no site',
]
export const MEDALHAS = ['🥇', '🥈', '🥉', '🏅', '🏅']
