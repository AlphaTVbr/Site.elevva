/**
 * Prepara a imagem antes de enviar: o iPhone manda HEIC e fotos de vários MB, que o armazenamento recusa.
 * Redimensiona (lado maior até `max` px) e converte para JPEG (ou PNG se tiver transparência e for pequena).
 * Se o navegador não conseguir abrir o arquivo, devolve o original (o servidor decide).
 */
// 1200 px e 0,8 bastam para a tela arquivo menor = menos tráfego e menos armazenamento
export async function prepareImage(file: File, max = 1200, quality = 0.8): Promise<File> {
  const leve = file.size < 300_000 && /^image\/(jpeg|png|webp)$/.test(file.type)
  const src = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, err) => {
      const i = new Image(); i.onload = () => ok(i); i.onerror = () => err(new Error('imagem')); i.src = src
    })
    const escala = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    if (leve && escala === 1) return file
    const w = Math.round(img.naturalWidth * escala), h = Math.round(img.naturalHeight * escala)
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    const manterPng = file.type === 'image/png' && file.size < 2_000_000
    if (!manterPng) { ctx.fillStyle = '#0b0410'; ctx.fillRect(0, 0, w, h) } // JPEG não tem transparência
    ctx.drawImage(img, 0, 0, w, h)
    const tipo = manterPng ? 'image/png' : 'image/jpeg'
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, tipo, quality))
    if (!blob) return file
    const nome = file.name.replace(/\.[^.]+$/, '') + (manterPng ? '.png' : '.jpg')
    return new File([blob], nome, { type: tipo })
  } catch {
    return file
  } finally {
    URL.revokeObjectURL(src)
  }
}

/** Impressão digital do arquivo (detecta a mesma foto enviada duas vezes). */
export async function sha256(file: Blob) {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}
