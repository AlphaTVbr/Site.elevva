import type { Api } from './types'
import { createConvexApi } from './convexApi'
import { createDemoApi } from './demoApi'

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined
const convexSite = import.meta.env.VITE_CONVEX_SITE_URL as string | undefined

// As variáveis viram texto fixo no build. Com o Convex configurado o site usa o servidor real; sem ele, o modo
// demonstração (dados de exemplo só no navegador, usado nos testes). Em produção o build exige as duas variáveis.
const CONVEX = !!convexUrl && !!convexSite
if (import.meta.env.PROD && !CONVEX && !import.meta.env.VITE_DEMO) throw new Error('Build de produção sem VITE_CONVEX_URL / VITE_CONVEX_SITE_URL')
const DEMO = !CONVEX

export const api: Api = CONVEX ? createConvexApi(convexUrl!, convexSite!) : createDemoApi()
export const isDemo = DEMO
