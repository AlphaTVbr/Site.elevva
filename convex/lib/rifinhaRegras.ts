/** Rifinha: números e limites. Regras puras usadas pelo servidor, pelas telas e pelo modo demonstração. */

/** Reserva não paga vence nesse prazo. */
export const RESERVA_SEGUNDOS = 5 * 60
/** Números que um telefone pode ter ao mesmo tempo. */
export const MAX_POR_TELEFONE = 10
/** Quantidade de números enquanto o ADM não escolhe outra; o ADM escolhe entre TOTAL_MIN e TOTAL_MAX. */
export const TOTAL_PADRAO = 40
export const TOTAL_MIN = 5
export const TOTAL_MAX = 200
/** Preço por número enquanto o ADM não salva outro; o ADM escolhe entre PRECO_MIN e PRECO_MAX. */
export const PRECO_PADRAO = 20
export const PRECO_MIN = 1
export const PRECO_MAX = 1000
/** Prêmios: de 1 a MAX_PREMIOS, cada um com PREMIO_MIN a PREMIO_MAX letras. */
export const MAX_PREMIOS = 5
export const PREMIO_MIN = 2
export const PREMIO_MAX = 120

export const totalValido = (n: number) => Number.isInteger(n) && n >= TOTAL_MIN && n <= TOTAL_MAX
export const precoValido = (n: number) => n >= PRECO_MIN && n <= PRECO_MAX
export const premiosValidos = (l: string[]) => l.length >= 1 && l.length <= MAX_PREMIOS && l.every((p) => p.length >= PREMIO_MIN && p.length <= PREMIO_MAX)
