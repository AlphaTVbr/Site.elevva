/** Copia o texto; sem permissão de área de transferência (comum no celular), usa o jeito antigo. Falhou: lança `erro`. */
export async function copiar(texto: string, erro = 'Não consegui copiar. Selecione o texto e copie manualmente.') {
  try { await navigator.clipboard.writeText(texto); return } catch { /* usa o jeito antigo */ }
  const ta = document.createElement('textarea')
  ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error(erro)
}
