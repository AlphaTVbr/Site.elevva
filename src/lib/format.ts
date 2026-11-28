import type { OpcaoOferta, OrderStatus, PayMethod } from './types'

export const brl = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Preço unitário considerando o preço por quantidade (mesma regra do banco: unit_price). */
export function unitPrice(p: { preco_venda: number; qtd_atacado?: number | null; preco_atacado?: number | null }, qtd: number) {
  return p.qtd_atacado && p.preco_atacado != null && qtd >= p.qtd_atacado ? p.preco_atacado : p.preco_venda
}

// ── oferta progressiva (mesma regra do servidor: convex/lib/regras.ts › precoDaLinha) ──
// Com oferta, o preço vem do PACOTE da quantidade escolhida, e só essas quantidades são vendáveis.
type ComOferta = { preco_venda: number; qtd_atacado?: number | null; preco_atacado?: number | null; oferta_progressiva?: OpcaoOferta[] | null }

/** Opções da oferta em ordem de quantidade (null = produto sem oferta). */
export function ofertaDe(p: Pick<ComOferta, 'oferta_progressiva'>): OpcaoOferta[] | null {
  const o = p.oferta_progressiva
  return o && o.length ? [...o].sort((a, b) => a.qtd - b.qtd) : null
}
/** Opção da oferta para essa quantidade, se existir. */
export const opcaoOferta = (p: Pick<ComOferta, 'oferta_progressiva'>, qtd: number) => ofertaDe(p)?.find((o) => o.qtd === qtd) ?? null
/** A quantidade pode ser comprada? Com oferta, só as quantidades das opções. */
export const qtdValida = (p: Pick<ComOferta, 'oferta_progressiva'>, qtd: number) => !ofertaDe(p) || !!opcaoOferta(p, qtd)
/** Total de uma linha: o pacote da oferta, ou preço unitário × quantidade. */
export function valorLinha(p: ComOferta, qtd: number): number {
  const op = opcaoOferta(p, qtd)
  return op ? op.preco_total : unitPrice(p, qtd) * qtd
}
/** Próxima quantidade ao tocar + / −: sem oferta, anda de 1 em 1; com oferta, só pelas opções (nunca cai numa quantidade inexistente). */
export function proximaQuantidade(opcoes: OpcaoOferta[] | null, atual: number, dir: 1 | -1, max: number): number {
  if (!opcoes) return atual + dir
  if (dir === 1) return opcoes.find((o) => o.qtd > atual && o.qtd <= max)?.qtd ?? atual
  return [...opcoes].reverse().find((o) => o.qtd < atual)?.qtd ?? 0
}
/** Preço médio por unidade de um pacote (2 casas). */
export const precoPorUnidade = (total: number, qtd: number) => Math.round((total / qtd) * 100) / 100
/** Quanto se economiza em relação a comprar as mesmas unidades avulsas (preço de venda). */
export function economiaOferta(p: Pick<ComOferta, 'preco_venda' | 'oferta_progressiva'>, qtd: number): number {
  const op = opcaoOferta(p, qtd)
  return op ? Math.max(0, Math.round((p.preco_venda * qtd - op.preco_total) * 100) / 100) : 0
}
/** Total de uma linha já gravada no pedido. */
export const totalLinha = (i: { preco_unit: number; qtd: number; preco_total?: number | null }) =>
  i.preco_total ?? Math.round(i.preco_unit * i.qtd * 100) / 100

export const digits =(s: string) => (s ?? '').replace(/\D/g, '')

/** Telefone BR só com DDD + número: tira o +55 e o 0 de operadora que o preenchimento automático do celular coloca. */
export function brPhone(v: string) {
  let d = digits(v)
  if (/^55\d{10,11}$/.test(d)) d = d.slice(2)
  else if (/^0\d{10,11}$/.test(d)) d = d.slice(1)
  return d.slice(0, 11)
}
/** Celular com 11 dígitos precisa do 9 depois do DDD; fixo tem 10. */
export const phoneOk = (v: string) => { const d = brPhone(v); return (d.length === 11 && d[2] === '9') || d.length === 10 }

export function maskPhone(v: string) {
  const d = brPhone(v)
  if (d.length <= 2) return d.length ? `(${d}` : ''
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

export function maskCep(v: string) {
  const d = digits(v).slice(0, 8)
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d
}

export const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''
export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export function timeLeft(iso: string | null | undefined) {
  if (!iso) return ''
  const ms = Date.parse(iso) - Date.now()
  if (ms <= 0) return 'vencida'
  const h = Math.floor(ms / 3600_000)
  const m = Math.floor((ms % 3600_000) / 60_000)
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  recebido: 'Pedido recebido',
  aguardando_atendimento: 'Aguardando atendimento',
  em_atendimento: 'Em atendimento',
  aguardando_pagamento: 'Aguardando pagamento',
  pago: 'Pago',
  aguardando_entrega: 'Aguardando combinar entrega',
  em_entrega: 'Em entrega',
  enviado: 'Enviado',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
  reserva_expirada: 'Reserva expirada',
}

export const STATUS_COLOR: Record<OrderStatus, string> = {
  recebido: 'bg-cyan-400/15 text-cyan-300 ring-cyan-400/30',
  aguardando_atendimento: 'bg-orange-400/15 text-orange-200 ring-orange-400/40',
  em_atendimento: 'bg-cyan-400/15 text-cyan-300 ring-cyan-400/30',
  aguardando_pagamento: 'bg-amber-400/15 text-amber-300 ring-amber-400/30',
  pago: 'bg-emerald-400/15 text-emerald-300 ring-emerald-400/30',
  aguardando_entrega: 'bg-violet-400/15 text-violet-300 ring-violet-400/30',
  em_entrega: 'bg-blue-400/15 text-blue-300 ring-blue-400/30',
  enviado: 'bg-sky-400/15 text-sky-300 ring-sky-400/30',
  entregue: 'bg-green-500/20 text-green-300 ring-green-400/30',
  cancelado: 'bg-rose-500/15 text-rose-300 ring-rose-400/30',
  reserva_expirada: 'bg-zinc-500/20 text-zinc-300 ring-zinc-400/30',
}

/** Próximos status manuais. Entrega ("em entrega"/"enviado") só pelo botão "Liberar envio". */

export const MOTIVO_LABEL: Record<string, string> = {
  assumiu: 'Assumiu o pedido',
  motoboy_mais_proximo: 'Motoboy: centro mais próximo',
  sedex_mais_barato: 'Sedex: centro mais barato',
  frete_a_definir: 'Frete a definir: centro mais próximo ou padrão',
  substituta_ausencia: 'Substituta (responsável off)',
  sem_responsavel: 'Sem responsável',
  reatribuicao_manual: 'Reatribuição manual',
  vendedor_do_pedido: 'Vendedor que lançou o pedido',
}

export const ENTREGA_LABEL = { motoboy: 'Motoboy', sedex: 'Sedex', a_combinar: 'Frete a definir' } as const

export const PAY_LABEL: Record<PayMethod, string> = { pix: 'Pix', credito: 'Cartão de crédito' }

export const ACTION_LABEL: Record<string, string> = {
  ia_executou: 'Confirmou alteração do PK Assistente',
  confirmar_pagamento: 'Confirmou pagamento',
  alterar_estoque: 'Alterou estoque',
  alterar_preco: 'Alterou preço',
  alterar_custo: 'Alterou custo',
  liberar_desconto: 'Liberou desconto',
  remover_vendedor: 'Removeu vendedor',
  adicionar_vendedor: 'Adicionou vendedor',
  desativar_vendedor: 'Desativou vendedor',
  reativar_vendedor: 'Reativou vendedor',
  redefinir_senha: 'Redefiniu senha',
  cancelar_pedido: 'Cancelou pedido',
  estender_reserva: 'Estendeu reserva',
  alterar_conteudo: 'Editou conteúdo do site',
  alterar_configuracoes: 'Alterou configurações',
  atribuicao_automatica: 'Atribuição automática',
  assumir_pedido: 'Assumiu pedido',
  escolher_centro: 'Escolheu o centro de envio',
  reatribuir_pedido: 'Reatribuiu pedido',
  trocar_centro: 'Trocou o centro do pedido',
  marcar_ausencia: 'Ficou off',
  desmarcar_ausencia: 'Ficou online',
  primeiro_contato: 'Primeiro contato (WhatsApp aberto)',
  liberar_envio: 'Liberou envio',
  informar_rastreio: 'Informou rastreio',
  alterar_responsavel_centro: 'Alterou responsável/substituta do centro',
  alterar_horario_comercial: 'Alterou horário comercial',
  alterar_papel: 'Alterou papel (vende)',
  etiqueta_criada: 'Gerou a etiqueta de envio',
  etiqueta_paga: 'Pagou a etiqueta de envio',
  etiqueta_cancelada: 'Cancelou a etiqueta de envio',
  pedido_registrado_painel: 'Registrou pedido no painel',
  mensagem_rastreio_aberta: 'Abriu a mensagem de rastreio',
  arremate_confirmado: 'Confirmou folha de ação no grupo',
  arremate_venda_excluida: 'Excluiu venda de ação no grupo',
  excluir_produto: 'Excluiu produto',
}

/** Formata um instante no fuso de São Paulo, ex.: "segunda-feira, 17/11 às 09:00" */
export function whenSP(iso: string | null | undefined) {
  if (!iso) return '—'
  const d = new Date(iso), tz = 'America/Sao_Paulo'
  const dia = d.toLocaleDateString('pt-BR', { timeZone: tz, weekday: 'long', day: '2-digit', month: '2-digit' })
  const hora = d.toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' })
  return `${dia} às ${hora}`
}

/** Telefone no formato do WhatsApp (+55…) */
/** Só põe o 55 quando falta: número de 10/11 dígitos sempre leva (o DDD 55, do RS, também começa com 55). */
export const waDigits = (d: string) => (!d ? d : /^55\d{10,11}$/.test(d) && d.length >= 12 ? d : /^\d{10,11}$/.test(d) ? '55' + d : d.startsWith('55') ? d : '55' + d)
export const waPhone = (tel: string) => waDigits(digits(tel))

export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
