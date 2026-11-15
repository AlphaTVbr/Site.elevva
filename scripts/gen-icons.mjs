// Gera ícones do app e a imagem de pré-visualização de links a partir de brand/elevva-logo.png.
// O logo ocupa 100% do quadro (sem bordas). Uso: node scripts/gen-icons.mjs
import sharp from 'sharp'
import { writeFileSync } from 'node:fs'

const SRC = 'brand/elevva-logo.png'
const BG = { r: 11, g: 4, b: 16, alpha: 1 } // #0b0410, fundo da marca

const square = (size) => sharp(SRC).resize(size, size, { fit: 'cover' }).flatten({ background: BG }).png({ compressionLevel: 9 })

// Ícones (logo de ponta a ponta)
for (const [name, size] of [['pwa-64x64.png', 64], ['pwa-192x192.png', 192], ['pwa-512x512.png', 512], ['apple-touch-icon-180x180.png', 180]]) {
  await square(size).toFile(`public/${name}`)
}

// Maskable (Android recorta em círculo/forma): logo levemente reduzido para o anel dourado não ser cortado,
// com o fundo da marca preenchendo o restante — sem bordas brancas.
const inner = await sharp(SRC).resize(470, 470).png().toBuffer()
await sharp({ create: { width: 512, height: 512, channels: 4, background: BG } })
  .composite([{ input: inner, gravity: 'center' }]).png().toFile('public/maskable-icon-512x512.png')

// favicon.ico (PNG 48x48 embutido no formato ICO)
const png48 = await square(48).toBuffer()
const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4)
const entry = Buffer.alloc(16)
entry.writeUInt8(48, 0); entry.writeUInt8(48, 1); entry.writeUInt8(0, 2); entry.writeUInt8(0, 3)
entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6); entry.writeUInt32LE(png48.length, 8); entry.writeUInt32LE(22, 12)
writeFileSync('public/favicon.ico', Buffer.concat([header, entry, png48]))

// Logo usado dentro do site
await sharp(SRC).resize(512, 512).webp({ quality: 85 }).toFile('public/elevva-512.webp')

// Imagem de pré-visualização de links (WhatsApp, Instagram, Facebook): 1200x630
const glow = Buffer.from(`<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="g1" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#9b30ff" stop-opacity=".55"/><stop offset="1" stop-color="#0b0410" stop-opacity="0"/></radialGradient>
    <radialGradient id="g2" cx="15%" cy="100%" r="50%"><stop offset="0" stop-color="#e9b949" stop-opacity=".25"/><stop offset="1" stop-color="#0b0410" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="630" fill="#0b0410"/>
  <rect width="1200" height="630" fill="url(#g1)"/>
  <rect width="1200" height="630" fill="url(#g2)"/>
</svg>`)
const logo630 = await sharp(SRC).resize(630, 630).png().toBuffer()
await sharp(glow).composite([{ input: logo630, gravity: 'center' }]).jpeg({ quality: 88 }).toFile('public/og-image.jpg')

console.log('ícones e og-image gerados')
