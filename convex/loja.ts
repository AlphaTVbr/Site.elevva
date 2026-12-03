/**
 * Loja (público): configurações, catálogo, reservas, horário, link de pedido, cliente recorrente e criação do pedido.
 * `criarPedido` e `consultarCliente` são internas: o site chama pelas rotas HTTP (convex/http.ts), que conhecem o IP
 * e aplicam o limite anti-abuso.
 */
import { ConvexError, v } from 'convex/values'
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { agora, ehAdmin, perfilLogado } from './lib/acesso'
import { avisar, config, dentroDoLimite, expediente, historico, moverEstoque } from './lib/base'
import { CONFIG_PADRAO } from './lib/configuracoes'
import { saida } from './lib/doc'
import {
  abertoEm, brl, brPhone, cent, chaveCarrinho, digitos, opcoesOferta, precoDaLinha, primeiroNome, proximaAbertura, somarMinutosUteis, telefoneValido,
} from './lib/regras'
import { estaAberto, recusaLink, STATUS_ABERTOS, totalDoPedido } from './lib/pedido'

const COLUNAS_PUBLICAS = ['nome_loja', 'whatsapp_loja', 'horario_comercial', 'max_parcelas', 'reserva_horas', 'raio_motoboy_km',
  'conteudo', 'mensagem_contato', 'updated_at'] as const

/** Configurações. Visitante só recebe as colunas públicas (origem, frete e rotinas internas ficam com a equipe). */
export const configuracoes = query({
  args: {},
  handler: async (ctx) => {
    const s = await config(ctx)
    const { _id, _creationTime, ...tudo } = s
    void _id; void _creationTime
    if (await perfilLogado(ctx)) return tudo
    return Object.fromEntries(COLUNAS_PUBLICAS.map((k) => [k, tudo[k] ?? null]))
  },
})

/** Cria o documento de configurações (banco novo). Não faz nada se já existir. */
export const iniciarConfig = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await ctx.db.query('settings').first()) return 'já existe'
    await ctx.db.insert('settings', { ...CONFIG_PADRAO, updated_at: agora() })
    return 'criado'
  },
})

/**
 * Instante usado pelas consultas que dependem do relógio. O Convex guarda o resultado de uma consulta em cache e só a
 * recalcula quando os dados lidos mudam — então `Date.now()` sozinho podia ficar "congelado" (loja aberta depois de
 * fechar, link vencido aparecendo válido). O site manda a hora arredondada ao minuto (`agora`), o que faz o cache valer
 * no máximo 1 minuto. Hora fora de ±10 min do relógio do servidor é ignorada.
 */
export const vAgora = v.optional(v.number())
export function momento(agoraCliente: number | undefined) {
  const real = Date.now()
  return agoraCliente != null && Math.abs(agoraCliente - real) <= 10 * 60_000 ? agoraCliente : real
}

export const categorias = query({
  args: { incluirInativas: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const todas = await ctx.db.query('categories').withIndex('por_ordem').collect()
    // como na v1: categoria inativa só aparece para a ADM
    const verInativas = a.incluirInativas && ehAdmin(await perfilLogado(ctx))
    return todas.filter((c) => verInativas || c.ativo).map(saida)
  },
})

/** Produtos com fotos. Inativos só para a equipe (como na v1); custo só para a ADM. */
export const produtos = query({
  args: { incluirInativos: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const todos = await ctx.db.query('products').withIndex('por_ordem').collect()
    const eu = a.incluirInativos ? await perfilLogado(ctx) : null
    const lista = todos.filter((p) => (a.incluirInativos && eu) || p.ativo)
    const adm = ehAdmin(eu)
    return await Promise.all(lista.map(async (p) => {
      const fotos = await ctx.db.query('product_images').withIndex('por_produto', (q) => q.eq('product_id', p._id)).collect()
      const out: Record<string, unknown> = {
        ...saida(p),
        images: fotos.map((f) => ({ id: f._id as string, url: f.url, storage_path: f.storage_path ?? null, ordem: f.ordem })),
      }
      if (adm) {
        const c = await ctx.db.query('product_costs').withIndex('por_produto', (q) => q.eq('product_id', p._id)).first()
        if (c) out.custo = c.custo
      }
      return out
    }))
  },
})

/** Unidades presas em pedidos abertos com reserva valendo: "Última unidade, reservada por outro cliente". */
export const reservas = query({
  args: { agora: vAgora },
  handler: async (ctx, a) => {
    const agoraIso = new Date(momento(a.agora)).toISOString()
    const porProduto = new Map<string, { qtd: number; libera_em: string }>()
    for (const st of STATUS_ABERTOS) {
      const pedidos = await ctx.db.query('orders').withIndex('por_status', (q) => q.eq('status', st)).collect()
      for (const o of pedidos) {
        if (!o.reservado_ate || o.reservado_ate <= agoraIso) continue
        for (const it of await ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', o._id)).collect()) {
          if (!it.product_id) continue
          const r = porProduto.get(it.product_id) ?? { qtd: 0, libera_em: o.reservado_ate }
          r.qtd += it.qtd
          if (o.reservado_ate < r.libera_em) r.libera_em = o.reservado_ate
          porProduto.set(it.product_id, r)
        }
      }
    }
    return [...porProduto].map(([product_id, r]) => ({ product_id, ...r }))
  },
})

export const horario = query({
  args: { agora: vAgora },
  handler: async (ctx, a) => {
    const e = await expediente(ctx)
    const ms = momento(a.agora)
    return { aberto: abertoEm(e, ms), proxima_abertura: new Date(proximaAbertura(e, ms)).toISOString() }
  },
})

export const linkPedido = query({
  args: { token: v.string(), agora: vAgora },
  handler: async (ctx, a) => {
    const l = await ctx.db.query('order_links').withIndex('por_token', (q) => q.eq('token', a.token)).first()
    if (!l) return { valid: false, motivo: 'Link não encontrado' }
    const recusa = recusaLink(l, new Date(momento(a.agora)).toISOString())
    if (recusa) return { valid: false, motivo: recusa }
    const s = await ctx.db.get(l.seller_id)
    return {
      valid: true, token: l.token, seller_id: l.seller_id as string, seller_nome: s?.nome, seller_whatsapp: s?.whatsapp ?? null,
      itens: l.itens_prefill ?? null, forma_pagamento: l.forma_pagamento_prefill ?? null, parcelas: l.parcelas_prefill ?? null,
      expira_em: l.expira_em,
    }
  },
})

/**
 * Cliente recorrente. Visitante: só o primeiro nome e a confirmação de que há endereço salvo (nada de CEP, bairro ou cidade);
 * o frete do endereço salvo é cotado no servidor pelo telefone (/loja/frete). Equipe logada: dados completos.
 * Limite de 30 consultas/10 min por IP.
 */
export const consultarCliente = internalMutation({
  args: { telefone: v.string(), ip: v.string() },
  handler: async (ctx, a) => {
    const equipe = await perfilLogado(ctx)
    if (!equipe && !(await dentroDoLimite(ctx, 'lookup:' + a.ip, 30, 600))) return { found: false }
    const c = await ctx.db.query('customers').withIndex('por_telefone', (q) => q.eq('telefone', brPhone(a.telefone))).first()
    if (!c) return { found: false }
    if (!equipe) return { found: true, nome: primeiroNome(c.nome), endereco: 'Endereço salvo no seu cadastro' }
    return {
      found: true, nome: primeiroNome(c.nome),
      endereco: `${c.bairro || 'Endereço salvo'}, ${c.cidade ?? ''}/${c.uf ?? ''} — CEP ${(c.cep ?? '').slice(0, 3)}••-•••`,
      cep: c.cep ?? null, cidade: c.cidade ?? null, uf: c.uf ?? null,
    }
  },
})

/** CEP do endereço salvo de um telefone (uso interno: cotar frete sem mostrar o CEP ao visitante). */
export const cepSalvo = internalQuery({
  args: { telefone: v.string() },
  handler: async (ctx, a) => {
    const c = await ctx.db.query('customers').withIndex('por_telefone', (q) => q.eq('telefone', brPhone(a.telefone))).first()
    return c?.cep ?? null
  },
})

// ───────────── criação do pedido ─────────────

const vItem = v.object({ product_id: v.string(), qtd: v.number() })
export const vPedidoEntrada = v.object({
  items: v.array(vItem),
  cliente: v.object({
    nome: v.optional(v.string()), telefone: v.string(), cep: v.optional(v.string()), logradouro: v.optional(v.string()),
    bairro: v.optional(v.string()), cidade: v.optional(v.string()), uf: v.optional(v.string()), numero: v.optional(v.string()),
    complemento: v.optional(v.string()), referencia: v.optional(v.string()), documento: v.optional(v.string()),
  }),
  usar_endereco_salvo: v.optional(v.boolean()),
  forma_pagamento: v.union(v.literal('pix'), v.literal('credito')),
  parcelas: v.optional(v.number()),
  seller_id: v.optional(v.union(v.string(), v.null())),
  frete_cotacao_id: v.optional(v.union(v.string(), v.null())),
  frete_opcao: v.optional(v.union(v.string(), v.null())),
  link_token: v.optional(v.union(v.string(), v.null())),
  canal: v.optional(v.string()),
  observacao: v.optional(v.union(v.string(), v.null())),
})
type PedidoEntrada = typeof vPedidoEntrada.type

const opcoesQtd = (p: Parameters<typeof opcoesOferta>[0]) => (opcoesOferta(p) ?? []).map((o) => o.qtd).join(', ')
const corta = (t: string | undefined | null, n: number) => (t == null ? null : String(t).slice(0, n))

async function novoCodigo(ctx: MutationCtx) {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(3))
    const c = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
    if (!(await ctx.db.query('orders').withIndex('por_codigo', (q) => q.eq('codigo', c)).first())) return c
  }
}

type Frete = {
  entrega: 'motoboy' | 'sedex' | 'a_combinar'; valor: number | null; prazo: number | null; servico: string | null; provedor: string | null
  km: number | null; centro: Id<'shipping_centers'> | null; pendente: boolean; motivo: string | null
}

/** Folga depois do vencimento da cotação da Uber (o cliente ainda está preenchendo; a margem cobre a variação). */
const UBER_TOLERANCIA_MIN = 10

/**
 * Motoboy com preço da Uber (valor com margem): entra no total como o Sedex. Sem preço, fica "a combinar" (fora do total).
 * Cotação da Uber vencida (além da folga) → pendente, para a equipe confirmar o valor.
 */
function freteMotoboy(f: Frete, u: any, pend: (motivo: string) => Frete): Frete {
  if (!u || !(Number(u.valor) > 0)) return f
  if (Date.parse(u.expira_em) + UBER_TOLERANCIA_MIN * 60_000 < Date.now()) return { ...pend('Cotação do motoboy (Uber) vencida'), km: f.km, centro: f.centro }
  return { ...f, valor: Number(u.valor), servico: u.provedor === 'teste' ? 'Uber (simulado)' : 'Uber', provedor: String(u.provedor ?? 'uber') }
}

/** Decide o frete do pedido SÓ a partir da cotação guardada no servidor (o valor nunca vem do navegador). */
function freteDaCotacao(q: Doc<'shipping_quotes'> | null, cep: string, itens: { product_id: string; qtd: number }[],
  canal: string, opcao: string | null | undefined, normCentro: (id: unknown) => Id<'shipping_centers'> | null): Frete {
  const f: Frete = { entrega: 'a_combinar', valor: null, prazo: null, servico: null, provedor: null, km: null, centro: null, pendente: false, motivo: null }
  const pend = (motivo: string) => ({ ...f, pendente: true, motivo })
  const r = q?.resultado as any
  if (!q) return pend('Pedido sem cotação de frete')
  if (q.valido_ate && q.valido_ate < agora()) return pend('Cotação de frete vencida')
  if (q.cep_destino !== cep) return pend('CEP do pedido diferente do CEP cotado')
  if (r?.pacote_fixo !== true && q.itens_chave !== chaveCarrinho(itens)) return pend('Carrinho mudou depois da cotação')
  if (r?.modalidade === 'opcoes') {
    if (canal !== 'vendedor') return pend('Cotação do painel usada fora do painel')
    if (opcao === 'motoboy' && r.motoboy && typeof r.motoboy === 'object') {
      return freteMotoboy({ ...f, entrega: 'motoboy', centro: normCentro(r.motoboy.centro?.id), km: Number(r.motoboy.distancia_km) }, r.motoboy.uber, pend)
    }
    const o = (r.opcoes ?? []).find((x: any) => x.key === opcao)
    if (!o) return pend('Frete a combinar (escolhido no painel)')
    return { ...f, entrega: 'sedex', valor: Number(o.valor), prazo: Number(o.prazo_dias), servico: o.servico, provedor: o.provedor,
      km: o.distancia_km == null ? null : Number(o.distancia_km), centro: normCentro(o.centro?.id) }
  }
  const modalidade = r?.modalidade === 'motoboy' || r?.modalidade === 'sedex' ? r.modalidade : 'a_combinar'
  const km = r?.distancia_km == null ? null : Number(r.distancia_km)
  if (modalidade === 'motoboy') return freteMotoboy({ ...f, entrega: 'motoboy', km, centro: normCentro(r.centro?.id) }, r.uber, pend)
  if (modalidade === 'sedex') return { ...f, entrega: 'sedex', km, valor: Number(r.sedex?.valor), prazo: Number(r.sedex?.prazo_dias),
    servico: r.sedex?.servico ?? null, provedor: r.sedex?.provedor ?? null }
  return { ...pend(r?.motivo || 'Frete a definir'), km }
}

/** Regras da função create_order da v1. Usada pelo site (via HTTP) e pelo painel (convex/pedidos.ts). */
export async function criarPedidoInterno(ctx: MutationCtx, p: PedidoEntrada, ip: string | null) {
  const eu = await perfilLogado(ctx)
  let itens = p.items
  let canal: 'site' | 'vendedor' | 'link' = 'site'
  let status: Doc<'orders'>['status'] = 'aguardando_atendimento'
  let seller: Id<'profiles'> | null = null
  let link: Doc<'order_links'> | null = null
  let forma = p.forma_pagamento
  let parcelas = Math.max(1, Math.floor(p.parcelas ?? 1))
  const tel = brPhone(p.cliente.telefone)

  if (!telefoneValido(tel)) throw new ConvexError('Telefone inválido')

  if (p.canal === 'vendedor' && eu) {
    canal = 'vendedor'; status = 'aguardando_pagamento'
    seller = (eu.role === 'admin' && p.seller_id && ctx.db.normalizeId('profiles', p.seller_id)) || eu._id
  } else if (p.link_token) {
    link = await ctx.db.query('order_links').withIndex('por_token', (q) => q.eq('token', p.link_token!)).first()
    if (!link) throw new ConvexError('Link de pedido inválido ou expirado')
    const recusa = recusaLink(link, agora())
    if (recusa) throw new ConvexError(recusa)
    canal = 'link'; status = 'recebido'; seller = link.seller_id
    if (link.itens_prefill) itens = link.itens_prefill
    if (link.forma_pagamento_prefill) forma = link.forma_pagamento_prefill
    if (link.parcelas_prefill) parcelas = link.parcelas_prefill
  }
  if (forma === 'pix') parcelas = 1
  const s = await config(ctx)
  // parcelas: inteiro entre 1 e o máximo configurado (o navegador não decide isso)
  if (!Number.isInteger(parcelas) || parcelas < 1) parcelas = 1
  if (parcelas > s.max_parcelas) throw new ConvexError(`O máximo de parcelas é ${s.max_parcelas}x`)
  if (!itens?.length) throw new ConvexError('Carrinho vazio')

  // proteção do site público: no máximo 3 pedidos em aberto por telefone e 20 pedidos/hora por IP
  if (canal !== 'vendedor' && !eu) {
    const abertos = (await ctx.db.query('orders').withIndex('por_telefone', (q) => q.eq('cliente_telefone', tel)).collect())
      .filter((o) => estaAberto(o.status)).length
    if (abertos >= 3) throw new ConvexError('Você já tem pedidos em aberto com este telefone. Fale com a loja pelo WhatsApp para finalizar.')
    if (!(await dentroDoLimite(ctx, 'pedido:' + (ip ?? 'desconhecido'), 20, 3600))) {
      throw new ConvexError('Muitos pedidos em pouco tempo. Tente de novo em alguns minutos ou fale com a loja pelo WhatsApp.')
    }
    // freio global: cada pedido reserva estoque; se alguém espalhar pedidos falsos por muitos IPs, o total por hora tem teto
    if (!(await dentroDoLimite(ctx, 'pedido:global', 40, 3600))) {
      throw new ConvexError('Estamos com muitos pedidos neste momento. Fale com a loja pelo WhatsApp para finalizar o seu.')
    }
  }

  // cliente: reaproveita o endereço salvo ou grava/atualiza o informado
  const c = p.cliente
  let cliente = await ctx.db.query('customers').withIndex('por_telefone', (q) => q.eq('telefone', tel)).first()
  if (!(cliente && p.usar_endereco_salvo)) {
    const nome = (c.nome ?? '').trim()
    if (nome.length < 2) throw new ConvexError('Informe o nome')
    const dados = {
      nome: nome.slice(0, 120), cep: digitos(c.cep), logradouro: corta(c.logradouro, 200), bairro: corta(c.bairro, 120),
      cidade: corta(c.cidade, 120), uf: corta(c.uf, 2), numero: corta(c.numero, 30), complemento: corta(c.complemento, 200),
      referencia: corta(c.referencia, 300), updated_at: agora(),
    }
    if (cliente && canal !== 'vendedor' && !eu) {
      // site público: o cadastro de um cliente existente NÃO é sobrescrito por quem só digitou o telefone dele;
      // o endereço informado vale só para este pedido (a equipe atualiza o cadastro se for o caso)
      cliente = { ...cliente, ...dados }
    } else if (cliente) { await ctx.db.patch(cliente._id, dados); cliente = (await ctx.db.get(cliente._id))! }
    else cliente = (await ctx.db.get(await ctx.db.insert('customers', { telefone: tel, documento: null, created_at: agora(), ...dados })))!
  }

  // frete
  const cotId = p.frete_cotacao_id ? ctx.db.normalizeId('shipping_quotes', p.frete_cotacao_id) : null
  const cot = cotId ? await ctx.db.get(cotId) : null
  const fr = freteDaCotacao(cot, digitos(cliente.cep), itens, canal, p.frete_opcao,
    (id) => (typeof id === 'string' ? ctx.db.normalizeId('shipping_centers', id) : null))
  if (fr.pendente) { fr.entrega = 'a_combinar'; fr.valor = null; fr.centro = null }
  const centro = fr.centro ? await ctx.db.get(fr.centro) : null

  const exp = await expediente(ctx, s)
  const ms = Date.now()
  const resp = canal === 'site' ? null : seller
  const codigo = await novoCodigo(ctx)
  const endereco = { cep: cliente.cep, logradouro: cliente.logradouro, bairro: cliente.bairro, cidade: cliente.cidade, uf: cliente.uf,
    numero: cliente.numero, complemento: cliente.complemento, referencia: cliente.referencia }

  const orderId = await ctx.db.insert('orders', {
    codigo, customer_id: cliente._id, cliente_nome: cliente.nome, cliente_telefone: tel, endereco,
    seller_id: canal === 'site' ? null : seller, canal, link_token: link?.token ?? null, status, forma_pagamento: forma, parcelas,
    subtotal: 0, desconto_pct: 0, total: 0, entrega: fr.entrega, distancia_km: fr.km,
    frete_sedex_valor: fr.valor, frete_sedex_servico: fr.servico, frete_sedex_prazo_dias: fr.prazo, frete_provedor: fr.provedor,
    frete_cotacao_id: cot?._id ?? null, frete_cotacao: cot?.resultado ?? null,
    envio_centro_id: centro?._id ?? null, envio_centro_nome: centro?.nome ?? null, frete_pendente: fr.pendente, frete_pendente_motivo: fr.motivo,
    responsavel_id: resp, atribuicao_motivo: resp ? 'vendedor_do_pedido' : null, atribuido_em: resp ? agora() : null,
    reservado_ate: new Date(somarMinutosUteis(exp, ms, s.reserva_horas * 60)).toISOString(),
    observacao: corta(p.observacao, 1000), created_at: agora(), updated_at: agora(),
  })

  // itens: confere estoque, aplica o preço do banco (nunca o da tela) e reserva
  let sub = 0
  const nomes: string[] = []
  for (const it of itens) {
    const qtd = Math.floor(Number(it.qtd))
    if (!(qtd >= 1)) throw new ConvexError('Quantidade inválida')
    const pid = ctx.db.normalizeId('products', it.product_id)
    const pr = pid && (await ctx.db.get(pid))
    if (!pr || !pr.ativo) throw new ConvexError('Produto indisponível')
    if (pr.estoque < qtd) throw new ConvexError(`Estoque insuficiente: ${pr.nome} (disponível: ${pr.estoque})`)
    // oferta progressiva: a quantidade tem que ser uma das opções; o total é o do pacote (não preço × qtd)
    const linha = precoDaLinha(pr, qtd)
    if (!linha) throw new ConvexError(`${pr.nome}: escolha uma das opções de oferta (${opcoesQtd(pr)} unidades)`)
    const custo = (await ctx.db.query('product_costs').withIndex('por_produto', (q) => q.eq('product_id', pr._id)).first())?.custo ?? null
    await moverEstoque(ctx, pr, -qtd, { motivo: 'reserva', custo_unitario: custo, order_id: orderId, user_id: eu?._id ?? null })
    await ctx.db.insert('order_items', { order_id: orderId, product_id: pr._id, nome: pr.nome, qtd, preco_unit: linha.preco_unit,
      preco_total: linha.preco_total, oferta: linha.oferta, custo_unit: custo ?? 0 })
    sub += linha.preco_total
    nomes.push(`${qtd}x ${pr.nome}`)
  }
  sub = cent(sub)
  const total = totalDoPedido({ subtotal: sub, frete_sedex_valor: fr.valor })
  await ctx.db.patch(orderId, { subtotal: sub, total })
  await historico(ctx, orderId, null, status, eu?._id ?? null, canal)
  if (fr.pendente) {
    await ctx.db.insert('shipping_errors', { etapa: 'pedido', cep: digitos(cliente.cep), centro_id: null, provedor: null,
      mensagem: 'Pedido com frete a definir: ' + fr.motivo, detalhe: { codigo, cotacao_id: cot?._id ?? null }, order_id: orderId, created_at: agora() })
  }
  if (link) await ctx.db.patch(link._id, { usado_em: agora(), order_id: orderId })

  // aviso para as ADMs (fora do horário comercial, espera a próxima abertura se assim configurado)
  const entregaTxt = fr.entrega === 'sedex' ? 'Sedex' : fr.entrega === 'motoboy' ? 'Motoboy' : 'Frete a definir'
  const apos = !abertoEm(exp, ms) && !s.push_fora_horario ? new Date(proximaAbertura(exp, ms)).toISOString() : null
  if (canal === 'site') {
    await avisar(ctx, { tipo: 'novo_pedido', titulo: `🛒 Novo pedido no site · ${brl(total)}`,
      corpo: `Aguardando atendimento · ${entregaTxt} · ${forma === 'pix' ? 'Pix' : 'Crédito'}\n${nomes.join(', ')}`,
      url: `/painel/pedidos?id=${orderId}`, payload: { order_id: orderId }, enviar_apos: apos })
  } else {
    const vend = seller ? await ctx.db.get(seller) : null
    await avisar(ctx, { tipo: 'novo_pedido', titulo: `💰 Nova venda · ${primeiroNome(cliente.nome)}`,
      corpo: `${vend?.nome ?? 'Sem vendedor'} · ${nomes.join(', ')} · ${brl(total)} · ${entregaTxt}`,
      url: `/painel/pedidos?id=${orderId}`, payload: { order_id: orderId }, enviar_apos: apos })
  }

  const o = (await ctx.db.get(orderId))!
  return {
    id: orderId as string, codigo, total, subtotal: sub, seller_id: o.seller_id ?? null, forma_pagamento: forma, parcelas,
    reservado_ate: o.reservado_ate!, entrega: fr.entrega, frete_pendente: fr.pendente, frete_valor: fr.valor, frete_prazo_dias: fr.prazo,
    // visitante só recebe o primeiro nome (o telefone pode ser de outra pessoa: nunca devolver o nome completo do cadastro)
    status, cliente: { nome: eu ? cliente.nome : primeiroNome(cliente.nome) },
  }
}

export const criarPedido = internalMutation({
  args: { pedido: vPedidoEntrada, ip: v.string() },
  handler: (ctx, a) => criarPedidoInterno(ctx, a.pedido, a.ip),
})

/** Limite anti-abuso usado pelas rotas HTTP (ex.: 40 cotações de frete a cada 10 min por IP). */
export const limite = internalMutation({
  args: { chave: v.string(), limite: v.number(), janelaSeg: v.number() },
  handler: async (ctx, a) => (await perfilLogado(ctx)) !== null || (await dentroDoLimite(ctx, a.chave, a.limite, a.janelaSeg)),
})

/** Equipe (painel, canal "vendedor"): não precisa de IP nem de limite. */
export const criarPedidoEquipe = mutation({
  args: { pedido: vPedidoEntrada },
  handler: async (ctx, a) => {
    if (!(await perfilLogado(ctx))) throw new ConvexError('Sem permissão para esta ação')
    return criarPedidoInterno(ctx, { ...a.pedido, canal: 'vendedor' }, null)
  },
})
