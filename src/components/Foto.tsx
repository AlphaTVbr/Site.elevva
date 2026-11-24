import { useState, type ImgHTMLAttributes } from 'react'
import { fotoOtimizada, srcSetFoto } from '../lib/imagem'

/**
 * <img> de foto do Storage, servida otimizada pela Vercel (tamanho certo, WebP, em cache).
 * Se a otimização falhar por qualquer motivo, cai na foto original: a foto nunca some da tela.
 */
export function Foto({ src, largura, sizes, max, ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & {
  src: string
  /** largura (px) em que a foto aparece; usada quando não há `sizes` */
  largura: number
  /** com `sizes`, o navegador escolhe a largura pelo srcSet (até `max`) */
  sizes?: string
  max?: number
}) {
  const [original, setOriginal] = useState(false)
  const otimizada = fotoOtimizada(src, largura)
  const usarOriginal = original || otimizada === src
  return (
    <img {...rest} src={usarOriginal ? src : otimizada} srcSet={usarOriginal || !sizes ? undefined : srcSetFoto(src, max)} sizes={usarOriginal ? undefined : sizes}
      onError={(e) => { if (!usarOriginal) setOriginal(true); rest.onError?.(e) }} />
  )
}
