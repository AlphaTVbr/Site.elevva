/** Regras da Rifinha. O número de números (1 a 40) também está fixado no banco (migração 20261116000042). */
export const RIFINHA = {
  total: 40,
  preco: 20,
  maxPorPessoa: 10,
  frete: 'Frete por conta do comprador.',
  premios: [
    { medalha: '🥇', ordem: 1, texto: 'a gente seleciona no site' },
    { medalha: '🥈', ordem: 2, texto: 'a gente seleciona no site (a que estiver disponível em estoque).' },
    { medalha: '🥉', ordem: 3, texto: 'a gente seleciona no site' },
  ],
} as const

export const pad2 = (n: number) => String(n).padStart(2, '0')
