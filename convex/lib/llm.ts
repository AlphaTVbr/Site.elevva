/**
 * Cliente do OpenRouter (formato OpenAI) para o PK Assistente, só com modelos GRATUITOS.
 *
 *  • Modelo principal: OPENROUTER_MODEL (padrão MODELO_PADRAO abaixo). É o único usado, a não ser que a lista de reserva
 *    OPENROUTER_MODELOS esteja definida (ids separados por vírgula, em ordem de preferência).
 *  • Reserva automática (só com OPENROUTER_MODELOS): os modelos gratuitos que aceitam ferramentas, lidos de /api/v1/models e
 *    guardados por 6 h (tabela ia_modelos).
 *  • Mensagem com imagem: só modelos que aceitam imagem.
 *  • Troca automática: cada chamada tenta até 4 modelos; limite (429), falta de crédito (402), erro do provedor (5xx),
 *    demora ou resposta vazia passam para o próximo. O último que funcionou é tentado primeiro da próxima vez.
 *
 * Chave: `npx convex env set OPENROUTER_API_KEY …` (openrouter.ai/keys).
 */
import { ConvexError } from 'convex/values'
import { internal } from '../_generated/api'

const BASE = 'https://openrouter.ai/api/v1'

/** ÚNICO ponto de configuração do modelo. Gratuito, da NVIDIA, 1M de contexto, feito para uso com ferramentas. */
export const MODELO_PADRAO = 'nvidia/nemotron-3.5-lightning:free'
// Reserva documentada, NÃO ativada por padrão: nvidia/nemotron-3-super-120b-a12b:free
// (só entra se a pessoa colocar esse id em OPENROUTER_MODELOS)

export const modeloPrincipal = (env = process.env.OPENROUTER_MODEL) => (env ?? '').trim() || MODELO_PADRAO
export const listaReserva = (env = process.env.OPENROUTER_MODELOS) => (env ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const CACHE_MS = 6 * 3600_000
const TENTATIVAS = 4
const TEMPO_MS = 45_000

export type Modelo = { id: string; imagem: boolean; contexto: number }
export type Msg =
  | { role: 'system' | 'user'; content: string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ChamadaFerramenta[] }
  | { role: 'tool'; tool_call_id: string; content: string }
export type ChamadaFerramenta = { id: string; type: 'function'; function: { name: string; arguments: string } }

/** Declaração no estilo antigo (type: 'OBJECT' | 'STRING'…) → JSON Schema (tipos em minúsculas). */
export function paraJsonSchema(s: any): any {
  if (Array.isArray(s)) return s.map(paraJsonSchema)
  if (!s || typeof s !== 'object') return s
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'type' && typeof v === 'string' ? v.toLowerCase() : paraJsonSchema(v)]))
}
export const ferramentasOpenAI = (decls: { name: string; description: string; parameters: unknown }[]) =>
  decls.map((d) => ({ type: 'function' as const, function: { name: d.name, description: d.description, parameters: paraJsonSchema(d.parameters) } }))

/** Da lista de /api/v1/models: só gratuitos que aceitam ferramentas. Maior contexto primeiro. */
export function modelosGratuitos(dados: any[]): Modelo[] {
  return (dados ?? [])
    .filter((m) => typeof m?.id === 'string'
      && (m.id.endsWith(':free') || (String(m.pricing?.prompt) === '0' && String(m.pricing?.completion) === '0'))
      && (m.supported_parameters ?? []).includes('tools'))
    .map((m) => ({ id: m.id, imagem: (m.architecture?.input_modalities ?? []).includes('image'), contexto: Number(m.context_length) || 0 }))
    .sort((a, b) => b.contexto - a.contexto)
}

function chave() {
  const k = process.env.OPENROUTER_API_KEY
  if (!k) throw new ConvexError('O PK Assistente ainda não foi configurado (falta a chave OPENROUTER_API_KEY no Convex).')
  return k
}
const cabecalhos = () => ({
  'content-type': 'application/json', authorization: `Bearer ${chave()}`,
  'HTTP-Referer': 'https://elevvapharma.shop', 'X-Title': 'Elevva PK Assistente',
})

async function comTempo(url: string, init: RequestInit) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), TEMPO_MS)
  try { return await fetch(url, { ...init, signal: ctl.signal }) } finally { clearTimeout(t) }
}

/** Modelos gratuitos (do cache de 6 h ou buscados agora). Se a busca falhar, usa o cache vencido. */
async function catalogo(ctx: any): Promise<{ lista: Modelo[]; ultimo_ok: string | null }> {
  const c: { lista: Modelo[]; ultimo_ok: string | null; atualizado_em: number } | null = await ctx.runQuery(internal.ia.modelosCache, {})
  if (c && Date.now() - c.atualizado_em < CACHE_MS && c.lista.length) return c
  try {
    const r = await comTempo(`${BASE}/models`, { headers: cabecalhos() })
    if (!r.ok) throw new Error(String(r.status))
    const lista = modelosGratuitos(((await r.json()) as any)?.data)
    if (!lista.length) throw new Error('vazia')
    await ctx.runMutation(internal.ia.salvarModelos, { lista })
    return { lista, ultimo_ok: c?.ultimo_ok ?? null }
  } catch (e) {
    if (e instanceof ConvexError) throw e
    if (c?.lista.length) return c
    throw new ConvexError('Não consegui consultar os modelos gratuitos do OpenRouter agora. Tente de novo em instantes.')
  }
}

/** Ordem das tentativas. Padrão: modelo principal. Com OPENROUTER_MODELOS: a lista na ordem dada (o preferido do turno vem antes). */
export function candidatos(cat: { lista: Modelo[]; ultimo_ok: string | null }, comImagem: boolean, preferido?: string | null, env = process.env.OPENROUTER_MODELOS) {
  const fixos = listaReserva(env)
  // padrão: só o modelo principal (ou o que já respondeu no turno); sem reserva
  if (!fixos.length) return [preferido || modeloPrincipal()]
  const info = new Map(cat.lista.map((m) => [m.id, m]))
  // na lista fixa, um modelo desconhecido do catálogo é aceito (o ADM escolheu); com imagem, só os que o catálogo diz aceitar
  const ids = fixos.filter((id) => !comImagem || (info.get(id)?.imagem ?? true))
  const frente = [preferido, cat.ultimo_ok].filter((x): x is string => !!x && ids.includes(x))
  return [...new Set([...frente, ...ids])]
}

/** Uma resposta do modelo, com troca automática entre os gratuitos. */
export async function chamar(ctx: any, o: { mensagens: Msg[]; ferramentas: ReturnType<typeof ferramentasOpenAI>; comImagem: boolean; preferido?: string | null }) {
  const cab = cabecalhos()
  // o catálogo só é consultado quando há reserva configurada
  const cat = listaReserva().length ? await catalogo(ctx) : { lista: [], ultimo_ok: null }
  const fila = candidatos(cat, o.comImagem, o.preferido)
  if (!fila.length) {
    throw new ConvexError(o.comImagem
      ? 'Nenhum modelo gratuito que lê imagens está disponível agora. Descreva o print em texto ou tente mais tarde.'
      : 'Nenhum modelo gratuito com ferramentas está disponível agora. Tente mais tarde.')
  }
  const falhas: number[] = []
  for (const modelo of fila.slice(0, TENTATIVAS)) {
    let r: Response
    try {
      r = await comTempo(`${BASE}/chat/completions`, {
        method: 'POST', headers: cab,
        body: JSON.stringify({ model: modelo, messages: o.mensagens, tools: o.ferramentas, tool_choice: 'auto', temperature: 0.2 }),
      })
    } catch { falhas.push(0); continue }
    if (r.status === 401) throw new ConvexError('A chave do OpenRouter (OPENROUTER_API_KEY) é inválida.')
    if (!r.ok) { falhas.push(r.status); continue }
    const j: any = await r.json().catch(() => null)
    const mensagem = j?.choices?.[0]?.message
    if (!mensagem || j?.error) { falhas.push(Number(j?.error?.code) || 0); continue }
    const usado = String(j.model ?? modelo)
    if (modelo !== cat.ultimo_ok) await ctx.runMutation(internal.ia.modeloOk, { id: modelo })
    return { mensagem: mensagem as { content: string | null; tool_calls?: ChamadaFerramenta[] }, modelo: usado }
  }
  if (falhas.length && falhas.every((s) => s === 429)) {
    throw new ConvexError('Limite gratuito do OpenRouter atingido por agora. Espere alguns minutos; se acontecer todo dia, adicione créditos no OpenRouter para ampliar o limite diário.')
  }
  throw new ConvexError('Os modelos gratuitos estão indisponíveis agora. Tente de novo em instantes.')
}
