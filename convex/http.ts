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

// CORS só no desenvolvimento local (chamada direta do navegador). Em produção (PROXY_SECRET definido) o site fala com o
// Convex pelo Worker no mesmo domínio, então nenhum site de terceiros precisa (nem pode) chamar estas rotas pelo navegador.
// Modo desenvolvimento: só vale com ELEVVA_DEV=1 (definido só no Convex de dev). Se PROXY_SECRET sumir da produção, o servidor
// RECUSA em vez de voltar a confiar em cabeçalhos que o visitante consegue forjar.
const modoDev = () => process.env.ELEVVA_DEV === '1'
const cors = (): Record<string, string> => process.env.PROXY_SECRET || !modoDev() ? {} : {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Max-Age': '86400',
}
const json = (dados: unknown, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { ...cors(), 'Content-Type': 'application/json' } })

/** Comparação em tempo constante (o segredo não vaza pelo tempo de resposta). */
function iguais(a: string, b: string) {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
/**
 * IP real de quem acessa. Em produção (PROXY_SECRET definido) só vale o IP que o Worker do site manda com o segredo:
 * o Worker lê o cf-connecting-ip do Cloudflare, que o visitante não consegue falsificar. Chamada direta a *.convex.site
 * (sem o segredo) devolve null e é recusada. Sem PROXY_SECRET (desenvolvimento local) mantém o comportamento antigo.
 */
export function ipDe(req: Request): string | null {
  const segredo = process.env.PROXY_SECRET
  if (segredo) {
    if (!iguais(req.headers.get('x-elevva-secret') ?? '', segredo)) return null
    return req.headers.get('x-elevva-ip')?.trim() || 'desconhecido'
  }
  if (!modoDev()) return null   // sem segredo e fora do modo dev: não aceita (falha fechada)
  return req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'desconhecido'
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

function rota(path: string, fn: (req: Request, corpo: any, ctx: Parameters<Parameters<typeof httpAction>[0]>[0], ip: string) => Promise<Response>) {
  http.route({ path, method: 'OPTIONS', handler: httpAction(async () => new Response(null, { status: 204, headers: cors() })) })
  http.route({
    path, method: 'POST',
    handler: httpAction(async (ctx, req) => {
      const ip = ipDe(req)
      if (ip === null) return json({ error: 'Acesso direto não permitido. Use o site.' }, 403)
      const tamanho = Number(req.headers.get('content-length') ?? 0)
      if (tamanho > 64 * 1024) return json({ error: 'Pedido grande demais' }, 413)
      let corpo: any
      try { corpo = await req.json() } catch { return json({ error: 'Pedido inválido' }, 400) }
      try { return await fn(req, corpo, ctx, ip) } catch (e) { return json({ error: mensagem(e) }, 400) }
    }),
  })
}

rota('/loja/pedido', async (_req, corpo, ctx, ip) => {
  const r = await ctx.runMutation(internal.loja.criarPedido, { pedido: corpo.pedido, ip: ip })
  return json(r)
})

rota('/loja/cliente', async (_req, corpo, ctx, ip) => {
  const r = await ctx.runMutation(internal.loja.consultarCliente, { telefone: String(corpo.telefone ?? ''), ip: ip })
  return json(r)
})

rota('/rifinha/reservar', async (_req, corpo, ctx, ip) => {
  const r = await ctx.runMutation(internal.rifinha.reservar, {
    numeros: Array.isArray(corpo.numeros) ? corpo.numeros : [], nome: String(corpo.nome ?? ''), telefone: String(corpo.telefone ?? ''), ip: ip })
  return json(r)
})

rota('/sorteio/inscrever', async (_req, corpo, ctx, ip) => {
  const r = await ctx.runMutation(internal.sorteio.inscrever, { nome: String(corpo.nome ?? ''), telefone: String(corpo.telefone ?? ''), ip: ip })
  return json(r)
})

rota('/loja/frete', async (_req, corpo, ctx, ip) => {
  // 40 cotações a cada 10 min por IP (protege a cota da SuperFrete)
  const ok = await ctx.runMutation(internal.loja.limite, { chave: 'frete:' + ip, limite: 40, janelaSeg: 600 })
  if (!ok) return json({ erro: 'limite', mensagem: 'Muitas consultas de frete. Aguarde alguns minutos.' }, 429)
  try {
    // endereço salvo: o site só manda o telefone; o CEP é resolvido aqui, sem nunca chegar ao navegador do visitante
    let cep = String(corpo.cep ?? '')
    const porTelefone = !cep && !!corpo.telefone
    if (porTelefone) {
      // consulta por telefone: mesmo limite da consulta de cliente (30 a cada 10 min por IP), e resposta sem localização
      if (!(await ctx.runMutation(internal.loja.limite, { chave: 'lookup:' + ip, limite: 30, janelaSeg: 600 }))) {
        return json({ erro: 'limite', mensagem: 'Muitas consultas. Aguarde alguns minutos.' }, 429)
      }
      cep = (await ctx.runQuery(internal.loja.cepSalvo, { telefone: String(corpo.telefone) })) ?? ''
      if (!cep) return json({ erro: 'cep_invalido', mensagem: 'Informe o CEP para calcular o frete.' }, 400)
    }
    const r = await ctx.runAction(internal.frete.cotar, { cep, items: Array.isArray(corpo.items) ? corpo.items : [] })
    if ('status' in r && 'erro' in r) return json({ erro: r.erro, mensagem: r.mensagem }, Number(r.status))
    // motoboy pela Uber: o visitante vê só o valor cobrado (sem o preço da Uber nem o id da cotação dela)
    if ((r as any).uber) {
      const u = (r as any).uber
      ;(r as any).uber = { valor: u.valor, prazo_min: u.prazo_min, expira_em: u.expira_em, provedor: u.provedor === 'teste' ? 'teste' : 'uber' }
    }
    if (porTelefone) {
      // só valor e prazo: sem distância, sem centro de envio e sem a lista de cotações (permitiriam triangular o CEP de alguém)
      const { centro: _c, distancia_km: _d, cotacoes: _l, ...resto } = r as Record<string, unknown>
      return json({ ...resto, centro: null, distancia_km: null })
    }
    return json(r)
  } catch (e) {
    await ctx.runMutation(internal.frete.registrarErro, { etapa: 'servidor', mensagem: String(e) }).catch(() => undefined)
    // nunca travar a venda: devolve "a combinar"
    return json({ quote_id: null, modalidade: 'a_combinar', motivo: 'Erro inesperado na cotação', centro: null, distancia_km: null, sedex: null })
  }
})

export default http
