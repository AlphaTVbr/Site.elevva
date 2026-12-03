import { brPhone as telefone, cent, opcaoOferta, type Precificavel } from '../../convex/lib/regras'
import type { Status } from '../../convex/lib/pedido'

export const brl = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Preço médio por unidade de um pacote (2 casas). */
export const precoPorUnidade = (total: number, qtd: number) => cent(total / qtd)
/** Quanto se economiza em relação a comprar as mesmas unidades avulsas (preço de venda). */
export function economiaOferta(p: Pick<Precificavel, 'preco_venda' | 'oferta_progressiva'>, qtd: number): number {
  const op = opcaoOferta(p, qtd)
  return op ? Math.max(0, cent(p.preco_venda * qtd - op.preco_total)) : 0
}
export const digits = (s: string) => (s ?? '').replace(/\D/g, '')

/** Telefone digitado: DDD + número, sem o +55 e o 0 de operadora que o preenchimento automático do celular coloca. */
export const brPhone = (v: string) => telefone(v).slice(0, 11)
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

export const STATUS_COLOR: Record<Status, string> = {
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

/** "1.234,56" | "1234.56" | "849,9" -> 1234.56 (2 casas). Vazio ou inválido -> NaN. */
export function parseBRL(v: string): number {
  const s = String(v ?? '').replace(/[R$\s]/g, '')
  if (!s) return NaN
  // só ponto: decimal quando há um único ponto com 1 ou 2 casas ("370.5", "370.00"); senão é milhar ("1.500" = 1500)
  const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d+\.\d{1,2}$/.test(s) ? s : s.replace(/\./g, '')
  const n = Number(norm)
  return Number.isFinite(n) ? cent(n) : NaN
}
/** 1234.5 -> "1234,50" (para preencher um campo de texto) */
export const toInputBRL = (n: number) => (Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '')

/** "1 dia útil" / "3 dias úteis". */
export const diasUteis = (n: number) => `${n} ${n === 1 ? 'dia útil' : 'dias úteis'}`
/** Duração em minutos: "40 min", "1 h", "1 h 15 min". */
export function minutos(n: number) {
  const m = Math.max(0, Math.round(n)), h = Math.floor(m / 60), r = m % 60
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${m} min`
}
