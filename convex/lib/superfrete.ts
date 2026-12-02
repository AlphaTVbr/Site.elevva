/**
 * SuperFrete: o pacote que a transportadora recebe e a chamada à API. Usado pela cotação (convex/frete.ts) e pela
 * etiqueta (convex/etiqueta.ts). Variáveis no Convex: SUPERFRETE_TOKEN, SUPERFRETE_USER_AGENT (opcional) e, para o
 * sandbox, SUPERFRETE_SANDBOX (cotação e etiqueta), SUPERFRETE_ETIQUETA_SANDBOX (só etiqueta) e SUPERFRETE_SANDBOX_TOKEN.
 */
import { ConvexError } from 'convex/values'

/** Volume como a transportadora pede (medidas em cm, peso em kg). */
export type Pacote = { quantity: number; height: number; width: number; length: number; weight: number }
type Medidas = { peso_g?: number | null; altura_cm?: number | null; largura_cm?: number | null; comprimento_cm?: number | null }

/** Ids dos serviços no SuperFrete. */
export const SERVICO_ID = { Sedex: 2, Jadlog: 3 } as const
export type Servico = keyof typeof SERVICO_ID

/** Sem peso e as três medidas não dá para cotar nem gerar etiqueta. */
export const temMedidas = (p: Medidas) =>
  Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0
export const pacoteDe = (p: Medidas, quantity: number): Pacote =>
  ({ quantity, height: Number(p.altura_cm), width: Number(p.largura_cm), length: Number(p.comprimento_cm), weight: Number(p.peso_g) / 1000 })
/** Pacote padrão das configurações (quando o pedido usa uma caixa fixa em vez das medidas dos produtos). */
export const pacotePadrao = (s: { pacote_peso_g: number; pacote_altura_cm: number; pacote_largura_cm: number; pacote_comprimento_cm: number }) =>
  pacoteDe({ peso_g: s.pacote_peso_g, altura_cm: s.pacote_altura_cm, largura_cm: s.pacote_largura_cm, comprimento_cm: s.pacote_comprimento_cm }, 1)

/** Uso da API: a etiqueta tem um sandbox próprio (com token próprio); a cotação usa o token de sempre. */
export type Uso = 'cotacao' | 'etiqueta'
export const emSandbox = (uso: Uso) =>
  process.env.SUPERFRETE_SANDBOX === 'true' || (uso === 'etiqueta' && process.env.SUPERFRETE_ETIQUETA_SANDBOX === 'true')

/** Chamada à API do SuperFrete. Erro HTTP vira ConvexError "SuperFrete <status>: <mensagem>". */
export async function superfrete(uso: Uso, path: string, init: { method?: string; body?: unknown; timeoutMs: number }): Promise<any> {
  const sandbox = emSandbox(uso)
  const token = sandbox && uso === 'etiqueta' ? process.env.SUPERFRETE_SANDBOX_TOKEN : process.env.SUPERFRETE_TOKEN
  if (!token) throw new ConvexError(sandbox && uso === 'etiqueta' ? 'Token do sandbox do SuperFrete (SUPERFRETE_SANDBOX_TOKEN) não configurado' : 'SUPERFRETE_TOKEN não configurado')
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), init.timeoutMs)
  try {
    const r = await fetch(`${sandbox ? 'https://sandbox.superfrete.com' : 'https://api.superfrete.com'}${path}`, {
      method: init.method ?? 'POST', signal: ctrl.signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': process.env.SUPERFRETE_USER_AGENT ?? 'Elevva Pharma Shop' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
    const text = await r.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = { raw: text } }
    if (!r.ok) {
      const msg = data?.message ?? data?.error ?? data?.errors ?? text
      throw new ConvexError(`SuperFrete ${r.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 400))
    }
    return data
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw new ConvexError(`tempo esgotado (${init.timeoutMs / 1000}s)`)
    throw e
  } finally { clearTimeout(t) }
}

/** Cálculo de frete de um trecho: as opções válidas (sem erro e com preço) dos serviços pedidos. */
export async function calcular(uso: Uso, de: string, para: string, servicos: Servico[], produtos: Pacote[], timeoutMs: number): Promise<any[]> {
  const lista = await superfrete(uso, '/api/v0/calculator', { timeoutMs, body: {
    from: { postal_code: de }, to: { postal_code: para }, services: servicos.map((s) => SERVICO_ID[s]).join(','),
    options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false }, products: produtos,
  } })
  return (Array.isArray(lista) ? lista : []).filter((o: any) => !o.has_error && !o.error && Number(o.price) > 0)
}
