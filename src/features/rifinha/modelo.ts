import { brl } from '../../lib/format'
import type { RifinhaNumero } from '../../lib/api/rifinha'
import { MEDALHAS, RIFINHA, pad2 } from './config'

/** Texto pronto para colar no grupo, no mesmo modelo de sempre, com os nomes dos números já reservados. */
export function modeloGrupo(lista: RifinhaNumero[], premios: string[], total: number = RIFINHA.total, preco: number = RIFINHA.preco): string {
  const dono = new Map(lista.map((p) => [p.numero, p.nome]))
  const numeros = Array.from({ length: total }, (_, i) => `${pad2(i + 1)} - ${dono.get(i + 1) ?? ''}`.trimEnd())
  return [
    'ELEVVA PHARMA SHOP', '',
    '✨ RIFINHA! ✨', '',
    ...premios.flatMap((texto, i) => [`${MEDALHAS[i] ?? '🏅'} ${i + 1}º PRÊMIO: ${texto}`, '']),
    `🎟️ VALOR: ${brl(preco)} por número`, '',
    `🎟️ LISTA DA RIFINHA – ${total} NÚMEROS`, '',
    ...numeros, '',
    `📦 ${RIFINHA.frete}`,
  ].join('\n').replace(/ /g, ' ')
}

/** Resultado do sorteio, pronto para colar no grupo (só nomes e números, sem telefones). */
export function resultadoGrupo(resultado: (RifinhaNumero | null)[], premios: string[]): string {
  return [
    'ELEVVA PHARMA SHOP', '',
    '🏆 RESULTADO DA RIFINHA 🏆', '',
    ...premios.flatMap((texto, i) => {
      const g = resultado[i]
      return [`${MEDALHAS[i] ?? '🏅'} ${i + 1}º PRÊMIO: ${texto}`, g ? `🎟️ Número ${pad2(g.numero)} - ${g.nome}` : 'Sem ganhador', '']
    }),
    'Parabéns aos ganhadores e obrigado a todos por participar! 💜',
  ].join('\n')
}
