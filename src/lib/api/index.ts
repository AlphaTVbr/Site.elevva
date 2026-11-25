import type { Api } from './types'
import { createConvexApi } from './convexApi'
import { createSupabaseApi } from './supabaseApi'
import { createDemoApi } from './demoApi'

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined
const convexSite = import.meta.env.VITE_CONVEX_SITE_URL as string | undefined
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

// As variáveis viram texto fixo no build: só o servidor configurado entra no pacote de produção.
// Ordem: Convex (v2) → Supabase (v1, até a troca) → modo demonstração (dados de exemplo no navegador).
const CONVEX = !!import.meta.env.VITE_CONVEX_URL && !!import.meta.env.VITE_CONVEX_SITE_URL
const DEMO = !CONVEX && (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY)

export const api: Api = CONVEX ? createConvexApi(convexUrl!, convexSite!) : DEMO ? createDemoApi() : createSupabaseApi(url!, key!)
export const isDemo = DEMO
