import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useEffect, useState, useCallback } from 'react'
import { api } from './api'
import type { CartLine, Category, Product, Profile, Reservation, Settings } from './types'

// ---------- carrinho ----------
interface CartState {
  lines: CartLine[]
  add: (id: string, qtd?: number, max?: number) => void
  set: (id: string, qtd: number) => void
  /** Oferta: o produto tem uma linha só; escolher a quantidade troca a linha (não soma). */
  escolher: (id: string, qtd: number) => void
  remove: (id: string) => void
  clear: () => void
}
export const useCart = create<CartState>()(
  persist(
    (set) => ({
      lines: [],
      add: (id, qtd = 1, max = 99) =>
        set((s) => {
          const cur = s.lines.find((l) => l.product_id === id)
          if (cur) return { lines: s.lines.map((l) => (l.product_id === id ? { ...l, qtd: Math.min(max, l.qtd + qtd) } : l)) }
          return { lines: [...s.lines, { product_id: id, qtd: Math.min(max, qtd) }] }
        }),
      set: (id, qtd) => set((s) => ({ lines: qtd <= 0 ? s.lines.filter((l) => l.product_id !== id) : s.lines.map((l) => (l.product_id === id ? { ...l, qtd } : l)) })),
      escolher: (id, qtd) =>
        set((s) => ({
          lines: s.lines.some((l) => l.product_id === id)
            ? s.lines.map((l) => (l.product_id === id ? { ...l, qtd } : l))
            : [...s.lines, { product_id: id, qtd }],
        })),
      remove: (id) => set((s) => ({ lines: s.lines.filter((l) => l.product_id !== id) })),
      clear: () => set({ lines: [] }),
    }),
    { name: 'nexus-cart' },
  ),
)

// ---------- catálogo ----------
interface CatalogState {
  loaded: boolean
  settings: Settings | null
  categories: Category[]
  products: Product[]
  reservations: Reservation[]
  error: string | null
  load: () => Promise<void>
}
export const useCatalog = create<CatalogState>((set) => ({
  loaded: false, settings: null, categories: [], products: [], reservations: [], error: null,
  load: async () => {
    try {
      // os textos do site chegam primeiro e já liberam o topo da tela inicial; o resto vem em paralelo
      const pSettings = api.getSettings()
      pSettings.then((settings) => set((st) => (st.loaded ? {} : { settings }))).catch(() => { /* o erro aparece pelo Promise.all */ })
      const [settings, categories, products, reservations] = await Promise.all([
        pSettings, api.listCategories(), api.listProducts(), api.listReservations(),
      ])
      set({ settings, categories, products, reservations, loaded: true, error: null })
      // carrinho guardado no navegador pode ter produto que não existe mais (ex.: id de antes da migração):
      // essas linhas saem já aqui, senão a cotação de frete as envia e o servidor recusa tudo
      if (products.length) {
        const ids = new Set(products.map((x: Product) => x.id))
        useCart.setState((c) => ({ lines: c.lines.filter((l) => ids.has(l.product_id)) }))
      }
    } catch (e: any) {
      set({ error: e.message ?? String(e), loaded: true })
    }
  },
}))

/** Situação de estoque de um produto para o cliente. */
export function stockState(p: Product, reservations: Reservation[]) {
  const r = reservations.find((x) => x.product_id === p.id)
  if (p.estoque > 0) return { kind: p.estoque <= 2 ? ('poucas' as const) : ('ok' as const), disponivel: p.estoque, reserva: r }
  if (r) return { kind: 'reservado' as const, disponivel: 0, reserva: r }
  return { kind: 'esgotado' as const, disponivel: 0, reserva: undefined }
}

// ---------- sessão da equipe ----------
export function useSession() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    setProfile(await api.currentProfile())
    setLoading(false)
  }, [])
  useEffect(() => {
    refresh()
    return api.onAuthChange(refresh)
  }, [refresh])
  return { profile, loading, refresh }
}
