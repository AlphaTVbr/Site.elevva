/**
 * Banco da Elevva no Convex.
 *
 * Regras de desenho:
 * - Os nomes dos campos são os MESMOS que as telas usam (src/lib/types.ts), em snake_case. Assim a camada
 *   `convexApi` devolve os documentos quase sem conversão e a cópia dos dados do Supabase é direta.
 * - Datas são texto ISO 8601 (ex.: 2026-11-25T19:00:00.000Z), como as telas esperam. Texto ISO ordena certo.
 *   Datas sem hora (dia de meta, dia de fechamento) são 'AAAA-MM-DD'.
 * - `legado_id` guarda o id da versão Supabase, para a cópia dos dados e a conferência.
 * - Campo ausente e `null` significam a mesma coisa ("sem valor"): `nulo(...)` aceita os dois.
 * - O custo do produto fica numa tabela separada que só funções de ADM leem.
 */
import { defineSchema, defineTable } from 'convex/server'
import { v, type Validator } from 'convex/values'

export const nulo = <T extends Validator<any, 'required', any>>(t: T) => v.optional(v.union(t, v.null()))
const texto = nulo(v.string())
const numero = nulo(v.number())
const data = nulo(v.string())
const legado = v.optional(v.string())

export const vRole = v.union(v.literal('admin'), v.literal('vendedor'))
export const vPay = v.union(v.literal('pix'), v.literal('credito'))
export const vDelivery = v.union(v.literal('motoboy'), v.literal('sedex'), v.literal('a_combinar'))
export const vChannel = v.union(v.literal('site'), v.literal('vendedor'), v.literal('link'))
export const vStatus = v.union(
  v.literal('recebido'), v.literal('aguardando_atendimento'), v.literal('em_atendimento'), v.literal('aguardando_pagamento'),
  v.literal('pago'), v.literal('aguardando_entrega'), v.literal('em_entrega'), v.literal('enviado'), v.literal('entregue'),
  v.literal('cancelado'), v.literal('reserva_expirada'),
)
export const vCartLine = v.object({ product_id: v.string(), qtd: v.number() })
export const vOpcaoOferta = v.object({ qtd: v.number(), preco_total: v.number() })

export default defineSchema({
  // ───────────── equipe ─────────────
  /** Conta de login (Convex Auth). O e-mail e a senha ficam nos componentes authUsername/authPassword. */
  users: defineTable({ criado_em: v.string() }),
  profiles: defineTable({
    user_id: v.optional(v.id('users')),      // login (Convex Auth)
    nome: v.string(), email: texto, role: vRole, whatsapp: texto,
    ativo: v.boolean(), removido_em: data, vende: v.boolean(), ausente: v.boolean(), ausente_desde: data,
    avatar_url: texto, avatar_storage: v.optional(v.id('_storage')),
    created_at: v.string(), legado_id: legado,
  }).index('por_user', ['user_id']).index('por_email', ['email']).index('por_legado', ['legado_id']),

  // ───────────── configurações (documento único) ─────────────
  settings: defineTable({
    nome_loja: v.string(), whatsapp_loja: v.string(),
    origem_cep: v.string(), origem_cidade: v.string(), origem_uf: v.string(), origem_lat: numero, origem_lng: numero,
    raio_motoboy_km: v.number(), reserva_horas: v.number(), max_parcelas: v.number(),
    conteudo: v.optional(v.any()), resumo_diario_hora: v.number(), resumo_enviado_em: data,
    fator_rota: v.number(), cotacao_cache_min: v.number(), frete_provedor: v.string(), frete_simular_falha: v.string(),
    frete_preco_teste: v.boolean(), horario_comercial: v.optional(v.any()), centro_padrao_id: nulo(v.id('shipping_centers')),
    push_fora_horario: v.boolean(), mensagem_contato: v.string(), lembrete_assumir_min: v.number(),
    pacote_peso_g: v.number(), pacote_altura_cm: v.number(), pacote_largura_cm: v.number(), pacote_comprimento_cm: v.number(),
    uber_margem_pct: v.optional(v.number()), uber_cache_min: v.optional(v.number()),   // motoboy pela Uber (convex/lib/uber.ts)
    updated_at: v.string(),
  }),
  business_closures: defineTable({ dia: v.string(), descricao: v.string(), created_at: v.string() }).index('por_dia', ['dia']),

  // ───────────── catálogo ─────────────
  categories: defineTable({
    nome: v.string(), slug: v.string(), icone: v.string(), ordem: v.number(), ativo: v.boolean(),
    created_at: v.string(), legado_id: legado,
  }).index('por_slug', ['slug']).index('por_ordem', ['ordem']).index('por_legado', ['legado_id']),
  products: defineTable({
    category_id: nulo(v.id('categories')), nome: v.string(), slug: v.string(), descricao: v.string(),
    preco_venda: v.number(), estoque: v.number(), ativo: v.boolean(), destaque: v.boolean(), ordem: v.number(), cor: v.string(),
    peso_g: numero, altura_cm: numero, largura_cm: numero, comprimento_cm: numero,
    estoque_minimo: v.number(), qtd_atacado: numero, preco_atacado: numero, apresentacao: texto,
    /** Oferta progressiva: exatamente 3 opções (quantidade → preço TOTAL do pacote). Vazio = sem oferta. */
    oferta_progressiva: nulo(v.array(vOpcaoOferta)),
    created_at: v.string(), updated_at: v.string(), legado_id: legado,
  }).index('por_slug', ['slug']).index('por_ordem', ['ordem']).index('por_legado', ['legado_id']).index('por_categoria', ['category_id']),
  product_costs: defineTable({ product_id: v.id('products'), custo: v.number(), updated_at: v.string() }).index('por_produto', ['product_id']),
  product_images: defineTable({
    product_id: v.id('products'), url: v.string(), storage_id: v.optional(v.id('_storage')), storage_path: texto, ordem: v.number(), legado_id: legado,
  }).index('por_produto', ['product_id', 'ordem']).index('por_storage', ['storage_id']),
  stock_movements: defineTable({
    product_id: v.id('products'), delta: v.number(), motivo: v.string(), custo_unitario: numero,
    order_id: nulo(v.id('orders')), user_id: nulo(v.id('profiles')), center_id: nulo(v.id('shipping_centers')), created_at: v.string(),
  }).index('por_produto', ['product_id']).index('por_pedido', ['order_id']),

  // ───────────── clientes e pedidos ─────────────
  customers: defineTable({
    telefone: v.string(), nome: v.string(), documento: texto,
    cep: texto, logradouro: texto, numero: texto, complemento: texto, bairro: texto, cidade: texto, uf: texto, referencia: texto,
    created_at: v.string(), updated_at: v.string(), legado_id: legado,
  }).index('por_telefone', ['telefone']).index('por_legado', ['legado_id']),
  orders: defineTable({
    codigo: v.string(), customer_id: nulo(v.id('customers')), cliente_nome: v.string(), cliente_telefone: v.string(), cliente_documento: texto,
    endereco: v.optional(v.any()), seller_id: nulo(v.id('profiles')), canal: vChannel, link_token: texto,
    status: vStatus, forma_pagamento: vPay, parcelas: v.number(),
    subtotal: v.number(), desconto_pct: v.number(), desconto_por: nulo(v.id('profiles')), desconto_em: data, total: v.number(),
    entrega: vDelivery, distancia_km: numero,
    frete_sedex_valor: numero, frete_sedex_servico: texto, frete_sedex_prazo_dias: numero, frete_provedor: texto,
    frete_combinado_valor: numero, frete_combinado_meio: texto,
    frete_cotacao_id: nulo(v.id('shipping_quotes')), frete_cotacao: v.optional(v.any()),
    frete_pendente: v.boolean(), frete_pendente_motivo: texto, frete_centro_valor: numero, frete_diferenca: numero,
    envio_centro_id: nulo(v.id('shipping_centers')), envio_centro_nome: texto,
    reservado_ate: data, aviso_expiracao_em: data,
    pago_valor: numero, pago_forma: nulo(vPay), pago_por: nulo(v.id('profiles')), pago_em: data, pago_produtos: numero, pago_frete: numero,
    responsavel_id: nulo(v.id('profiles')), atribuicao_motivo: texto, atribuido_em: data, atribuido_por: nulo(v.id('profiles')),
    assumido_em: data, lembrete_assumir_em: data,
    primeiro_contato_em: data, primeiro_contato_por: nulo(v.id('profiles')),
    rastreio: texto, envio_liberado_em: data, envio_liberado_por: nulo(v.id('profiles')),
    etiqueta_id: texto, etiqueta_status: texto, etiqueta_servico: texto, etiqueta_valor: numero,
    etiqueta_gerada_em: data, etiqueta_gerada_por: nulo(v.id('profiles')), etiqueta_erro: texto,
    observacao: texto, created_at: v.string(), updated_at: v.string(), legado_id: legado,
  }).index('por_codigo', ['codigo']).index('por_status', ['status']).index('por_criacao', ['created_at'])
    .index('por_pago_em', ['pago_em']).index('por_telefone', ['cliente_telefone']).index('por_legado', ['legado_id'])
    .index('por_atualizacao', ['updated_at']),
  order_items: defineTable({
    order_id: v.id('orders'), product_id: nulo(v.id('products')), nome: v.string(), qtd: v.number(), preco_unit: v.number(), custo_unit: numero,
    /** Total negociado da linha (na oferta progressiva, o pacote). Vazio nos pedidos antigos: vale preco_unit × qtd. */
    preco_total: numero,
    /** Modalidade da oferta usada na linha (ex.: "progressiva"). Vazio = preço normal. */
    oferta: texto,
  }).index('por_pedido', ['order_id']).index('por_produto', ['product_id']),
  order_status_history: defineTable({
    order_id: v.id('orders'), de: nulo(vStatus), para: vStatus, user_id: nulo(v.id('profiles')), nota: texto, created_at: v.string(),
  }).index('por_pedido', ['order_id']),
  order_links: defineTable({
    token: v.string(), seller_id: v.id('profiles'), itens_prefill: nulo(v.array(vCartLine)),
    forma_pagamento_prefill: nulo(vPay), parcelas_prefill: numero, expira_em: v.string(), usado_em: data,
    order_id: nulo(v.id('orders')), created_at: v.string(),
  }).index('por_token', ['token']).index('por_criacao', ['created_at']),
  payments: defineTable({   // Fase 3 (pagamento dentro do site) — vazia por enquanto
    order_id: v.id('orders'), provider: v.string(), metodo: vPay, status: v.string(), valor: v.number(),
    external_id: texto, raw: v.optional(v.any()), created_at: v.string(), updated_at: v.string(),
  }).index('por_pedido', ['order_id']),
  sales_goals: defineTable({
    seller_id: nulo(v.id('profiles')), periodo: v.string(), metrica: v.string(), inicio: v.string(), valor_meta: v.number(),
    ativo: v.boolean(), notificada_em: data, created_at: v.string(),
  }),

  // ───────────── frete ─────────────
  shipping_centers: defineTable({
    nome: v.string(), cep: v.string(), logradouro: texto, numero: texto, complemento: texto, bairro: texto, cidade: texto, uf: texto,
    lat: numero, lng: numero, geocodificado_em: data, geocode_fonte: texto, ativo: v.boolean(), ordem: v.number(),
    responsavel_id: nulo(v.id('profiles')), substituta_id: nulo(v.id('profiles')), raio_motoboy_km: v.number(), jadlog_painel: v.boolean(),
    created_at: v.string(), updated_at: v.string(), legado_id: legado,
  }).index('por_ordem', ['ordem']).index('por_legado', ['legado_id']),
  shipping_quotes: defineTable({
    chave: v.string(), cep_destino: v.string(), itens_chave: v.string(), resultado: v.any(),
    criado_em: v.string(), expira_em: v.string(), valido_ate: data,
  }).index('por_chave', ['chave', 'expira_em']).index('por_expira', ['expira_em']),
  shipping_errors: defineTable({
    etapa: v.string(), cep: texto, centro_id: nulo(v.id('shipping_centers')), provedor: texto, mensagem: v.string(),
    detalhe: v.optional(v.any()), order_id: nulo(v.id('orders')), created_at: v.string(),
  }).index('por_criacao', ['created_at']),
  // cache curto da cotação Uber por CEP + centro (o preço não depende do carrinho) e o token da API
  uber_cache: defineTable({ chave: v.string(), resultado: v.any(), expira_em: v.string() }).index('por_chave', ['chave', 'expira_em']).index('por_expira', ['expira_em']),
  api_tokens: defineTable({ provedor: v.string(), token: v.string(), expira_em: v.string() }).index('por_provedor', ['provedor']),
  cep_geocache: defineTable({ cep: v.string(), lat: v.number(), lng: v.number(), fonte: v.string(), created_at: v.string() }).index('por_cep', ['cep']),

  // ───────────── avisos, segurança, auditoria ─────────────
  notifications_outbox: defineTable({
    tipo: v.string(), titulo: v.string(), corpo: v.string(), url: texto, payload: v.optional(v.any()),
    destinatario_id: nulo(v.id('profiles')), excluir_id: nulo(v.id('profiles')), urgente: v.boolean(), enviar_apos: data,
    enviado_em: data, erro: texto, created_at: v.string(), tentativas: v.optional(v.number()),
    reservado_em: data,   // aviso "em envio": reservado por uma execução; se ela cair, a reserva vence em 5 min e outra assume
  }).index('por_pendente', ['enviado_em', 'created_at']).index('por_criacao', ['created_at']),
  push_subscriptions: defineTable({
    user_id: v.id('profiles'), endpoint: v.string(), p256dh: v.string(), auth: v.string(), user_agent: texto, created_at: v.string(),
  }).index('por_usuario', ['user_id']).index('por_endpoint', ['endpoint']),
  rate_limits: defineTable({ chave: v.string(), janela: v.number(), n: v.number() }).index('por_chave', ['chave', 'janela']).index('por_janela', ['janela']),
  audit_log: defineTable({
    ator_id: nulo(v.id('profiles')), ator_nome: texto, acao: v.string(), entidade: v.string(), entidade_id: texto,
    antes: v.optional(v.any()), depois: v.optional(v.any()), created_at: v.string(),
  }).index('por_criacao', ['created_at']),

  /** Área IA do painel: alteração que a IA preparou e que só roda quando o ADM confirma (prévia antes → depois). */
  ia_propostas: defineTable({
    criado_por: v.id('profiles'),
    status: v.union(v.literal('pendente'), v.literal('executando'), v.literal('executada'), v.literal('cancelada'), v.literal('falhou')),
    titulo: v.string(),
    /** Uma linha por item da prévia; `acao` é a chamada que roda na confirmação; `esperado` = valores lidos na prévia. */
    itens: v.array(v.object({ rotulo: v.string(), antes: v.string(), depois: v.string(), acao: v.any(), esperado: v.optional(v.any()), imagens: v.optional(v.array(v.string())) })),
    resultado: v.optional(v.any()),
    expira_em: v.string(), created_at: v.string(), executada_em: data,
  }).index('por_criacao', ['created_at']),
  /** Imagens enviadas ao chat da IA: apagadas 1 dia depois (limparAnexos), salvo as que viraram foto de produto. */
  ia_anexos: defineTable({ storage_id: v.id('_storage'), created_at: v.string() }).index('por_storage', ['storage_id']).index('por_criacao', ['created_at']),

  // ───────────── Rifinha ─────────────
  /** Documento único: quantidade de números, prêmios, Pix e contato do comprovante. */
  rifinha_config: defineTable({
    total: v.number(), premios: nulo(v.array(v.string())), preco: numero,
    pix_tipo: texto, pix_chave: texto, pix_recebedor: texto, pix_cidade: texto, pix_banco: texto,
    contato_nome: texto, contato_whatsapp: texto, updated_at: v.string(),
  }),
  /** Número ocupado (reservado ou pago). Livre = sem linha. Único por número (garantido nas mutações). */
  rifinha_numeros: defineTable({
    numero: v.number(), nome: v.string(), telefone: v.string(), pago: v.boolean(), created_at: v.string(), expira_em: data,
    /** Quando e quanto foi pago (o caixa usa). Números pagos antes desta coluna não têm data: ficam fora do caixa. */
    pago_em: data, pago_valor: numero, pago_por: nulo(v.id('profiles')),
  }).index('por_numero', ['numero']).index('por_telefone', ['telefone']).index('por_expira', ['pago', 'expira_em']),
  rifinha_expiradas: defineTable({
    numero: v.number(), nome: v.string(), telefone: v.string(), reservado_em: v.string(), expirou_em: v.string(),
  }).index('por_expirou', ['expirou_em']),

  // ───────────── Lista misteriosa ─────────────
  sorteio_participantes: defineTable({ nome: v.string(), telefone: v.string(), created_at: v.string() })
    .index('por_telefone', ['telefone']).index('por_criacao', ['created_at']),

  // ───────────── migração da v1 (temporário: apagado depois da virada) ─────────────
  migracao_bruto: defineTable({ tabela: v.string(), linhas: v.any(), recebido_em: v.string() }).index('por_tabela', ['tabela']),

  // ───────────── Ações no grupo (arremates) ─────────────
  arremate_padroes: defineTable({
    nome: v.string(), descricao: v.string(), instrucoes: v.string(), ativo: v.boolean(), ordem: v.number(), created_at: v.string(), legado_id: legado,
  }).index('por_legado', ['legado_id']),
  arremate_dinamicas: defineTable({
    data: v.string(), nome: v.string(), status: v.string(), criado_por: nulo(v.id('profiles')), padrao_id: nulo(v.id('arremate_padroes')),
    created_at: v.string(), legado_id: legado,
  }).index('por_data', ['data']).index('por_legado', ['legado_id']),
  arremate_itens: defineTable({
    dinamica_id: v.id('arremate_dinamicas'), product_id: nulo(v.id('products')), nome: v.string(), apelidos: v.array(v.string()),
    qtd_disponivel: v.number(), preco: v.number(), ordem: v.number(), created_at: v.string(), legado_id: legado,
  }).index('por_dinamica', ['dinamica_id']).index('por_legado', ['legado_id']),
  arremate_folhas: defineTable({
    dinamica_id: v.id('arremate_dinamicas'), origem: v.string(), foto_path: texto, foto_storage: v.optional(v.id('_storage')),
    foto_tipo: texto, foto_hash: texto, status: v.string(), leitura: v.optional(v.any()), erro: texto, modelo: texto,
    confirmada_em: data, confirmada_por: nulo(v.id('profiles')), criado_por: nulo(v.id('profiles')), created_at: v.string(), legado_id: legado,
  }).index('por_dinamica', ['dinamica_id']).index('por_hash', ['foto_hash']).index('por_legado', ['legado_id']),
  arremate_vendas: defineTable({
    dinamica_id: v.id('arremate_dinamicas'), folha_id: nulo(v.id('arremate_folhas')), item_id: nulo(v.id('arremate_itens')),
    product_id: nulo(v.id('products')), produto_nome: v.string(), cliente: v.string(), qtd: v.number(), preco_unit: v.number(),
    valor: v.number(), linha_ref: v.string(), data: v.string(), grupo: texto, obs: texto, criado_por: nulo(v.id('profiles')), created_at: v.string(),
  }).index('por_dinamica', ['dinamica_id']).index('por_data', ['data']).index('por_folha', ['folha_id']),
})
