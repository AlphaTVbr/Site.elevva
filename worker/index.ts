/**
 * Worker do site (Cloudflare). Só trata /api/*: repassa as rotas públicas para o Convex acrescentando o IP REAL de quem
 * acessa (cf-connecting-ip, que o Cloudflare define e o cliente não consegue falsificar) e um segredo compartilhado.
 * O Convex (convex/http.ts) só aceita o IP quando o segredo confere; chamadas diretas a *.convex.site são recusadas.
 * Todo o resto (arquivos do site) é servido direto pelos assets, sem passar por aqui (run_worker_first: ["/api/*"]).
 */
import { chaveDeIp } from './ip'

interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  CONVEX_SITE: string      // ex.: https://xxxx.convex.site (público, em wrangler.jsonc)
  PROXY_SECRET: string     // segredo compartilhado com o Convex (wrangler secret)
}

const LIMITE_CORPO = 64 * 1024   // 64 KB: pedidos reais são bem menores

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req)
    if (req.method !== 'POST') return new Response('Método não permitido', { status: 405 })
    if (!env.PROXY_SECRET || !env.CONVEX_SITE) return new Response('Servidor mal configurado', { status: 500 })

    const tamanho = Number(req.headers.get('content-length') ?? 0)
    if (tamanho > LIMITE_CORPO) return new Response('Pedido grande demais', { status: 413 })
    const corpo = await req.arrayBuffer()
    if (corpo.byteLength > LIMITE_CORPO) return new Response('Pedido grande demais', { status: 413 })

    // IPv6 agrupado pelo prefixo /64 (um único dono tem 2^64 endereços; sem isso os limites por IP não limitariam ninguém)
    const ip = chaveDeIp(req.headers.get('cf-connecting-ip') ?? '')
    const headers = new Headers()
    const tipo = req.headers.get('content-type'); if (tipo) headers.set('content-type', tipo)
    const auth = req.headers.get('authorization'); if (auth) headers.set('authorization', auth)   // equipe logada
    headers.set('x-elevva-ip', ip)
    headers.set('x-elevva-secret', env.PROXY_SECRET)

    const destino = env.CONVEX_SITE.replace(/\/$/, '') + url.pathname.slice('/api'.length) + url.search
    const r = await fetch(destino, { method: 'POST', headers, body: corpo })
    const saida = new Headers({ 'content-type': r.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' })
    return new Response(r.body, { status: r.status, headers: saida })
  },
}
