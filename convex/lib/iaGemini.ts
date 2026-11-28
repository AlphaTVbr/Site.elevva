/**
 * PK Assistente: cliente do Gemini. Troca de modelo (principal → reserva), tempo máximo por modelo, tentativas
 * e mensagens de erro para o ADM. Nunca registra o conteúdo da conversa (só código e mensagem do Google).
 */
import { ConvexError } from 'convex/values'

export function base64(buf: ArrayBuffer) {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Modelo do Gemini: GEMINI_MODEL no Convex, ou o padrão. */
/**
 * Modelo do Gemini: GEMINI_MODEL no Convex, ou o padrão. O padrão é o apelido `gemini-flash-lite-latest` (Flash-Lite atual,
 * mantido pelo Google): em produção ele responde em poucos segundos, enquanto o Flash completo vinha estourando 30 s por
 * sobrecarga. Por ser apelido, a aposentadoria de uma versão não derruba o assistente.
 */
export const MODELO_PADRAO = 'gemini-flash-lite-latest'
export const modeloGemini = () => (process.env.GEMINI_MODEL ?? '').trim() || MODELO_PADRAO

/**
 * Raciocínio interno do modelo (Gemini 3.x vem com ele ligado e fica lento). Padrão `low`: respostas rápidas, suficiente
 * para consultas e para montar prévias, já que as contas de preço são feitas no servidor. GEMINI_THINKING muda o nível
 * (low, medium, high) e `off` não manda o parâmetro (usa o padrão do modelo).
 */
export function geracao() {
  const nivel = (process.env.GEMINI_THINKING ?? '').trim().toLowerCase() || 'low'
  return { temperature: 0.2, ...(nivel === 'off' ? {} : { thinkingConfig: { thinkingLevel: nivel } }) }
}

/**
 * Modelo reserva: usado quando o principal está sobrecarregado (5xx), demora demais, estoura o limite (429) ou não existe
 * mais (404). Padrão `gemini-flash-latest` (apelido do Google para o Flash completo atual: mais capaz, porém mais disputado).
 * GEMINI_MODEL_RESERVA troca o reserva; `off` desliga.
 */
const RESERVA_PADRAO = 'gemini-flash-latest'
function modelos(): string[] {
  const principal = modeloGemini()
  const r = (process.env.GEMINI_MODEL_RESERVA ?? '').trim()
  const reserva = r.toLowerCase() === 'off' ? null : r || RESERVA_PADRAO
  return reserva && reserva !== principal ? [principal, reserva] : [principal]
}
/** Espera máxima por modelo: passou disso, tenta o reserva (antes eram 60 s parados num modelo só). */
const TEMPO_MODELO_MS = 30_000
/** Falhas em que vale tentar o modelo reserva. */
const TROCA = new Set([404, 429, 500, 502, 503, 504])

export async function gemini(body: any): Promise<any> {
  const chave = process.env.GEMINI_API_KEY
  if (!chave) throw new ConvexError('O PK Assistente ainda não foi configurado (falta a chave GEMINI_API_KEY no Convex).')
  const lista = modelos()
  const falhas: number[] = []   // código de cada modelo que falhou (0 = demorou demais)
  for (const modelo of lista) {
    let corpo = body
    for (;;) {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), TEMPO_MODELO_MS)
      let r: Response
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(corpo), signal: ctl.signal,
        })
      } catch {
        console.error(`PK Assistente: Gemini não respondeu em ${TEMPO_MODELO_MS / 1000} s (modelo ${modelo})`)
        falhas.push(0)
        break
      } finally { clearTimeout(timer) }
      if (r.ok) {
        if (falhas.length) console.warn(`PK Assistente: respondido pelo modelo reserva ${modelo}`)
        const j: any = await r.json()
        return { ...j, modelVersion: j?.modelVersion ?? modelo }   // o rodapé mostra quem respondeu de fato
      }
      // registro para diagnóstico (log do Convex): só o código e a mensagem do Google, NUNCA o conteúdo da conversa
      const j: any = await r.json().catch(() => ({}))
      const detalhe = String(j?.error?.message ?? '').slice(0, 300)
      // modelo que não aceita o nível de raciocínio pedido: repete no mesmo modelo sem ele
      if (r.status === 400 && corpo?.generationConfig?.thinkingConfig && /thinking/i.test(detalhe)) {
        console.warn(`PK Assistente: modelo ${modelo} recusou thinkingConfig; seguindo sem ele`)
        const { thinkingConfig, ...resto } = corpo.generationConfig
        void thinkingConfig
        corpo = { ...corpo, generationConfig: resto }
        continue
      }
      console.error(`PK Assistente: Gemini respondeu ${r.status} (modelo ${modelo})${detalhe ? ': ' + detalhe : ''}`)
      if (TROCA.has(r.status)) { falhas.push(r.status); break }   // tenta o próximo modelo
      // erro do pedido ou da chave: trocar de modelo não resolve
      if ((r.status === 400 || r.status === 401 || r.status === 403) && /API key|permission|unauthenticated/i.test(detalhe)) {
        throw new ConvexError('A chave do Gemini (GEMINI_API_KEY) é inválida ou sem permissão.')
      }
      throw new ConvexError('O PK Assistente não conseguiu atender esse pedido. Tente escrever de outro jeito.')
    }
  }
  // todos os modelos falharam
  if (falhas.every((s) => s === 429)) throw new ConvexError('O PK Assistente atingiu o limite de uso por agora. Espere alguns minutos e tente de novo.')
  if (falhas.every((s) => s === 404)) {
    throw new ConvexError('O modelo do Gemini configurado não existe mais. Apague a variável GEMINI_MODEL no Convex (para usar o padrão) ou troque por um modelo atual.')
  }
  if (falhas.every((s) => s === 0)) throw new ConvexError('O PK Assistente demorou para responder. Tente de novo.')
  throw new ConvexError('O PK Assistente está indisponível agora. Tente de novo em instantes.')
}
