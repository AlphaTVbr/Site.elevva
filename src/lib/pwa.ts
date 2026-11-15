import { useEffect } from 'react'

/**
 * Nas telas da equipe (/login e /painel) troca o manifest do PWA pelo do painel.
 * Assim, "Adicionar à tela inicial" a partir dessas telas cria o app "Elevva Painel",
 * que abre direto no painel — separado do app da loja.
 */
export function usePanelManifest() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    const title = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]')
    const prevHref = link?.getAttribute('href') ?? null
    const prevTitle = title?.content ?? null
    if (link) link.setAttribute('href', '/manifest-painel.webmanifest')
    if (title) title.content = 'Elevva Painel'
    const prevDocTitle = document.title
    document.title = 'Elevva Painel'
    return () => {
      if (link && prevHref) link.setAttribute('href', prevHref)
      if (title && prevTitle) title.content = prevTitle
      document.title = prevDocTitle
    }
  }, [])
}

export const isStandaloneApp = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true
