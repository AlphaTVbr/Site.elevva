/**
 * Ciclo de vida do pedido: situações, transições, rótulos e contas. Regras puras (sem banco), usadas pelo servidor,
 * pelo PK Assistente, pelas telas e pelo modo demonstração. Mudar uma regra aqui muda em todos.
 */
import type { Infer } from 'convex/values'
import type { vChannel, vDelivery, vPay, vRole, vStatus } from '../schema'
import { cent } from './regras'

export type Status = Infer<typeof vStatus>
export type FormaPagamento = Infer<typeof vPay>
export type Entrega = Infer<typeof vDelivery>
export type Canal = Infer<typeof vChannel>
export type Papel = Infer<typeof vRole>

export const ROTULO_STATUS: Record<Status, string> = {
  recebido: 'Pedido recebido', aguardando_atendimento: 'Aguardando atendimento', em_atendimento: 'Em atendimento',
  aguardando_pagamento: 'Aguardando pagamento', pago: 'Pago', aguardando_entrega: 'Aguardando combinar entrega',
  em_entrega: 'Em entrega', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado', reserva_expirada: 'Reserva expirada',
}
export const ROTULO_PAGAMENTO: Record<FormaPagamento, string> = { pix: 'Pix', credito: 'Cartão de crédito' }
export const ROTULO_ENTREGA: Record<Entrega, string> = { motoboy: 'Motoboy', sedex: 'Sedex', a_combinar: 'Frete a definir' }
export const ROTULO_CANAL: Record<Canal, string> = { site: 'Site', link: 'Link do vendedor', vendedor: 'Lançado no painel' }

/** Reservam estoque e podem vencer. */
export const STATUS_ABERTOS = ['recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento'] as const satisfies readonly Status[]
/** Contam como venda (relatórios, caixa, metas). */
export const STATUS_PAGOS = ['pago', 'aguardando_entrega', 'em_entrega', 'enviado', 'entregue'] as const satisfies readonly Status[]
/** Pagos e ainda não liberados para envio: dá para gerar etiqueta e liberar o envio. */
export const STATUS_A_ENVIAR = ['pago', 'aguardando_entrega'] as const satisfies readonly Status[]
/** Envio liberado: só muda pelo botão "Liberar envio". */
export const STATUS_DE_ENVIO = ['em_entrega', 'enviado'] as const satisfies readonly Status[]
/** Nada mais acontece com o pedido. */
export const STATUS_ENCERRADOS = ['entregue', 'cancelado', 'reserva_expirada'] as const satisfies readonly Status[]
/** O pedido não aconteceu (não conta como pedido do dia nem no atendimento). */
export const STATUS_DESFEITOS = ['cancelado', 'reserva_expirada'] as const satisfies readonly Status[]
/** Desconto só antes de alguém registrar o pagamento. */
export const STATUS_COM_DESCONTO = ['recebido', 'aguardando_pagamento'] as const satisfies readonly Status[]

const em = (grupo: readonly Status[]) => (s: Status | string) => (grupo as readonly string[]).includes(s)
export const estaAberto = em(STATUS_ABERTOS)
export const estaPago = em(STATUS_PAGOS)
export const estaAEnviar = em(STATUS_A_ENVIAR)
export const estaEncerrado = em(STATUS_ENCERRADOS)
export const estaDesfeito = em(STATUS_DESFEITOS)
/** Ainda dá para escolher ou trocar o centro de envio. */
export const podeTrocarCentro = (s: Status) => !em(STATUS_DE_ENVIO)(s) && !estaEncerrado(s)

/** Mudanças manuais de situação (cancelar devolve o estoque uma única vez porque nenhum status sai de cancelado). */
export const TRANSICOES: Partial<Record<Status, Status[]>> = {
  recebido: ['aguardando_pagamento', 'cancelado'], aguardando_atendimento: ['cancelado'], em_atendimento: ['aguardando_pagamento', 'cancelado'],
  aguardando_pagamento: ['cancelado'], pago: ['cancelado'], aguardando_entrega: ['cancelado'], em_entrega: ['entregue', 'cancelado'],
  enviado: ['entregue', 'cancelado'],
}
/** Motivo de recusa da mudança de situação, ou null quando pode. */
export function recusaMudanca(de: Status, para: Status): string | null {
  if (em(STATUS_DE_ENVIO)(para)) return 'Use "Liberar envio"'
  if (!(TRANSICOES[de] ?? []).includes(para)) return `Mudança de status não permitida: ${ROTULO_STATUS[de]} → ${ROTULO_STATUS[para]}`
  return null
}

/** Motivo de recusa para confirmar o pagamento, ou null quando pode. */
export function recusaPagamento(s: Status): string | null {
  if (s === 'aguardando_atendimento') return 'Assuma o pedido antes de confirmar o pagamento'
  if (!estaAberto(s)) return `Pedido com status "${ROTULO_STATUS[s]}" não pode ser confirmado como pago`
  return null
}

/** Do valor recebido, quanto é frete (Sedex ou motoboy com preço Uber; nunca mais que o recebido) e quanto é produto. */
export function dividirPagamento(o: { entrega: Entrega; frete_sedex_valor?: number | null }, valor: number) {
  const frete = o.entrega !== 'a_combinar' ? Math.min(o.frete_sedex_valor ?? 0, valor) : 0
  return { frete, produtos: cent(valor - frete) }
}

export const DESCONTO_MAX_PCT = 100
/** Total do pedido: produtos com o desconto do ADM + o frete cotado (Sedex ou motoboy Uber; motoboy "a combinar" fica fora). */
export const totalDoPedido = (o: { subtotal: number; desconto_pct?: number | null; frete_sedex_valor?: number | null }) =>
  cent(cent(o.subtotal * (1 - (o.desconto_pct ?? 0) / 100)) + (o.frete_sedex_valor ?? 0))
/** Percentual de desconto para o total cair no valor cobrado (pedido lançado já pago no painel); 0 quando não falta nada. */
export const descontoParaCobrar = (o: { subtotal: number; total: number }, valor: number) =>
  valor < o.total && o.subtotal > 0 ? Math.min(Math.round(((o.total - valor) / o.subtotal) * 100 * 10000) / 10000, DESCONTO_MAX_PCT) : 0

/** Reserva extra que a equipe pode dar, em horas. */
export const RESERVA_EXTRA = { min: 0.5, max: 48 } as const
/** Validade de um link de pedido do vendedor. */
export const LINK_HORAS = 24
/** Motivo de o link não servir mais, ou null quando ainda vale. */
export function recusaLink(l: { usado_em?: string | null; expira_em: string }, agoraIso: string): string | null {
  if (l.usado_em) return 'Este link já foi usado'
  if (l.expira_em < agoraIso) return `Este link expirou (vale ${LINK_HORAS} horas)`
  return null
}
