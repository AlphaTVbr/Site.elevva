/**
 * Chave do IP de quem acessa, usada nos limites anti-abuso do Convex.
 * IPv4: o próprio endereço. IPv6: o prefixo /64, porque cada casa ou celular recebe um bloco /64 inteiro (2^64 endereços) e
 * trocar de endereço dentro dele é trivial: limitar por endereço completo não limitaria ninguém.
 */
export function chaveDeIp(ip: string): string {
  const s = ip.trim().toLowerCase().split('%')[0]   // tira o "zone id" (fe80::1%eth0)
  if (!s) return ''
  if (!s.includes(':')) return s   // IPv4
  const mapeado = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)   // IPv4 dentro de IPv6: vale o IPv4
  if (mapeado) return mapeado[1]
  const grupos = expandir(s)
  if (!grupos) return s   // formato estranho: usa como veio (o Cloudflare já valida o IP)
  return grupos.slice(0, 4).map((g) => g.padStart(4, '0')).join(':') + '::/64'
}

/** Expande um IPv6 (com "::" e/ou IPv4 no final) para 8 grupos hexadecimais; null se o formato não for válido. */
function expandir(s: string): string[] | null {
  let t = s
  const v4 = t.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number)
    if ([a, b, c, d].some((n) => n > 255)) return null
    t = t.slice(0, t.length - v4[0].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16)
  }
  const partes = t.split('::')
  if (partes.length > 2) return null
  const esq = partes[0] ? partes[0].split(':') : []
  const dir = partes.length === 2 && partes[1] ? partes[1].split(':') : []
  let todos: string[]
  if (partes.length === 1) todos = esq
  else {
    const falta = 8 - esq.length - dir.length
    if (falta < 1) return null   // "::" representa pelo menos um grupo
    todos = [...esq, ...Array<string>(falta).fill('0'), ...dir]
  }
  if (todos.length !== 8 || todos.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return todos
}
