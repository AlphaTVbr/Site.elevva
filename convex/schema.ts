/**
 * Banco da versão 2 (Convex). Mesmas informações da versão 1 (Supabase), reorganizadas para evitar os erros que tivemos:
 * - Rifinha: a RESERVA é um registro próprio (status + prazo decididos só no servidor). O valor a pagar sai da reserva,
 *   nunca da tela — impossível cobrar de novo um número já pago.
 * - Custo do produto fica numa tabela separada: só funções de ADM leem (nunca vaza para a loja).
 * - Fotos guardadas JÁ REDUZIDAS (o envio reduz antes de subir) e servidas por CDN.
 * - `legadoId` guarda o id da versão 1 para a cópia dos dados (e conferência linha a linha).
 * Valores em reais são números com 2 casas (arredondados nas funções); datas em milissegundos (Date.now()).
 */
import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

const legado = v.optional(v.string())
export const papel = v.union(v.literal('admin'), v.literal('vendedor'))
export const formaPagamento = v.union(v.literal('pix'), v.literal('credito'))
export const entrega = v.union(v.literal('motoboy'), v.literal('sedex'), v.literal('a_combinar'))
// mesmas situações da versão 1 (para a cópia dos pedidos ser direta)
export const statusPedido = v.union(
  v.literal('recebido'), v.literal('aguardando_atendimento'), v.literal('em_atendimento'), v.literal('aguardando_pagamento'),
  v.literal('pago'), v.literal('aguardando_entrega'), v.literal('em_entrega'), v.literal('enviado'), v.literal('entregue'),
  v.literal('cancelado'), v.literal('reserva_expirada'),
)
export const canal = v.union(v.literal('site'), v.literal('vendedor'), v.literal('link'))
const endereco = v.object({
  cep: v.string(), logradouro: v.string(), numero: v.string(), complemento: v.optional(v.string()),
  bairro: v.string(), cidade: v.string(), uf: v.string(), referencia: v.optional(v.string()),
})

export default defineSchema({
  // ---------------- equipe ----------------
  perfis: defineTable({
    userId: v.optional(v.string()),          // id do login (Convex Auth)
    nome: v.string(), email: v.optional(v.string()), papel, whatsapp: v.optional(v.string()),
    ativo: v.boolean(), vende: v.boolean(), ausente: v.boolean(), ausenteDesde: v.optional(v.number()),
    fotoId: v.optional(v.id('_storage')), removidoEm: v.optional(v.number()), legadoId: legado,
  }).index('por_user', ['userId']).index('por_email', ['email']),

  // ---------------- catálogo ----------------
  categorias: defineTable({ nome: v.string(), slug: v.string(), icone: v.string(), ordem: v.number(), ativo: v.boolean(), legadoId: legado })
    .index('por_slug', ['slug']).index('por_ordem', ['ordem']),
  produtos: defineTable({
    categoriaId: v.optional(v.id('categorias')), nome: v.string(), slug: v.string(), descricao: v.string(),
    apresentacao: v.optional(v.string()), preco: v.number(), qtdAtacado: v.optional(v.number()), precoAtacado: v.optional(v.number()),
    estoque: v.number(), estoqueMinimo: v.number(), ativo: v.boolean(), destaque: v.boolean(), ordem: v.number(), cor: v.string(),
    pesoG: v.optional(v.number()), alturaCm: v.optional(v.number()), larguraCm: v.optional(v.number()), comprimentoCm: v.optional(v.number()),
    legadoId: legado,
  }).index('por_slug', ['slug']).index('por_ativo_ordem', ['ativo', 'ordem']),
  custos: defineTable({ produtoId: v.id('produtos'), custo: v.number() }).index('por_produto', ['produtoId']),   // só ADM
  fotos: defineTable({ produtoId: v.id('produtos'), arquivoId: v.id('_storage'), ordem: v.number() }).index('por_produto', ['produtoId', 'ordem']),
  movimentosEstoque: defineTable({
    produtoId: v.id('produtos'), delta: v.number(), motivo: v.string(), custoUnitario: v.optional(v.number()),
    pedidoId: v.optional(v.id('pedidos')), perfilId: v.optional(v.id('perfis')), centroId: v.optional(v.id('centros')),
  }).index('por_produto', ['produtoId']),

  // ---------------- clientes e pedidos ----------------
  clientes: defineTable({
    telefone: v.string(), nome: v.string(), documento: v.optional(v.string()), endereco: v.optional(endereco), legadoId: legado,
  }).index('por_telefone', ['telefone']),
  pedidos: defineTable({
    codigo: v.string(), clienteId: v.optional(v.id('clientes')), clienteNome: v.string(), clienteTelefone: v.string(),
    clienteDocumento: v.optional(v.string()), endereco: v.optional(endereco), canal, linkToken: v.optional(v.string()),
    status: statusPedido, formaPagamento, parcelas: v.number(),
    subtotal: v.number(), descontoPct: v.number(), total: v.number(),
    entrega, frete: v.optional(v.object({
      servico: v.optional(v.string()), valor: v.optional(v.number()), prazoDias: v.optional(v.number()), provedor: v.optional(v.string()),
      centroId: v.optional(v.id('centros')), centroNome: v.optional(v.string()), distanciaKm: v.optional(v.number()),
      combinadoValor: v.optional(v.number()), combinadoMeio: v.optional(v.string()), pendente: v.boolean(), pendenteMotivo: v.optional(v.string()),
    })),
    reservadoAte: v.optional(v.number()), observacao: v.optional(v.string()),
    vendedorId: v.optional(v.id('perfis')), responsavelId: v.optional(v.id('perfis')), assumidoEm: v.optional(v.number()),
    primeiroContatoEm: v.optional(v.number()),
    pagamento: v.optional(v.object({ valor: v.number(), forma: formaPagamento, produtos: v.optional(v.number()), frete: v.optional(v.number()), por: v.optional(v.id('perfis')), em: v.number() })),
    rastreio: v.optional(v.string()), envioLiberadoEm: v.optional(v.number()),
    etiqueta: v.optional(v.object({ id: v.optional(v.string()), status: v.optional(v.string()), servico: v.optional(v.string()), valor: v.optional(v.number()), em: v.optional(v.number()), erro: v.optional(v.string()) })),
    atualizadoEm: v.number(), legadoId: legado,
  }).index('por_codigo', ['codigo']).index('por_status', ['status']).index('por_responsavel', ['responsavelId', 'status'])
    .index('por_telefone', ['clienteTelefone']),
  itensPedido: defineTable({ pedidoId: v.id('pedidos'), produtoId: v.optional(v.id('produtos')), nome: v.string(), qtd: v.number(), precoUnit: v.number(), custoUnit: v.number() })
    .index('por_pedido', ['pedidoId']),
  historicoPedido: defineTable({ pedidoId: v.id('pedidos'), de: v.optional(statusPedido), para: statusPedido, perfilId: v.optional(v.id('perfis')), nota: v.optional(v.string()) })
    .index('por_pedido', ['pedidoId']),
  linksPedido: defineTable({
    token: v.string(), vendedorId: v.id('perfis'), itens: v.array(v.object({ produtoId: v.id('produtos'), qtd: v.number() })),
    formaPagamento: v.optional(formaPagamento), parcelas: v.optional(v.number()), expiraEm: v.number(), usadoEm: v.optional(v.number()), pedidoId: v.optional(v.id('pedidos')),
  }).index('por_token', ['token']),
  metas: defineTable({ vendedorId: v.optional(v.id('perfis')), periodo: v.string(), inicio: v.string(), valor: v.number(), metrica: v.string(), ativo: v.boolean(), notificadaEm: v.optional(v.number()) }),

  // ---------------- frete ----------------
  centros: defineTable({
    nome: v.string(), cep: v.string(), endereco: v.optional(endereco), lat: v.optional(v.number()), lng: v.optional(v.number()),
    ativo: v.boolean(), ordem: v.number(), raioMotoboyKm: v.number(), responsavelId: v.optional(v.id('perfis')), substitutaId: v.optional(v.id('perfis')),
    jadlogPainel: v.boolean(), legadoId: legado,
  }),
  cotacoes: defineTable({ chave: v.string(), cep: v.string(), resultado: v.any(), expiraEm: v.number() }).index('por_chave', ['chave']),
  errosFrete: defineTable({ etapa: v.string(), cep: v.optional(v.string()), centroId: v.optional(v.id('centros')), provedor: v.optional(v.string()), mensagem: v.string(), detalhe: v.optional(v.any()), pedidoId: v.optional(v.id('pedidos')) }),
  cepGeo: defineTable({ cep: v.string(), lat: v.number(), lng: v.number(), fonte: v.string() }).index('por_cep', ['cep']),

  // ---------------- configurações (um documento só) ----------------
  configuracoes: defineTable({
    nomeLoja: v.string(), whatsappLoja: v.string(), raioMotoboyKm: v.number(), reservaHoras: v.number(), maxParcelas: v.number(),
    conteudo: v.any(), mensagemContato: v.string(), horarioComercial: v.any(), resumoDiarioHora: v.number(), fatorRota: v.number(),
    cotacaoCacheMin: v.number(), freteProvedor: v.string(), pushForaHorario: v.boolean(), lembreteAssumirMin: v.number(),
    pacote: v.object({ pesoG: v.number(), alturaCm: v.number(), larguraCm: v.number(), comprimentoCm: v.number() }),
    centroPadraoId: v.optional(v.id('centros')),
  }),
  fechamentos: defineTable({ dia: v.string(), descricao: v.string() }).index('por_dia', ['dia']),

  // ---------------- avisos, segurança, auditoria ----------------
  avisos: defineTable({
    tipo: v.string(), titulo: v.string(), corpo: v.string(), url: v.optional(v.string()), urgente: v.boolean(),
    destinatarioId: v.optional(v.id('perfis')), excluirId: v.optional(v.id('perfis')), enviarApos: v.optional(v.number()),
    enviadoEm: v.optional(v.number()), erro: v.optional(v.string()),
  }).index('por_enviado', ['enviadoEm']),
  inscricoesPush: defineTable({ perfilId: v.id('perfis'), endpoint: v.string(), p256dh: v.string(), auth: v.string(), userAgent: v.optional(v.string()) })
    .index('por_perfil', ['perfilId']).index('por_endpoint', ['endpoint']),
  limites: defineTable({ chave: v.string(), janela: v.number(), n: v.number() }).index('por_chave', ['chave', 'janela']),
  auditoria: defineTable({ atorId: v.optional(v.id('perfis')), atorNome: v.optional(v.string()), acao: v.string(), entidade: v.string(), entidadeId: v.optional(v.string()), antes: v.optional(v.any()), depois: v.optional(v.any()) }),

  // ---------------- Rifinha ----------------
  rifinhaConfig: defineTable({
    total: v.number(), preco: v.number(), maxPorTelefone: v.number(), prazoMin: v.number(), premios: v.array(v.string()),
    pix: v.optional(v.object({ tipo: v.string(), chave: v.string(), recebedor: v.string(), cidade: v.string(), banco: v.optional(v.string()) })),
    contatoNome: v.optional(v.string()), contatoWhatsapp: v.optional(v.string()),
  }),
  /** Uma reserva = um pedido de números de UMA pessoa. Paga ou expira inteira; o valor é sempre números × preço. */
  rifinhaReservas: defineTable({
    nome: v.string(), telefone: v.string(), numeros: v.array(v.number()), valor: v.number(),
    status: v.union(v.literal('aguardando'), v.literal('paga'), v.literal('expirada'), v.literal('cancelada')),
    expiraEm: v.number(), pagaEm: v.optional(v.number()), pagaPor: v.optional(v.id('perfis')), expiradaEm: v.optional(v.number()),
  }).index('por_status', ['status', 'expiraEm']).index('por_telefone', ['telefone', 'status']),
  /** Número ocupado (aguardando ou pago) aponta para a reserva. Número livre = sem linha aqui. Único por número. */
  rifinhaNumeros: defineTable({ numero: v.number(), reservaId: v.id('rifinhaReservas') }).index('por_numero', ['numero']).index('por_reserva', ['reservaId']),

  // ---------------- Lista misteriosa ----------------
  sorteioParticipantes: defineTable({ nome: v.string(), telefone: v.string() }).index('por_telefone', ['telefone']),

  // ---------------- Ações no grupo (arremates) ----------------
  arrematePadroes: defineTable({ nome: v.string(), descricao: v.string(), instrucoes: v.string(), ativo: v.boolean(), ordem: v.number() }),
  arremateDinamicas: defineTable({ data: v.string(), nome: v.string(), status: v.string(), criadoPor: v.optional(v.id('perfis')), padraoId: v.optional(v.id('arrematePadroes')) }),
  arremateItens: defineTable({ dinamicaId: v.id('arremateDinamicas'), produtoId: v.optional(v.id('produtos')), nome: v.string(), apelidos: v.array(v.string()), qtdDisponivel: v.number(), preco: v.number(), ordem: v.number() })
    .index('por_dinamica', ['dinamicaId']),
  arremateFolhas: defineTable({
    dinamicaId: v.id('arremateDinamicas'), origem: v.string(), fotoId: v.optional(v.id('_storage')), fotoHash: v.optional(v.string()),
    status: v.string(), leitura: v.optional(v.any()), erro: v.optional(v.string()), modelo: v.optional(v.string()),
    confirmadaEm: v.optional(v.number()), confirmadaPor: v.optional(v.id('perfis')), criadoPor: v.optional(v.id('perfis')),
  }).index('por_dinamica', ['dinamicaId']),
  arremateVendas: defineTable({
    dinamicaId: v.id('arremateDinamicas'), folhaId: v.optional(v.id('arremateFolhas')), itemId: v.optional(v.id('arremateItens')), produtoId: v.optional(v.id('produtos')),
    produtoNome: v.string(), cliente: v.string(), qtd: v.number(), precoUnit: v.number(), valor: v.number(), linhaRef: v.string(), data: v.string(),
    grupo: v.optional(v.string()), obs: v.optional(v.string()), criadoPor: v.optional(v.id('perfis')),
  }).index('por_dinamica', ['dinamicaId']),
})
