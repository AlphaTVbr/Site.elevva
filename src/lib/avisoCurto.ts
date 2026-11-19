/** Versão curta do aviso para a barra de baixo (cabe numa linha do celular):
 *  "Confira o telefone: DDD + número (…)" → "Confira o telefone"; "Aguarde um instante: calculando o frete." → "Calculando o frete…". */
export function curta(msg: string): string {
  const m = msg.replace(/\.$/, '')
  const aguarde = /^Aguarde um instante:\s*(.+)$/i.exec(m)
  if (aguarde) return aguarde[1].charAt(0).toUpperCase() + aguarde[1].slice(1) + '…'
  if (/diferente do CEP cotado/.test(m)) return 'CEP diferente do cotado'
  if (m.length <= 40) return m
  const corte = m.split(/:|\s\(/)[0].trim()
  return corte.length >= 12 ? corte : m
}
