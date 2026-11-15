import type { Api } from './types'
import { createSupabaseApi } from './supabaseApi'
import { createDemoApi } from './demoApi'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

// As variáveis viram texto fixo no build: com elas preenchidas, o modo demonstração
// (dados de exemplo em memória) sai do pacote de produção.
const DEMO = !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY

export const api: Api = DEMO ? createDemoApi() : createSupabaseApi(url!, key!)
export const isDemo = DEMO
