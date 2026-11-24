/**
 * Fotos otimizadas pela Vercel (Image Optimization): o cliente recebe a foto no tamanho que a tela usa, em WebP,
 * e a Vercel guarda a versão pronta no cache dela por 31 dias. O Supabase só entrega a foto original quando a
 * Vercel ainda não tem a cópia: quase nada de tráfego no Supabase (o plano gratuito tem limite e o site saiu do ar
 * quando as fotos originais, ~420 KB cada, estouraram esse limite).
 * Só vale para fotos do Storage do Supabase e no site publicado (no modo demonstração / testes: a foto original).
 * As larguras e qualidades precisam existir em vercel.json > images (senão a Vercel responde erro).
 */
export const LARGURAS = [128, 256, 384, 640, 828, 1080] as const
const QUALIDADE = 70

const base = (): string => (import.meta.env.PROD ? String(import.meta.env.VITE_SUPABASE_URL ?? '') : '')

export function ehFotoDoStorage(url: string | null | undefined, supabaseUrl = base()): boolean {
  return !!url && !!supabaseUrl && url.startsWith(supabaseUrl.replace(/\/$/, '') + '/storage/v1/object/public/')
}

/** URL da foto já reduzida para `largura` px (arredonda para cima, para a próxima largura permitida). */
export function fotoOtimizada(url: string, largura: number, supabaseUrl = base()): string {
  if (!ehFotoDoStorage(url, supabaseUrl)) return url
  const w = LARGURAS.find((x) => x >= largura) ?? LARGURAS[LARGURAS.length - 1]
  return `/_vercel/image?url=${encodeURIComponent(url)}&w=${w}&q=${QUALIDADE}`
}

/** srcSet com as larguras até `max` (o navegador escolhe pela tela e pela densidade de pixels). */
export function srcSetFoto(url: string, max = 1080, supabaseUrl = base()): string | undefined {
  if (!ehFotoDoStorage(url, supabaseUrl)) return undefined
  return LARGURAS.filter((w) => w >= 256 && w <= max).map((w) => `${fotoOtimizada(url, w, supabaseUrl)} ${w}w`).join(', ')
}

