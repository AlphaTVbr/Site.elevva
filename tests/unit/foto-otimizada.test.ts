// Fotos servidas otimizadas pela Vercel (menos tráfego no Supabase). Larguras precisam bater com vercel.json.
import { fotoOtimizada, srcSetFoto, ehFotoDoStorage, LARGURAS } from '../../src/lib/imagem'
import { readFileSync } from 'node:fs'
let f = 0
const ok = (n: string, c: boolean, x = '') => { if (!c) f++; console.log(c ? 'OK ' : 'FALHA', n, c ? '' : x) }
const SB = 'https://zhbjwllazdfnxwotaafz.supabase.co'
const foto = SB + '/storage/v1/object/public/product-images/abc/123.jpg'
const u = fotoOtimizada(foto, 300, SB)
ok('foto do Storage vira /_vercel/image com largura arredondada para cima (300 → 384)', u === `/_vercel/image?url=${encodeURIComponent(foto)}&w=384&q=70`, u)
ok('largura maior que o máximo usa 1080', fotoOtimizada(foto, 5000, SB).includes('&w=1080&'))
ok('foto que não é do Storage (logo, demonstração) fica como está', fotoOtimizada('/elevva-512.webp', 640, SB) === '/elevva-512.webp')
ok('sem endereço do Supabase (modo demonstração): foto original', fotoOtimizada(foto, 640, '') === foto)
ok('outro site com caminho parecido não é otimizado', !ehFotoDoStorage('https://outro.supabase.co/storage/v1/object/public/x.jpg', SB))
const ss = srcSetFoto(foto, 640, SB) ?? ''
ok('srcSet só com larguras de 256 até o máximo', ss.split(', ').length === 3 && /w=256.* 256w/.test(ss) && /w=640.* 640w/.test(ss) && !/w=828/.test(ss), ss)
const cfg = JSON.parse(readFileSync('vercel.json', 'utf8')).images
ok('vercel.json permite todas as larguras usadas', LARGURAS.every((w) => cfg.sizes.includes(w)), JSON.stringify(cfg.sizes))
ok('vercel.json permite a qualidade usada (70)', cfg.qualities.includes(70))
ok('vercel.json só aceita fotos do Storage público deste projeto', cfg.remotePatterns.length === 1 && cfg.remotePatterns[0].hostname === 'zhbjwllazdfnxwotaafz.supabase.co' && new RegExp(cfg.remotePatterns[0].pathname).test('/storage/v1/object/public/product-images/a.jpg'))
ok('cache da Vercel de 31 dias', cfg.minimumCacheTTL >= 2_592_000)
console.log(f ? `foto-otimizada: ${f} FALHA(S)` : 'foto-otimizada: TUDO OK'); if (f) process.exit(1)
