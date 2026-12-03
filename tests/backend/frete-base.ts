/** Auxiliares dos testes de frete: "internet de mentira" (CEP, geocodificação, transportadoras) e centros de envio de exemplo. */
import { vi } from 'vitest'
import { haversineKm } from '../../convex/lib/regras'
import { novoBanco, semear, type Banco } from './base'

export type Fonte = 'viacep' | 'photon' | 'nominatim' | 'brasilapi' | 'superfrete' | 'melhorenvio' | 'uber-token' | 'uber'
export type Rota = (url: URL, corpo: any) => unknown
export type Chamada = { fonte: Fonte | 'outro'; url: URL; corpo: any }

/** Troca o `fetch` por respostas combinadas. Quem não tiver rota devolve 404. Devolve a lista do que foi chamado. */
export function internet(rotas: Partial<Record<Fonte, Rota>>) {
  const chamadas: Chamada[] = []
  vi.stubGlobal('fetch', vi.fn(async (entrada: string, init?: RequestInit) => {
    const url = new URL(entrada)
    const bruto = init?.body ? String(init.body) : undefined
    let corpo: any = bruto
    try { corpo = bruto ? JSON.parse(bruto) : undefined } catch { /* formulário (token da Uber) */ }
    const h = url.host
    const fonte: Chamada['fonte'] = h.startsWith('viacep') ? 'viacep' : h.startsWith('photon') ? 'photon' : h.startsWith('nominatim') ? 'nominatim'
      : h.startsWith('brasilapi') ? 'brasilapi' : h.includes('superfrete') ? 'superfrete' : h.includes('melhorenvio') ? 'melhorenvio'
      : h === 'auth.uber.com' ? 'uber-token' : h === 'api.uber.com' ? 'uber' : 'outro'
    chamadas.push({ fonte, url, corpo })
    const rota = fonte === 'outro' ? undefined : rotas[fonte]
    if (!rota) return new Response('{}', { status: 404 })
    const saida = rota(url, corpo)
    if (saida instanceof Response) return saida
    return new Response(JSON.stringify(saida), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return chamadas
}
export const so = (chamadas: Chamada[], fonte: Chamada['fonte']) => chamadas.filter((c) => c.fonte === fonte)

// pontos de referência (coordenadas reais aproximadas)
export const RJ = { lat: -22.9068, lng: -43.1729 }
export const SP = { lat: -23.5505, lng: -46.6333 }
export const BH = { lat: -19.9208, lng: -43.9378 }

/** CEP de destino -> o que o ViaCEP responde. */
export const VIACEP: Record<string, unknown> = {
  '20230010': { logradouro: 'Rua do Lavradio', bairro: 'Centro', localidade: 'Rio de Janeiro', uf: 'RJ', estado: 'Rio de Janeiro' },
  '30130010': { logradouro: 'Avenida Afonso Pena', bairro: 'Centro', localidade: 'Belo Horizonte', uf: 'MG', estado: 'Minas Gerais' },
  '99999999': { erro: true },
}
/** Geocodificação por texto: acha o ponto pela cidade citada na busca. */
export const photonPorCidade = (url: URL) => {
  const q = decodeURIComponent(url.searchParams.get('q') ?? '')
  const ponto = q.includes('Belo Horizonte') ? BH : q.includes('Rio de Janeiro') ? { lat: -22.9035, lng: -43.1800 } : null
  const estado = q.includes('Belo Horizonte') ? 'Minas Gerais' : 'Rio de Janeiro'
  return { features: ponto ? [{ geometry: { coordinates: [ponto.lng, ponto.lat] }, properties: { state: estado } }] : [] }
}
/** Rotas de CEP/geocodificação que funcionam para os dois CEPs de teste. */
export const geoOk = { viacep: (u: URL) => VIACEP[u.pathname.split('/')[2]] ?? { erro: true }, photon: photonPorCidade }

export const kmEsperado = (a: { lat: number; lng: number }, b: { lat: number; lng: number }, fator = 1.3) =>
  Math.round(haversineKm(a, b) * fator * 10) / 10

const agora = () => new Date().toISOString()
export const centro = (nome: string, cep: string, ponto: { lat: number; lng: number } | null, extra: Record<string, unknown> = {}) => ({
  nome, cep, logradouro: 'Rua A', numero: '1', complemento: null, bairro: 'Centro', cidade: nome, uf: 'RJ',
  lat: ponto?.lat ?? null, lng: ponto?.lng ?? null, geocodificado_em: null, geocode_fonte: null, ativo: true, ordem: 1,
  responsavel_id: null, substituta_id: null, raio_motoboy_km: 40, jadlog_painel: false, created_at: agora(), updated_at: agora(), ...extra,
})

/** Banco com 1 produto com medidas (300 g, 5x10x20 cm) e as configurações. `testePreco` liga o preço simulado (sem transportadora). */
export async function cenario(opcoes: { testePreco?: boolean; centros?: ReturnType<typeof centro>[]; semMedidas?: boolean } = {}) {
  const t: Banco = novoBanco()
  const { produto } = await semear(t, { estoque: 50 })
  if (!opcoes.semMedidas) await t.run((ctx) => ctx.db.patch(produto, { peso_g: 300, altura_cm: 5, largura_cm: 10, comprimento_cm: 20 }))
  const s = await t.run((ctx) => ctx.db.query('settings').first())
  await t.run((ctx) => ctx.db.patch(s!._id, { frete_preco_teste: !!opcoes.testePreco }))
  const ids: string[] = []
  for (const c of opcoes.centros ?? []) ids.push(await t.run((ctx) => ctx.db.insert('shipping_centers', c as never)) as string)
  return { t, produto: produto as string, centros: ids }
}
export const trocarConfig = async (t: Banco, campos: Record<string, unknown>) => {
  const s = await t.run((ctx) => ctx.db.query('settings').first())
  await t.run((ctx) => ctx.db.patch(s!._id, campos as never))
}
export const erros = (t: Banco) => t.run((ctx) => ctx.db.query('shipping_errors').collect())
