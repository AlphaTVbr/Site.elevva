/** "1.234,56" | "1234.56" | "849,9" -> 1234.56 (2 casas). Vazio ou inválido -> NaN. */
export function parseBRL(v: string): number {
  const s = String(v ?? '').replace(/[R$\s]/g, '')
  if (!s) return NaN
  // só ponto: decimal quando há um único ponto com 1 ou 2 casas ("370.5", "370.00"); senão é milhar ("1.500" = 1500)
  const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d+\.\d{1,2}$/.test(s) ? s : s.replace(/\./g, '')
  const n = Number(norm)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}
/** 1234.5 -> "1234,50" (para preencher um campo de texto) */
export const toInputBRL = (n: number) => (Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '')
