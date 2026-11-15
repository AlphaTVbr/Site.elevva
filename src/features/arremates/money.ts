/** "1.234,56" | "1234.56" | "849,9" -> 1234.56 (2 casas). Vazio ou inválido -> NaN. */
export function parseBRL(v: string): number {
  const s = String(v ?? '').replace(/[R$\s]/g, '')
  if (!s) return NaN
  const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s
  const n = Number(norm)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}
/** 1234.5 -> "1234,50" (para preencher um campo de texto) */
export const toInputBRL = (n: number) => (Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '')
