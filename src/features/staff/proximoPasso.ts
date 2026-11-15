import type { Order } from '../../lib/types'

/** O que o pedido pede agora (mesmo texto no pedido e na lista de Pedidos). null = nada a fazer. */
export function proximoPasso(o: Pick<Order, 'status' | 'entrega' | 'envio_centro_id' | 'etiqueta_id' | 'etiqueta_status' | 'rastreio'>, isAdmin: boolean): string | null {
  switch (o.status) {
    case 'aguardando_atendimento': return 'Assumir'
    case 'recebido':
    case 'em_atendimento': return 'Conferir com o cliente'
    case 'aguardando_pagamento': return 'Confirmar pagamento'
    case 'pago':
    case 'aguardando_entrega': {
      if (!o.envio_centro_id) return 'Escolher centro'
      const semEtiqueta = !o.etiqueta_id || o.etiqueta_status === 'canceled'
      if (isAdmin && o.entrega === 'sedex' && semEtiqueta) return 'Gerar etiqueta'
      if (isAdmin && o.entrega === 'sedex' && o.etiqueta_status === 'pending') return 'Pagar etiqueta'
      return 'Enviar confirmação'
    }
    case 'enviado': return o.rastreio ? 'Confirmar entrega' : 'Informar rastreio'
    case 'em_entrega': return 'Confirmar entrega'
    default: return null
  }
}
