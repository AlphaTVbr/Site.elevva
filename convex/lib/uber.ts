/**
 * Uber Direct (API de entregas da Uber): só COTAÇÃO do motoboy, nunca chama o entregador.
 *  • Token: client_credentials (scope eats.deliveries). Vale ~30 dias; quem chama guarda em cache (tabela api_tokens).
 *  • Cotação: POST /v1/customers/{customer_id}/delivery_quotes → fee (centavos), duration (min), expires (~15 min).
 * O valor cobrado do cliente é o preço da Uber + a margem de segurança (%), arredondado para cima ao R$ 0,50,
 * porque o preço da Uber muda o tempo todo (horário, chuva, demanda).
 *
 * Variáveis de ambiente (só no Convex, nunca no git): UBER_CLIENT_ID, UBER_CLIENT_SECRET, UBER_CUSTOMER_ID.
 */
import { cent } from './regras'

export const UBER_TOKEN_URL = 'https://auth.uber.com/oauth/v2/token'
export const UBER_API = 'https://api.uber.com/v1'
/** Validade da cotação quando a Uber não diz (e a do preço simulado). */
export const UBER_VALIDADE_MIN = 15

export type Endereco = { logradouro?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null; cep: string }
export type PontoUber = Endereco & { lat: number; lng: number }
/** Preço do motoboy pela Uber: `valor` é o cobrado (com margem); `valor_uber` é o preço da Uber, que o cliente não vê. */
export type PrecoUber = { valor: number; valor_uber: number; prazo_min: number; expira_em: string; provedor: 'uber' | 'teste'; uber_quote_id: string | null }

export const uberConfigurada = () => !!(process.env.UBER_CLIENT_ID && process.env.UBER_CLIENT_SECRET && process.env.UBER_CUSTOMER_ID)

/** Preço da Uber + margem (%), arredondado para cima ao R$ 0,50. Ex.: R$ 20,00 com 15 % → R$ 23,00. */
export function valorComMargem(valorUber: number, margemPct: number) {
  const bruto = cent(valorUber * (1 + Math.max(0, margemPct) / 100))
  return Math.ceil(bruto * 2 - 1e-9) / 2
}

/** Preço simulado (modo de teste, sem chamar a Uber): R$ 8 + R$ 2/km, 20 min + 3 min/km. */
export function uberDeTeste(km: number, margemPct: number, agoraMs = Date.now()): PrecoUber {
  const valor_uber = cent(8 + km * 2)
  return { valor: valorComMargem(valor_uber, margemPct), valor_uber, prazo_min: Math.round(20 + km * 3),
    expira_em: new Date(agoraMs + UBER_VALIDADE_MIN * 60_000).toISOString(), provedor: 'teste', uber_quote_id: null }
}

/** Endereço no formato que a Uber pede (um JSON em texto). */
export function enderecoUber(e: Endereco) {
  const rua = [e.logradouro, e.numero].filter(Boolean).join(', ')
  return JSON.stringify({
    street_address: [rua || e.bairro || e.cep, ...(rua && e.bairro ? [e.bairro] : [])],
    city: e.cidade ?? '', state: e.uf ?? '', zip_code: e.cep, country: 'BR',
  })
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** Pede um token novo. Devolve o token e quando ele vence. */
export async function pedirToken(f: Fetch): Promise<{ token: string; expira_em: string }> {
  const corpo = new URLSearchParams({
    client_id: process.env.UBER_CLIENT_ID ?? '', client_secret: process.env.UBER_CLIENT_SECRET ?? '',
    grant_type: 'client_credentials', scope: 'eats.deliveries',
  })
  const r = await f(UBER_TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: corpo.toString() })
  const bruto = await r.text()
  if (!r.ok) throw new Error(`Uber (token) ${r.status}: ${bruto.slice(0, 200)}`)
  const j = JSON.parse(bruto)
  if (!j?.access_token) throw new Error('Uber (token) sem access_token')
  const seg = Number(j.expires_in) > 0 ? Number(j.expires_in) : 86400
  return { token: String(j.access_token), expira_em: new Date(Date.now() + seg * 1000).toISOString() }
}

/** Cotação da Uber de `coleta` até `entrega`. Lança erro (com a mensagem da Uber) quando não dá para cotar. */
export async function cotarUber(f: Fetch, token: string, coleta: PontoUber, entrega: PontoUber, margemPct: number): Promise<PrecoUber> {
  const r = await f(`${UBER_API}/customers/${encodeURIComponent(process.env.UBER_CUSTOMER_ID ?? '')}/delivery_quotes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      pickup_address: enderecoUber(coleta), pickup_latitude: coleta.lat, pickup_longitude: coleta.lng,
      dropoff_address: enderecoUber(entrega), dropoff_latitude: entrega.lat, dropoff_longitude: entrega.lng,
    }),
  })
  const bruto = await r.text()
  if (!r.ok) {
    let msg = bruto.slice(0, 200)
    try { const j = JSON.parse(bruto); msg = [j.code, j.message].filter(Boolean).join(': ') || msg } catch { /* texto */ }
    throw new Error(`Uber ${r.status}: ${msg}`)
  }
  const j = JSON.parse(bruto)
  const fee = Number(j?.fee)
  if (!(fee > 0)) throw new Error('Uber sem preço para este trecho')
  const valor_uber = cent(fee / 100)
  const expira = Date.parse(j.expires ?? '')
  return {
    valor: valorComMargem(valor_uber, margemPct), valor_uber, prazo_min: Math.round(Number(j.duration) || 0),
    expira_em: new Date(Number.isFinite(expira) ? expira : Date.now() + UBER_VALIDADE_MIN * 60_000).toISOString(),
    provedor: 'uber', uber_quote_id: j.id ? String(j.id) : null,
  }
}
