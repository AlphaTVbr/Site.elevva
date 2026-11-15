// Utilitário no padrão shadcn: junta classes do Tailwind ignorando valores vazios.
export function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ')
}
