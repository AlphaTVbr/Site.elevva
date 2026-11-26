/** Documento do Convex → formato das telas: `_id` vira `id`; campos internos saem. */
export function saida<T extends { _id: string; _creationTime: number }>(d: T) {
  const { _id, _creationTime, legado_id, ...resto } = d as T & { legado_id?: string }
  void _creationTime; void legado_id
  return { id: _id as string, ...resto }
}
export const r2 = (n: number) => Math.round(n * 100) / 100
export const soDigitos = (t: string | null | undefined) => (t ?? '').replace(/\D/g, '')
