/** Telefone brasileiro só com dígitos, sem o 55 do país (igual à versão 1: br_phone). Ex.: "+55 (21) 98765-4321" → "21987654321". */
export function telefoneBR(t: string): string {
  let d = (t ?? '').replace(/\D/g, '')
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2)
  return d
}
export const telefoneValido = (d: string) => d.length === 10 || d.length === 11
