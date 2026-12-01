/**
 * Pré-renderização leve (roda depois do `vite build`): gera uma página HTML por produto (/p/slug) e por categoria (/c/slug)
 * com título, descrição, canonical, Open Graph e o conteúdo básico já no HTML, para buscadores, redes sociais e leitores
 * que não executam JavaScript. Também reescreve a home com a lista de produtos (links rastreáveis) e o sitemap.xml.
 * O React continua assumindo a página normalmente (o conteúdo do #root é substituído quando o JS carrega).
 * Lê só as consultas públicas do Convex (loja:produtos e loja:categorias). Se o Convex não responder, avisa e mantém as páginas genéricas.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const SITE = 'https://elevvapharma.shop'
const DIST = 'dist'
const NOME = 'Elevva Pharma Shop'

function convexUrl() {
  if (process.env.VITE_CONVEX_URL) return process.env.VITE_CONVEX_URL
  for (const f of ['.env.production', '.env.local']) {
    if (!existsSync(f)) continue
    const m = readFileSync(f, 'utf8').match(/^VITE_CONVEX_URL=(.+)$/m)
    if (m) return m[1].trim()
  }
  return null
}

async function consulta(base, path) {
  const r = await fetch(base.replace(/\/$/, '') + '/api/query', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, args: {}, format: 'json' }),
  })
  const j = await r.json()
  if (j.status && j.status !== 'success') throw new Error(`${path}: ${j.errorMessage ?? j.status}`)
  return j.value
}

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const corta = (t, n) => { t = String(t ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t }
// o Cloudflare serve /p/slug/ (com barra final); /p/slug redireciona para ele, então tudo aponta direto para a versão com barra
const so = (slug) => encodeURIComponent(slug)

/** Troca título, descrição, canonical, Open Graph e Twitter do modelo e põe o conteúdo estático dentro de #root. */
function pagina(modelo, { titulo, descricao, caminho, imagem, corpo }) {
  const url = SITE + caminho
  let h = modelo
  const troca = (re, novo) => { if (!re.test(h)) throw new Error('modelo sem ' + re); h = h.replace(re, () => novo) }
  troca(/<title>[^<]*<\/title>/, `<title>${esc(titulo)}</title>`)
  troca(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${esc(descricao)}" />\n    <link rel="canonical" href="${esc(url)}" />`)
  troca(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${esc(titulo)}" />`)
  troca(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${esc(descricao)}" />`)
  troca(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${esc(url)}" />`)
  troca(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${esc(titulo)}" />`)
  troca(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${esc(descricao)}" />`)
  if (imagem) {
    h = h.replace(/(<meta property="og:image" content=")[^"]*(" \/>)/, (_, a, b) => a + esc(imagem) + b)
    h = h.replace(/(<meta name="twitter:image" content=")[^"]*(" \/>)/, (_, a, b) => a + esc(imagem) + b)
  }
  troca(/<div id="root"><\/div>/, `<div id="root" style="min-height:100vh;background:#0b0410"><div style="position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0">${corpo}</div></div>`)
  return h
}

const lista = (produtos) => produtos.length
  ? `<ul>${produtos.map((p) => `<li><a href="/p/${so(p.slug)}/">${esc(p.nome)}</a> — ${esc(brl(p.preco_venda))}</li>`).join('')}</ul>` : ''

const base = convexUrl()
// PRERENDER_OBRIGATORIO=1 (deploy automático): se faltar dado, o build FALHA em vez de publicar páginas genéricas por cima das boas
const falhou = (msg) => { console.warn('prerender: ' + msg + (process.env.PRERENDER_OBRIGATORIO ? '' : '; mantendo as páginas genéricas.')); process.exit(process.env.PRERENDER_OBRIGATORIO ? 1 : 0) }
if (!base) falhou('VITE_CONVEX_URL não encontrado')

let produtos, categorias
try {
  produtos = (await consulta(base, 'loja:produtos')).filter((p) => p.ativo && p.slug)
  categorias = (await consulta(base, 'loja:categorias')).filter((c) => c.ativo && c.slug)
} catch (e) {
  falhou('não foi possível ler os dados do Convex (' + e.message + ')')
}
if (process.env.PRERENDER_OBRIGATORIO && !produtos.length) falhou('o Convex devolveu 0 produtos')

// o modelo das páginas é a home ORIGINAL do build (lida antes de a home ser sobrescrita)
const modelo = readFileSync(join(DIST, 'index.html'), 'utf8')
const grava = (caminho, html) => {
  const dir = join(DIST, caminho)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.html'), html)
}

// home (sobrescreve dist/index.html: continua sendo o fallback do site)
writeFileSync(join(DIST, 'index.html'), pagina(modelo, {
  titulo: `${NOME} | Catálogo e pedidos online`,
  descricao: 'Veja o catálogo, monte seu pedido online e finalize com atendimento pelo WhatsApp. Sua evolução começa com uma escolha.',
  caminho: '/',
  corpo: `<main><h1>${esc(NOME)}</h1><p>Catálogo e pedidos online, com atendimento pelo WhatsApp.</p>`
    + (categorias.length ? `<nav><ul>${categorias.map((c) => `<li><a href="/c/${so(c.slug)}/">${esc(c.nome)}</a></li>`).join('')}</ul></nav>` : '')
    + lista(produtos) + '</main>',
}))

// dinâmicas (rifinha e lista misteriosa): cada uma com o próprio cartão de prévia no WhatsApp/redes, separado da loja
const dinamicas = [
  { caminho: 'rifinha', titulo: `Rifinha | ${NOME}`, descricao: 'Escolha seus números, reserve o seu e participe da Rifinha Elevva.', imagem: '/og-rifinha.jpg', h1: 'Rifinha' },
  { caminho: 'sorteio', titulo: `Lista misteriosa | ${NOME}`, descricao: 'Entre na lista misteriosa da Elevva e concorra. É só informar nome e telefone.', imagem: '/og-lista-misteriosa.jpg', h1: 'Lista misteriosa' },
]
for (const d of dinamicas) {
  grava(d.caminho, pagina(modelo, {
    titulo: d.titulo, descricao: d.descricao, caminho: `/${d.caminho}/`, imagem: SITE + d.imagem,
    corpo: `<main><h1>${esc(d.h1)}</h1><p>${esc(d.descricao)}</p></main>`,
  }))
}

for (const p of produtos) {
  const cat = categorias.find((c) => c.id === p.category_id)
  const img = p.images?.slice().sort((a, b) => a.ordem - b.ordem)[0]?.url
  const desc = `${p.nome} por ${brl(p.preco_venda)}. ${corta(p.descricao, 110)} Peça online e finalize com atendimento pelo WhatsApp.`
  grava(join('p', p.slug), pagina(modelo, {
    titulo: `${corta(p.nome, 52)} | ${NOME}`,
    descricao: corta(desc, 158),
    caminho: `/p/${so(p.slug)}/`,
    imagem: img && /^https:\/\//.test(img) ? img : null,
    corpo: `<main><nav><a href="/">${esc(NOME)}</a>${cat ? ` › <a href="/c/${so(cat.slug)}/">${esc(cat.nome)}</a>` : ''}</nav>`
      + `<h1>${esc(p.nome)}</h1><p>${esc(brl(p.preco_venda))}</p>${p.descricao ? `<p>${esc(p.descricao)}</p>` : ''}</main>`,
  }))
}

for (const c of categorias) {
  const doGrupo = produtos.filter((p) => p.category_id === c.id)
  grava(join('c', c.slug), pagina(modelo, {
    titulo: `${corta(c.nome, 50)} | ${NOME}`,
    descricao: corta(`${c.nome}: veja os produtos, monte seu pedido online e finalize com atendimento pelo WhatsApp.`, 158),
    caminho: `/c/${so(c.slug)}/`,
    corpo: `<main><nav><a href="/">${esc(NOME)}</a></nav><h1>${esc(c.nome)}</h1>${lista(doGrupo)}</main>`,
  }))
}

// sitemap com tudo o que é público e indexável
const hoje = new Date().toISOString().slice(0, 10)
const urls = ['/', '/rifinha/', ...categorias.map((c) => `/c/${so(c.slug)}/`), ...produtos.map((p) => `/p/${so(p.slug)}/`)]
writeFileSync(join(DIST, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`
  + urls.map((u) => `  <url><loc>${SITE}${u}</loc><lastmod>${hoje}</lastmod></url>`).join('\n') + '\n</urlset>\n')

console.log(`prerender: home + ${produtos.length} produtos + ${categorias.length} categorias + sitemap (${urls.length} URLs)`)
