import { digits } from './format'

export interface ViaCep { cep: string; logradouro: string; bairro: string; localidade: string; uf: string; erro?: boolean }

export async function fetchViaCep(cep: string): Promise<ViaCep | null> {
  const d = digits(cep)
  if (d.length !== 8) return null
  try {
    const r = await fetch(`https://viacep.com.br/ws/${d}/json/`)
    if (r.ok) {
      const j = await r.json()
      return j.erro ? null : j
    }
  } catch { /* ViaCEP fora do ar: tenta a BrasilAPI */ }
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cep/v1/${d}`)
    if (!r.ok) return null
    const j = await r.json()
    return { cep: j.cep, logradouro: j.street ?? '', bairro: j.neighborhood ?? '', localidade: j.city ?? '', uf: j.state ?? '' }
  } catch {
    return null
  }
}

/** Coordenadas do CEP: BrasilAPI v2 e, se não vier, OpenStreetMap (Nominatim). */
export async function cepCoords(cep: string, fallback?: { logradouro?: string; cidade?: string; uf?: string }) {
  const d = digits(cep)
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cep/v2/${d}`)
    if (r.ok) {
      const j = await r.json()
      const c = j?.location?.coordinates
      if (c?.latitude && c?.longitude) return { lat: Number(c.latitude), lng: Number(c.longitude) }
    }
  } catch { /* segue */ }
  try {
    const q = fallback?.cidade
      ? `street=${encodeURIComponent(fallback.logradouro ?? '')}&city=${encodeURIComponent(fallback.cidade)}&state=${encodeURIComponent(fallback.uf ?? '')}`
      : `postalcode=${d.slice(0, 5)}-${d.slice(5)}`
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&country=Brazil&${q}`)
    const j = await r.json()
    if (j?.[0]) return { lat: Number(j[0].lat), lng: Number(j[0].lon) }
  } catch { /* segue */ }
  return null
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// A decisão motoboy × Sedex agora é feita no servidor (Edge Function "shipping-quote"), com os centros de envio.
