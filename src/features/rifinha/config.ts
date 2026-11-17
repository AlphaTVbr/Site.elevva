/** Regras da Rifinha. O número de números (1 a 40) também está fixado no banco (migração 20261116000042). */
export const RIFINHA = {
  total: 40,
  preco: 20,
  maxPorPessoa: 10,
  frete: 'Frete por conta do comprador.',
} as const

export const pad2 = (n: number) => String(n).padStart(2, '0')

/** Prêmios usados enquanto o ADM não editar (o texto vem depois de "1º prêmio:"). */
export const PREMIOS_PADRAO: string[] = [
  'a gente seleciona no site',
  'a gente seleciona no site (a que estiver disponível em estoque).',
  'a gente seleciona no site',
]
export const MAX_PREMIOS = 5
export const MEDALHAS = ['🥇', '🥈', '🥉', '🏅', '🏅']
