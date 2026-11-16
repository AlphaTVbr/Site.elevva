import { brl, digits, maskCep, maskPhone, PAY_LABEL } from './format'
import type { CustomerData, Delivery, Order, PayMethod } from './types'

export const DEFAULT_CONTACT_TEMPLATE =
  'Olá, {nome}! Aqui é {atendente}, da Elevva Pharma Shop. Recebemos o seu pedido #{pedido}:\n\n{itens}\n\nProdutos: {produtos}\nFrete: {frete}\nTotal: {total}\nPagamento: {pagamento}\nEntrega: {endereco}\n\nPosso confirmar os dados para seguirmos com o pagamento?'

/** Variáveis aceitas no modelo da mensagem (painel ADM › Configurações). */
export const CONTACT_VARS: [string, string][] = [
  ['{nome}', 'nome do cliente'], ['{primeiro_nome}', 'primeiro nome'], ['{pedido}', 'número do pedido'],
  ['{itens}', 'lista de itens'], ['{produtos}', 'total dos produtos'], ['{frete}', 'frete'], ['{prazo}', 'prazo do Sedex'],
  ['{total}', 'total do pedido'], ['{pagamento}', 'forma de pagamento'], ['{endereco}', 'endereço'], ['{atendente}', 'quem está atendendo'],
]

/** Mensagem do botão "Chamar no WhatsApp", a partir do modelo editável. */
export function contactMessage(template: string | undefined, o: Order, atendente: string) {
  const e = o.endereco
  const produtos = o.total - (o.entrega === 'sedex' ? o.frete_sedex_valor ?? 0 : 0)
  const frete = o.entrega === 'sedex'
    ? `${o.frete_sedex_servico ?? 'Sedex'} ${brl(o.frete_sedex_valor)}${o.frete_sedex_prazo_dias ? ` (até ${o.frete_sedex_prazo_dias} dias úteis)` : ''}`
    : o.entrega === 'motoboy' ? 'Motoboy (valor a combinar, pago direto ao entregador)' : 'a definir nesta conversa'
  const vars: Record<string, string> = {
    '{nome}': o.cliente_nome,
    '{primeiro_nome}': o.cliente_nome.split(' ')[0],
    '{pedido}': o.codigo,
    '{itens}': o.order_items.map((i) => `• ${i.qtd}x ${i.nome} — ${brl(i.preco_unit * i.qtd)}`).join('\n'),
    '{produtos}': brl(produtos),
    '{frete}': frete,
    '{prazo}': o.frete_sedex_prazo_dias ? `${o.frete_sedex_prazo_dias} dias úteis` : '—',
    '{total}': brl(o.total),
    '{pagamento}': `${PAY_LABEL[o.forma_pagamento]}${o.forma_pagamento === 'credito' && o.parcelas > 1 ? ` em ${o.parcelas}x` : ''}`,
    '{endereco}': `${e.logradouro ?? ''}, ${e.numero ?? ''}${e.complemento ? ` - ${e.complemento}` : ''} — ${e.bairro ?? ''}, ${e.cidade ?? ''}/${e.uf ?? ''} · CEP ${maskCep(e.cep ?? '')}`,
    '{atendente}': atendente,
  }
  return (template || DEFAULT_CONTACT_TEMPLATE).replace(/\{[a-z_]+\}/g, (k) => vars[k] ?? k)
}

/**
 * Confirmação do pedido pago, com todos os dados (a equipe revisa e envia pelo WhatsApp).
 * Sedex/Jadlog: inclui o rastreio quando já existe. Motoboy: avisa que o horário da entrega será combinado.
 */
export function mensagemConfirmacao(o: Order) {
  const e = o.endereco ?? {}
  const sedex = o.entrega === 'sedex'
  const frete = sedex ? o.frete_sedex_valor ?? 0 : 0
  const desconto = Math.round(o.subtotal * (o.desconto_pct ?? 0)) / 100
  const forma = o.pago_forma ?? o.forma_pagamento
  const L: string[] = []
  L.push(`Olá, ${o.cliente_nome.split(' ')[0]}! Aqui é da Elevva Pharma Shop. 💜`)
  L.push(`Seu pedido *#${o.codigo}* está confirmado e o pagamento foi recebido. ✅`)
  L.push('')
  L.push('*Itens*')
  for (const i of o.order_items) L.push(`• ${i.qtd}x ${i.nome} — ${brl(i.preco_unit * i.qtd)}`)
  L.push('')
  // a conta (produtos − desconto + frete) só aparece quando fecha com o valor pago; senão mostra só o total pago
  const pago = o.pago_valor ?? o.total
  if (Math.abs(o.subtotal - desconto + frete - pago) < 0.01) {
    L.push(`Produtos: ${brl(o.subtotal)}`)
    if (desconto > 0.009) L.push(`Desconto: -${brl(desconto)}`)
    if (sedex && frete > 0) L.push(`Frete ${o.frete_sedex_servico ?? 'Sedex'}: ${brl(frete)}`)
  }
  L.push(`*Total pago:* ${brl(o.pago_valor ?? o.total)} (${PAY_LABEL[forma]}${forma === 'credito' && o.parcelas > 1 ? ` em ${o.parcelas}x` : ''})`)
  L.push('')
  L.push('*Entrega*')
  L.push(`${e.logradouro ?? ''}, ${e.numero ?? ''}${e.complemento ? ` - ${e.complemento}` : ''}`)
  L.push(`${e.bairro ?? ''} — ${e.cidade ?? ''}/${e.uf ?? ''} · CEP ${maskCep(e.cep ?? '')}`)
  if (sedex) {
    const servico = o.frete_sedex_servico ?? 'Sedex'
    L.push(`Envio: ${servico}${o.envio_centro_nome ? ` (saindo de ${o.envio_centro_nome})` : ''}`)
    L.push('')
    L.push('*Rastreamento*')
    if (o.rastreio) {
      L.push(`*Código de rastreio:* ${o.rastreio}`)
      L.push(servico === 'Jadlog'
        ? 'Acompanhe pelo site da Jadlog (www.jadlog.com.br) informando o código acima.'
        : 'Acompanhe pelo site dos Correios (rastreamento.correios.com.br) informando o código acima.')
    } else L.push('Assim que a etiqueta for gerada, enviamos o código de rastreio por aqui.')
    L.push('')
    L.push('*Prazos*')
    L.push('Prazo de postagem: de 1 a 3 dias úteis.')
    L.push(`Seu prazo de envio por ${servico} estimado está de 1 a 3 dias úteis.`)
    L.push('O prazo de entrega é definido pelos Correios ou pela transportadora e pode sofrer adiantamentos ou atrasos. Acompanhe o rastreamento e aguarde a atualização do pedido.')
    L.push('')
    L.push('_Não nos responsabilizamos por extravio ou apreensão._')
  } else if (o.entrega === 'motoboy') {
    L.push('Entrega por motoboy: vamos combinar com você o melhor horário por aqui.')
  } else {
    L.push('A forma de entrega será combinada com você por aqui.')
  }
  L.push('')
  L.push('Qualquer dúvida, é só chamar por aqui. Obrigado pela confiança!')
  return L.join('\n')
}
/** Mesmo texto da confirmação (nome antigo, usado no Novo pedido do ADM). */
export const mensagemRastreio = mensagemConfirmacao

export function waLink(phone: string, text: string) {
  let d = digits(phone)
  if (d && !d.startsWith('55')) d = '55' + d
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`
}

export function orderMessage(o: {
  codigo: string
  itens: { nome: string; qtd: number; preco: number }[]
  total: number
  cliente: Partial<CustomerData>
  enderecoSalvo?: string | null
  forma: PayMethod
  parcelas: number
  vendedor: string | null
  entrega: Delivery
  km: number | null
  sedex?: { servico: string; valor: number; prazo_dias?: number } | null
  /** Centro de envio (ex.: "Centro RJ — Rio de Janeiro/RJ") */
  centro?: string | null
  /** Total dos produtos (sem frete) */
  totalProdutos?: number
  reservadoAte?: string | null
}) {
  const L: string[] = []
  L.push(`*Novo pedido #${o.codigo}*`)
  L.push('')
  L.push('*Itens*')
  o.itens.forEach((i) => L.push(`• ${i.qtd}x ${i.nome} — ${brl(i.preco * i.qtd)}`))
  const produtos = o.totalProdutos ?? o.total
  L.push(`*Total dos produtos: ${brl(produtos)}*`)
  if (o.entrega === 'sedex' && o.sedex) L.push(`*Total com frete: ${brl(produtos + o.sedex.valor)}*`)
  L.push('')
  L.push('*Cliente*')
  L.push(`${o.cliente.nome ?? ''} · ${maskPhone(o.cliente.telefone ?? '')}`)
  if (o.enderecoSalvo) L.push(`Endereço já cadastrado: ${o.enderecoSalvo}`)
  else {
    L.push(`${o.cliente.logradouro ?? ''}, ${o.cliente.numero ?? ''}${o.cliente.complemento ? ' - ' + o.cliente.complemento : ''}`)
    L.push(`${o.cliente.bairro ?? ''} — ${o.cliente.cidade ?? ''}/${o.cliente.uf ?? ''} · CEP ${maskCep(o.cliente.cep ?? '')}`)
    if (o.cliente.referencia) L.push(`Referência: ${o.cliente.referencia}`)
  }
  L.push('')
  L.push(`*Pagamento:* ${PAY_LABEL[o.forma]}${o.forma === 'credito' ? ` em ${o.parcelas}x (taxas da maquininha por conta do comprador)` : ''}`)
  L.push(`*Vendedor:* ${o.vendedor ?? 'Não informado'}`)
  if (o.entrega === 'a_combinar') L.push('*Frete:* a combinar pelo WhatsApp')
  else if (o.entrega === 'motoboy') L.push(`*Frete:* Motoboy — frete a combinar${o.km != null ? ` (~${o.km} km)` : ''}`)
  else if (o.sedex) L.push(`*Frete:* ${o.sedex.servico} — ${brl(o.sedex.valor)}${o.sedex.prazo_dias ? ` · prazo ${o.sedex.prazo_dias} ${o.sedex.prazo_dias === 1 ? 'dia útil' : 'dias úteis'}` : ''}`)
  else L.push('*Frete:* Sedex — a combinar pelo WhatsApp')
  if (o.centro && o.entrega !== 'a_combinar') L.push(`*Sai de:* ${o.centro}`)
  if (o.reservadoAte) L.push(`_Produtos reservados até ${new Date(o.reservadoAte).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}_`)
  return L.join('\n')
}
