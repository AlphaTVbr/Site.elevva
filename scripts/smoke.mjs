/**
 * Teste de fumaça do site em PRODUÇÃO (só leitura; nada é gravado). Uso: `npm run smoke` (ou SITE=https://... node scripts/smoke.mjs).
 * Confere o que importa para vender: home e páginas de produto no ar, sitemap, redirecionamentos, a rota /api (que passa pelo
 * Worker até o Convex) e que o acesso direto ao Convex continua FECHADO. Sai com código 1 se algo falhar.
 */
const SITE = (process.env.SITE ?? 'https://elevvapharma.shop').replace(/\/$/, '')
const CONVEX_SITE = process.env.CONVEX_SITE ?? 'https://accomplished-echidna-224.convex.site'

const falhas = []
const ok = (nome, cond, detalhe = '') => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} | ${nome}${detalhe ? ' | ' + detalhe : ''}`)
  if (!cond) falhas.push(nome)
}

async function req(url, opts = {}, tentativas = 2) {
  for (let i = 1; ; i++) {
    try { return await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...opts }) }
    catch (e) { if (i >= tentativas) throw e; await new Promise((r) => setTimeout(r, 2000)) }
  }
}
const seguro = async (nome, fn) => { try { await fn() } catch (e) { ok(nome, false, String(e?.message ?? e)) } }

await seguro('home no ar', async () => {
  const r = await req(SITE + '/'); const t = await r.text()
  ok('home responde 200', r.status === 200, String(r.status))
  ok('home tem título e conteúdo pré-renderizado', /<title>[^<]*Elevva[^<]*<\/title>/.test(t) && /<h1>/.test(t))
})

await seguro('redirecionamentos', async () => {
  const http = await req(SITE.replace('https://', 'http://') + '/')
  ok('http redireciona para https', [301, 302, 307, 308].includes(http.status) && (http.headers.get('location') ?? '').startsWith('https://'), String(http.status))
  const www = await req(SITE.replace('https://', 'https://www.') + '/')
  ok('www redireciona para o domínio principal', [301, 302, 307, 308].includes(www.status) && (www.headers.get('location') ?? '').startsWith(SITE), `${www.status} ${www.headers.get('location') ?? ''}`)
})

let produto = null
await seguro('sitemap', async () => {
  const r = await req(SITE + '/sitemap.xml'); const t = await r.text()
  const urls = [...t.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  ok('sitemap responde 200', r.status === 200, String(r.status))
  ok('sitemap lista produtos e categorias (10 ou mais URLs)', urls.length >= 10, `${urls.length} URLs`)
  produto = urls.find((u) => u.includes('/p/')) ?? null
})
await seguro('robots', async () => {
  const r = await req(SITE + '/robots.txt'); const t = await r.text()
  ok('robots.txt aponta o sitemap e bloqueia o painel', r.status === 200 && /Sitemap:/i.test(t) && /Disallow: \/painel/.test(t))
})

await seguro('página de produto', async () => {
  if (!produto) return ok('página de produto: há um produto no sitemap', false)
  const r = await req(produto); const t = await r.text()
  ok('produto responde 200', r.status === 200, `${r.status} ${produto}`)
  ok('produto tem canonical e título próprios', t.includes(`<link rel="canonical" href="${produto}"`) && /<h1>[^<]+<\/h1>/.test(t))
})

await seguro('painel', async () => {
  const r = await req(SITE + '/painel')
  ok('painel abre (200)', r.status === 200, String(r.status))
})

await seguro('/api', async () => {
  // nome inválido: o servidor responde sem gravar nada (prova que Worker + Convex estão vivos)
  const r = await req(SITE + '/api/sorteio/inscrever', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nome: 'x', telefone: '1' }) })
  const j = await r.json().catch(() => ({}))
  ok('/api chega ao Convex (responde nome_invalido)', r.status === 200 && j.erro === 'nome_invalido', `${r.status} ${JSON.stringify(j).slice(0, 80)}`)
})

await seguro('acesso direto ao Convex fechado', async () => {
  const r = await req(CONVEX_SITE + '/sorteio/inscrever', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  ok('acesso direto ao Convex recusado (403)', r.status === 403, String(r.status))
})

console.log(falhas.length ? `\n${falhas.length} verificação(ões) falharam: ${falhas.join('; ')}` : '\nTudo certo.')
process.exitCode = falhas.length ? 1 : 0   // (sem process.exit: no Windows ele derruba o Node com conexões ainda abertas)
