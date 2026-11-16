import { useEffect } from 'react'

/** Título da aba próprio da página + "noindex" (a lista misteriosa não deve aparecer em buscadores). Restaura ao sair. */
export function usePagina(titulo: string) {
  useEffect(() => {
    const antes = document.title
    document.title = titulo
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => { document.title = antes; meta.remove() }
  }, [titulo])
}
