/**
 * Rotas HTTP públicas do site. Existem porque só aqui o servidor enxerga o IP de quem acessa, usado no limite
 * anti-abuso (mesmos limites da v1). Se a pessoa da equipe estiver logada, o site manda o token e o limite não vale.
 *   POST /loja/pedido   { pedido }          → cria o pedido
 *   POST /loja/cliente  { telefone }        → cliente recorrente (endereço mascarado)
 *   POST /loja/frete    { cep, items }      → cotação (motoboy / Sedex / a combinar)
 */
import { httpRouter } from 'convex/server'
import { httpAction } from './_generated/server'
import { internal } from './_generated/api'

const http = httpRouter()

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Max-Age': '86400',
}
const json = (dados: unknown, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

/** IP real de quem acessa (Cloudflare → cf-connecting-ip; senão o primeiro do x-forwarded-for). */
export function ipDe(req: Request) {
  return req.headers.get('cf-connecting-ip')
    ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? req.headers.get('x-real-ip')
    ?? 'desconhecido'
}
/** Mensagem de erro de regra de negócio (sem o texto técnico que o Convex acrescenta). */
export function mensagem(e: unknown) {
  // erro de regra de negócio (ConvexError): a mensagem é o próprio dado
  const dado = (e as { data?: unknown })?.data
  if (typeof dado === 'string' && dado.trim()) return dado
  const m = String((e as Error)?.message ?? e)
  const limpo = m.replace(/^\[CONVEX [^\]]*\]\s*/, '').replace(/^\[Request ID: [^\]]*\]\s*/, '')
    .replace(/^(Uncaught )?Error:\s*/, '').split('\n')[0].replace(/\s+at .*$/, '')
  return limpo.trim() || 'Não foi possível concluir. Tente de novo.'
}

function rota(path: string, fn: (req: Request, corpo: any, ctx: Parameters<Parameters<typeof httpAction>[0]>[0]) => Promise<Response>) {
  http.route({ path, method: 'OPTIONS', handler: httpAction(async () => new Response(null, { status: 204, headers: CORS })) })
  http.route({
    path, method: 'POST',
    handler: httpAction(async (ctx, req) => {
      let corpo: any
      try { corpo = await req.json() } catch { return json({ error: 'Pedido inválido' }, 400) }
      try { return await fn(req, corpo, ctx) } catch (e) { return json({ error: mensagem(e) }, 400) }
    }),
  })
}

rota('/loja/pedido', async (req, corpo, ctx) => {
  const r = await ctx.runMutation(internal.loja.criarPedido, { pedido: corpo.pedido, ip: ipDe(req) })
  return json(r)
})

rota('/loja/cliente', async (req, corpo, ctx) => {
  const r = await ctx.runMutation(internal.loja.consultarCliente, { telefone: String(corpo.telefone ?? ''), ip: ipDe(req) })
  return json(r)
})

rota('/rifinha/reservar', async (req, corpo, ctx) => {
  const r = await ctx.runMutation(internal.rifinha.reservar, {
    numeros: Array.isArray(corpo.numeros) ? corpo.numeros : [], nome: String(corpo.nome ?? ''), telefone: String(corpo.telefone ?? ''), ip: ipDe(req) })
  return json(r)
})

rota('/sorteio/inscrever', async (req, corpo, ctx) => {
  const r = await ctx.runMutation(internal.sorteio.inscrever, { nome: String(corpo.nome ?? ''), telefone: String(corpo.telefone ?? ''), ip: ipDe(req) })
  return json(r)
})

rota('/loja/frete',async (req, corpo, ctx) => {
  // 40 cotações a cada 10 min por IP (protege a cota da SuperFrete)
  const ok = await ctx.runMutation(internal.loja.limite, { chave: 'frete:' + ipDe(req), limite: 40, janelaSeg: 600 })
  if (!ok) return json({ erro: 'limite', mensagem: 'Muitas consultas de frete. Aguarde alguns minutos.' }, 429)
  try {
    // endereço salvo: o site só manda o telefone; o CEP é resolvido aqui, sem nunca chegar ao navegador do visitante
    let cep = String(corpo.cep ?? '')
    if (!cep && corpo.telefone) {
      cep = (await ctx.runQuery(internal.loja.cepSalvo, { telefone: String(corpo.telefone) })) ?? ''
      if (!cep) return json({ erro: 'cep_invalido', mensagem: 'Não encontramos o endereço salvo. Informe o CEP.' }, 400)
    }
    const r = await ctx.runAction(internal.frete.cotar, { cep, items: Array.isArray(corpo.items) ? corpo.items : [] })
    if ('status' in r && 'erro' in r) return json({ erro: r.erro, mensagem: r.mensagem }, Number(r.status))
    return json(r)
  } catch (e) {
    await ctx.runMutation(internal.frete.registrarErro, { etapa: 'servidor', mensagem: String(e) }).catch(() => undefined)
    // nunca travar a venda: devolve "a combinar"
    return json({ quote_id: null, modalidade: 'a_combinar', motivo: 'Erro inesperado na cotação', centro: null, distancia_km: null, sedex: null })
  }
})

// ───────────── TEMPORÁRIO: recebe as tabelas da v1 (migração). Apagar depois da virada. ─────────────
http.route({
  path: '/migracao/receber', method: 'POST',
  handler: httpAction(async (ctx, req) => {
    const esperado = process.env.MIGRACAO_HASH
    if (!esperado) return json({ error: 'migração desligada' }, 404)
    let corpo: any
    try { corpo = await req.json() } catch { return json({ error: 'json inválido' }, 400) }
    const dig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(corpo?.chave ?? '')))
    const hash = Array.from(new Uint8Array(dig)).map((b) => b.toString(16).padStart(2, '0')).join('')
    if (hash !== esperado) return json({ error: 'acesso negado' }, 403)
    const n = await ctx.runMutation(internal.migracao.receber, { tabela: String(corpo.tabela), linhas: corpo.linhas })
    return json({ ok: true, tabela: corpo.tabela, linhas: n })
  }),
})

export default http
