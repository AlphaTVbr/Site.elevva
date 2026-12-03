/** Número inteiro em [0, max) sem viés, usando o gerador seguro do navegador. */
export function aleatorio(max: number) {
  const buf = new Uint32Array(1)
  const limite = Math.floor(0x100000000 / max) * max
  do { crypto.getRandomValues(buf) } while (buf[0] >= limite)
  return buf[0] % max
}

/** Sorteia n itens diferentes (embaralhamento de Fisher-Yates). */
export function sortear<T>(lista: T[], n: number): T[] {
  const a = [...lista]
  for (let i = a.length - 1; i > 0; i--) {
    const j = aleatorio(i + 1);
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, n)
}

export const reduzMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
