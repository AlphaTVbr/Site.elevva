// As uniões vêm do schema do Convex (via convex/lib/pedido): um status novo no banco aparece aqui sozinho.
export type { Canal as Channel, Entrega as Delivery, FormaPagamento as PayMethod, Papel as Role, Status as OrderStatus } from '../../convex/lib/pedido'
import type { Canal as Channel, Entrega as Delivery, FormaPagamento as PayMethod, Papel as Role, Status as OrderStatus } from '../../convex/lib/pedido'
export type { OpcaoOferta } from '../../convex/lib/regras'
import type { OpcaoOferta } from '../../convex/lib/regras'

export interface Settings {
  nome_loja: string
  whatsapp_loja: string
  origem_cep: string
  origem_cidade: string
  origem_uf: string
  origem_lat: number | null
  origem_lng: number | null
  raio_motoboy_km: number
  /** Multiplicador da linha reta para estimar o trajeto real (ex.: 1,3) */
  fator_rota?: number
  /** Minutos que a cotação fica guardada para o mesmo CEP e carrinho */
  cotacao_cache_min?: number
  /** Margem sobre o preço da Uber no motoboy (%) e por quanto tempo a cotação Uber fica guardada (min) */
  uber_margem_pct?: number
  uber_cache_min?: number
  frete_provedor?: 'superfrete' | 'melhorenvio'
  /** Só para testes: força falha em uma etapa do frete */
  frete_simular_falha?: 'nenhuma' | 'coordenadas' | 'primeiro_centro' | 'todos_centros'
  /** Só para testes: preço do Sedex simulado pela distância (o centro mais perto sai mais barato) */
  frete_preco_teste?: boolean
  /** Horário comercial por dia ISO (1 = segunda … 7 = domingo). Dia ausente = fechado. */
  horario_comercial?: Record<string, { abre: string; fecha: string }>
  /** Centro usado quando não dá para calcular a distância */
  centro_padrao_id?: string | null
  /** Enviar push de pedido novo fora do horário comercial (o urgente sempre vai) */
  push_fora_horario?: boolean
  /** Modelo da mensagem do botão "Chamar no WhatsApp" */
  mensagem_contato?: string
  /** Minutos (de horário comercial) até lembrar as ADMs de um pedido que ninguém assumiu */
  lembrete_assumir_min?: number
  reserva_horas: number
  max_parcelas: number
  /** Hora (0–23) do push "resumo do dia" */
  resumo_diario_hora?: number
  /** Conteúdo editável do site (ver src/lib/content.ts) */
  conteudo?: Record<string, any> | null
}

export interface Category { id: string; nome: string; slug: string; icone: string; ordem: number; ativo: boolean }

interface ProductImage { id: string; url: string; storage_path?: string | null; ordem: number }

export interface Product {
  id: string
  category_id: string | null
  nome: string
  slug: string
  descricao: string
  preco_venda: number
  estoque: number
  ativo: boolean
  destaque: boolean
  ordem: number
  cor: string
  /** Embalagem para o frete. Vazio/zero = sem medidas (Sedex vira "a combinar" e o ADM é avisado). */
  peso_g: number | null
  altura_cm: number | null
  largura_cm: number | null
  comprimento_cm: number | null
  images: ProductImage[]
  /** Preço por quantidade: a partir de `qtd_atacado` unidades, cada uma sai por `preco_atacado`. */
  qtd_atacado?: number | null
  preco_atacado?: number | null
  /** Oferta progressiva: 3 opções de compra; cada uma é um PACOTE com preço total. Vazio = sem oferta. */
  oferta_progressiva?: OpcaoOferta[] | null
  /** Ex.: "Caixa com 4 unidades" */
  apresentacao?: string | null
  /** Alerta de estoque baixo quando estoque <= este número */
  estoque_minimo?: number
  custo?: number // só ADM
}

export interface Reservation { product_id: string; qtd: number; libera_em: string }

export interface Profile {
  id: string
  nome: string
  email: string | null
  role: Role
  whatsapp: string | null
  ativo: boolean
  removido_em: string | null
  /** ADM que também vende (aparece no ranking, metas e links) */
  vende?: boolean
  ausente?: boolean
  ausente_desde?: string | null
  avatar_url?: string | null
}

export interface BusinessClosure { dia: string; descricao: string }
export interface BusinessStatus { aberto: boolean; proxima_abertura: string }

export interface PublicSeller { id: string; nome: string; whatsapp: string | null }

export interface CustomerData {
  nome: string
  telefone: string
  cep: string
  logradouro: string
  bairro: string
  cidade: string
  uf: string
  numero: string
  complemento: string
  referencia: string
}

export interface CustomerLookup { found: boolean; nome?: string; endereco?: string; cep?: string; cidade?: string; uf?: string }

export interface CartLine { product_id: string; qtd: number }

export interface OrderInput {
  items: CartLine[]
  cliente: CustomerData
  usar_endereco_salvo: boolean
  forma_pagamento: PayMethod
  parcelas: number
  seller_id: string | null
  /** Id da cotação guardada no servidor (o valor do frete nunca vem do navegador) */
  frete_cotacao_id: string | null
  /** Painel: opção escolhida da cotação de opções ('<centro>:Sedex', '<centro>:Jadlog', 'motoboy' ou 'a_combinar') */
  frete_opcao?: string | null
  link_token?: string | null
  canal?: Channel
  observacao?: string | null
}

export interface CreatedOrder {
  id: string
  codigo: string
  total: number
  seller_id: string | null
  forma_pagamento: PayMethod
  parcelas: number
  reservado_ate: string
  subtotal?: number
  entrega?: Delivery
  frete_pendente?: boolean
  frete_valor?: number | null
  frete_prazo_dias?: number | null
  status?: OrderStatus
}


interface OrderItem {
  id: number | string; product_id: string | null; nome: string; qtd: number; preco_unit: number; custo_unit?: number
  /** Total negociado da linha (oferta: o pacote). Vazio em pedidos antigos: vale preco_unit × qtd. */
  preco_total?: number | null
  /** Modalidade da oferta usada na linha (ex.: "progressiva") */
  oferta?: string | null
}
export interface StatusHistory { id: number | string; de: OrderStatus | null; para: OrderStatus; user_id: string | null; nota: string | null; created_at: string }

export interface Order {
  id: string
  codigo: string
  customer_id: string | null
  cliente_nome: string
  cliente_telefone: string
  endereco: Partial<CustomerData>
  seller_id: string | null
  canal: Channel
  status: OrderStatus
  forma_pagamento: PayMethod
  parcelas: number
  subtotal: number
  desconto_pct: number
  desconto_por: string | null
  desconto_em: string | null
  total: number
  entrega: Delivery
  distancia_km: number | null
  frete_sedex_valor: number | null
  frete_sedex_servico: string | null
  frete_combinado_valor: number | null
  frete_combinado_meio: string | null
  frete_sedex_prazo_dias?: number | null
  frete_provedor?: string | null
  envio_centro_id?: string | null
  envio_centro_nome?: string | null
  frete_pendente?: boolean
  frete_pendente_motivo?: string | null
  reservado_ate: string | null
  pago_valor: number | null
  /** Do valor recebido: parte dos produtos e parte do frete (repasse) */
  pago_produtos?: number | null
  pago_frete?: number | null
  /** Quem atende o pedido (pedido do site: pessoa do centro; painel/link: quem lançou) */
  responsavel_id?: string | null
  atribuicao_motivo?: string | null
  atribuido_em?: string | null
  atribuido_por?: string | null
  /** Cotação usada (inclui as cotações de todos os centros em `cotacoes`) */
  frete_cotacao?: any
  primeiro_contato_em?: string | null
  primeiro_contato_por?: string | null
  rastreio?: string | null
  /** Etiqueta SuperFrete gerada no painel */
  cliente_documento?: string | null
  etiqueta_id?: string | null
  etiqueta_status?: 'gerando' | 'pending' | 'released' | 'posted' | 'delivered' | 'canceled' | null
  etiqueta_servico?: string | null
  etiqueta_valor?: number | null
  etiqueta_gerada_em?: string | null
  etiqueta_gerada_por?: string | null
  etiqueta_erro?: string | null
  envio_liberado_em?: string | null
  envio_liberado_por?: string | null
  assumido_em?: string | null
  /** Custo do Sedex do centro escolhido e quanto ele passa do frete que o cliente pagou */
  frete_centro_valor?: number | null
  frete_diferenca?: number | null
  pago_forma: PayMethod | null
  pago_por: string | null
  pago_em: string | null
  observacao: string | null
  created_at: string
  updated_at: string
  order_items: OrderItem[]
  order_status_history?: StatusHistory[]
}

export interface OrderLink {
  token: string
  seller_id: string
  itens_prefill: CartLine[] | null
  forma_pagamento_prefill: PayMethod | null
  parcelas_prefill: number | null
  expira_em: string
  usado_em: string | null
  order_id: string | null
  created_at: string
}

export interface LinkInfo {
  valid: boolean
  motivo?: string
  token?: string
  seller_id?: string
  seller_nome?: string
  seller_whatsapp?: string | null
  itens?: CartLine[] | null
  forma_pagamento?: PayMethod | null
  parcelas?: number | null
  expira_em?: string
}

export interface AuditEntry { id: number | string; ator_nome: string | null; acao: string; entidade: string; entidade_id: string | null; antes: any; depois: any; created_at: string }

export interface DashboardStats {
  pedidos_hoje: number
  vendido_hoje: number
  recebido_hoje: number
  por_status: Partial<Record<OrderStatus, number>>
  /** Janela do gráfico por situação (só pedidos dos últimos N dias). `parcial`: passou do teto de leitura e faltam pedidos. */
  por_status_dias?: number
  por_status_parcial?: boolean
  /** Frete do Sedex recebido hoje (repasse, fora do faturamento) */
  frete_hoje?: number
  frete_pendentes?: number
  produtos_sem_medidas?: number
  erros_frete_24h?: number
  /** Vendas de Arremate confirmadas hoje (origem separada do site) */
  arremate_hoje?: number
  arremate_linhas_hoje?: number
  arremate_dinamicas_hoje?: number
}

// ---------- Vendas de Arremate (dinâmicas do grupo do WhatsApp) ----------
export interface ArremateDinamica {
  id: string
  data: string // AAAA-MM-DD
  nome: string
  status: 'aberta' | 'encerrada'
  padrao_id?: string | null
  created_at: string
  /** calculados na listagem */
  total?: number
  linhas?: number
}
export interface ArremateItem {
  id: string
  dinamica_id: string
  product_id: string | null
  nome: string
  apelidos: string[]
  qtd_disponivel: number
  preco: number
  ordem: number
}
export interface ArremateLinha {
  ref: string
  cliente: string
  produto_lido: string
  qtd: number
  item_id: string | null
  confianca?: 'alta' | 'media' | 'baixa'
  /** a linha tem o visto (✓) na folha */
  marcada?: boolean
  /** nome ou linha riscado na folha */
  riscada?: boolean
  /** cabeçalho da coluna na folha (ex.: RS, SP) */
  grupo?: string
  /** anotação da linha (ex.: sedex) */
  obs?: string
  /** marcada para não salvar */
  ignorar?: boolean
  /** lançar sem produto: vale o valor digitado (total da linha) */
  livre?: boolean
  valor?: number | null
}
/** Como a folha é escrita (ex.: "Padrão 1"). O texto vai junto para o leitor. */
export interface ArrematePadrao { id: string; nome: string; descricao: string; ativo: boolean; ordem: number }
export interface ArremateLeitura { legivel: boolean; observacao: string; linhas: ArremateLinha[]; modelo?: string }
export interface ArremateFolha {
  id: string
  dinamica_id: string
  origem: 'foto' | 'manual'
  foto_path: string | null
  status: 'enviada' | 'lida' | 'falhou' | 'confirmada'
  leitura: ArremateLeitura | null
  erro: string | null
  created_at: string
  confirmada_em: string | null
}
export interface ArremateVenda {
  id: string
  dinamica_id: string
  folha_id: string | null
  item_id: string | null
  produto_nome: string
  cliente: string
  qtd: number
  preco_unit: number
  valor: number
  data: string
  grupo?: string | null
  obs?: string | null
  created_at: string
}
/** Resumo das ações no grupo no período (dashboard) */
export interface DashboardAcoes {
  total: number; itens: number; linhas: number; clientes: number; dinamicas: number
  por_dia: { dia: string; total: number }[]
  por_produto: { produto: string; un: number; total: number }[]
  por_grupo: { grupo: string; total: number; itens: number; clientes: number }[]
  top_clientes: { cliente: string; total: number; itens: number }[]
  por_dinamica: { nome: string; data: string; total: number; itens: number }[]
}
export interface ArremateDetalhe { dinamica: ArremateDinamica; itens: ArremateItem[]; folhas: ArremateFolha[]; vendas: ArremateVenda[] }

// ---------- Frete ----------
export interface ShippingCenter {
  id: string
  nome: string
  cep: string
  logradouro: string | null
  numero: string | null
  complemento: string | null
  bairro: string | null
  cidade: string | null
  uf: string | null
  lat: number | null
  lng: number | null
  geocodificado_em: string | null
  geocode_fonte: string | null
  ativo: boolean
  ordem: number
  responsavel_id?: string | null
  substituta_id?: string | null
  raio_motoboy_km?: number
  /** Painel: oferece Jadlog no "Novo pedido" (o site do cliente nunca mostra Jadlog) */
  jadlog_painel?: boolean
}
export interface DashboardService {
  por_centro: { centro: string; pedidos: number }[]
  por_modalidade: { modalidade: Delivery; pedidos: number }[]
  primeiro_contato: { responsavel: string; pedidos: number; media_min: number | null; sem_contato: number }[]
  /** Pedidos do site aguardando alguém assumir */
  sem_responsavel: number
  sem_rastreio: number
  /** Soma do frete que a loja pagou a mais por escolher um centro mais caro */
  diferenca_frete?: number
}
interface ShippingSedex { valor: number; prazo_dias: number; servico: string; provedor: string }
/** Motoboy com preço da Uber: `valor` é o cobrado (preço Uber + margem); vale até `expira_em` (o preço da Uber muda o tempo todo). */
export interface PrecoMotoboy { valor: number; prazo_min: number; expira_em: string; provedor: 'uber' | 'teste'; valor_uber?: number }
type CentroRef = { id: string; nome: string; cidade: string | null; uf: string | null }
/** Etiqueta SuperFrete: prévia antes de pagar e resposta das ações */
export interface EtiquetaPrevia { servico: string; valor: number; prazo_dias: number; centro: string; remetente: string; destinatario: string; documento_salvo: string | null; aviso_numero_centro: string | null; conteudo: string }
export interface EtiquetaResultado { ok: boolean; status?: string; tracking?: string | null; url?: string; aviso?: string; valor?: number }
export type EtiquetaAcao = 'previa' | 'gerar' | 'pagar' | 'atualizar' | 'imprimir' | 'cancelar'
/** Painel: uma opção de envio (Sedex ou Jadlog de um centro) */
export interface ShippingOption { key: string; centro: CentroRef; servico: 'Sedex' | 'Jadlog'; valor: number; prazo_dias: number; provedor: string; distancia_km: number | null }
/** Painel: todas as opções cotadas para o Novo pedido */
export interface ShippingOptions {
  quote_id: string | null
  opcoes: ShippingOption[]
  motoboy: { centro: CentroRef; distancia_km: number; uber?: PrecoMotoboy | null } | null
  erros: { centro: string; erro: string }[]
  invalido?: string
}
/** Resposta da cotação (servidor). 'invalido' = CEP inválido: o cliente precisa corrigir. */
export interface ShippingResult {
  quote_id: string | null
  modalidade: Delivery | 'invalido'
  motivo?: string | null
  mensagem?: string
  centro: { id: string; nome: string; cidade: string | null; uf: string | null } | null
  distancia_km: number | null
  sedex: ShippingSedex | null
  /** Motoboy: preço pela Uber (null/ausente = motoboy "a combinar") */
  uber?: PrecoMotoboy | null
}
export interface ShippingError {
  id: number
  created_at: string
  etapa: string
  cep: string | null
  centro_id: string | null
  provedor: string | null
  mensagem: string
  detalhe: any
  order_id: string | null
}

export const hasDims = (p: Pick<Product, 'peso_g' | 'altura_cm' | 'largura_cm' | 'comprimento_cm'>) =>
  Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0

// ---------- Fase 2: relatórios e metas ----------
export interface ReportSummary {
  pedidos: number
  itens: number
  faturamento: number
  custo: number | null // null para vendedor
  lucro: number | null
  serie: { dia: string; faturamento: number; lucro: number | null }[]
}
export interface ProductReportRow { product_id: string | null; nome: string; qtd: number; faturamento: number; custo: number | null; lucro: number | null }
export interface SellerReportRow {
  seller_id: string | null; nome: string; pedidos: number; itens: number; faturamento: number; lucro: number | null
  /** Separação para o ranking: vendas do site × WhatsApp/painel/link */
  pedidos_site?: number; faturamento_site?: number; pedidos_outros?: number; faturamento_outros?: number
}
export interface CashRow { seller_id: string | null; vendedor: string; /** null = ações no grupo */ forma: PayMethod | null; pagamentos: number; valor_recebido: number; frete_repasse?: number; confirmado_por: string | null }
type GoalPeriod = 'dia' | 'semana' | 'mes'
type GoalMetric = 'faturamento' | 'quantidade'
export interface Goal { id?: string; seller_id: string | null; periodo: GoalPeriod; metrica: GoalMetric; inicio: string; valor_meta: number; ativo?: boolean }
export interface GoalProgress extends Goal { id: string; vendedor: string; fim: string; realizado: number; pct: number }

export interface SellerInput { email: string; password: string; nome: string; whatsapp: string; role: Role }
