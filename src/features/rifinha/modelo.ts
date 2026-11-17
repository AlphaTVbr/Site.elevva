import { brl } from '../../lib/format'
import type { RifinhaNumero } from '../../lib/api/rifinha'
import { MEDALHAS, RIFINHA, pad2 } from './config'

/** Texto pronto para colar no grupo, no mesmo modelo de sempre, com os nomes dos números já reservados. */
export function modeloGrupo(lista: RifinhaNumero[], premios: string[]): string {
  const dono = new Map(lista.map((p) => [p.numero, p.nome]))
  const numeros = Array.from({ length: RIFINHA.total }, (_, i) => `${pad2(i + 1)} - ${dono.get(i + 1) ?? ''}`.trimEnd())
  return [
    'ELEVVA PHARMA SHOP', '',
    '✨ RIFINHA! ✨', '',
    ...premios.flatMap((texto, i) => [`${MEDALHAS[i] ?? '🏅'} ${i + 1}º PRÊMIO: ${texto}`, '']),
    `🎟️ VALOR: ${brl(RIFINHA.preco)} por número`, '',
    `🎟️ LISTA DA RIFINHA – ${RIFINHA.total} NÚMEROS`, '',
    ...numeros, '',
    `📦 ${RIFINHA.frete}`,
  ].join('\n').replace(/ /g, ' ')
}
