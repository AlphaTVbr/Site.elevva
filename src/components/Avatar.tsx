import { cx } from './ui'
import { Foto } from './Foto'

/** Foto de perfil da equipe; sem foto, mostra a inicial do nome. */
export function Avatar({ nome, url, size = 36, className }: { nome: string; url?: string | null; size?: number; className?: string }) {
  const inicial = nome.trim()[0]?.toUpperCase() ?? '?'
  return (
    <span className={cx('relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#f5cd6b] to-[#9b30ff] font-display font-bold text-white ring-2 ring-white/10', className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-label={nome} title={nome}>
      {url ? <Foto src={url} largura={size * 2} alt="" className="size-full object-cover" draggable={false} /> : inicial}
    </span>
  )
}

/** Recorta a imagem no centro em quadrado e reduz (foto do celular tem vários MB). */
export async function squareImage(file: File, px = 320): Promise<Blob> {
  const src = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, err) => {
      const i = new Image(); i.onload = () => ok(i); i.onerror = () => err(new Error('Não consegui abrir esta imagem. Tente outra foto.')); i.src = src
    })
    const lado = Math.min(img.naturalWidth, img.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = px
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, (img.naturalWidth - lado) / 2, (img.naturalHeight - lado) / 2, lado, lado, 0, 0, px, px)
    return await new Promise<Blob>((ok, err) => canvas.toBlob((b) => (b ? ok(b) : err(new Error('Falha ao preparar a foto'))), 'image/jpeg', 0.86))
  } finally { URL.revokeObjectURL(src) }
}
