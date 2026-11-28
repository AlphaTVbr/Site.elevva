/**
 * Pedidos no painel (equipe). Regras traduzidas das funções da v1: set_order_status, confirm_payment, extend_reservation,
 * apply_discount, set_shipping_record, resolve_shipping_pending, assume_order, choose_center, release_shipment, set_tracking,
 * register_first_contact, reassign_order, registrar_pedido_painel, registrar_mensagem_rastreio, create_order_link.
 *
 * Quem vê um pedido: ADM; quem vendeu ou é responsável; e qualquer pessoa da equipe enquanto é um pedido do site
 * aguardando alguém assumir. Quem mexe: ADM ou quem vendeu/é responsável. Liberar envio: ADM ou responsável.
 */
import { ConvexError, v } from 'convex/values'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { agora, exigirAdmin, exigirEquipe, perfilLogado, registrar } from './lib/acesso'
import { avisar, config, devolverEstoque, expediente } from './lib/base'
import { saida } from './lib/doc'
import { brl, diaSP, estaPago, minutosUteisEntre, primeiroNome, ROTULO_STATUS, somarMinutosUteis } from './lib/regras'
import { limitesISO, verificarMetas } from './lib/vendas'
import { criarPedidoInterno, momento, vAgora, vPedidoEntrada } from './loja'
import { vPay, vStatus } from './schema'

/** "Meta batida": roda logo depois do pagamento/venda, em outra transação (não atrasa nem conflita com a confirmação). */
export const verificarMetasAgendada = internalMutation({ args: {}, handler: async (ctx) => { await verificarMetas(ctx) } })

type Perfil = Doc<'profiles'>
type Pedido = Doc<'orders'>

const podeVer = (eu: Perfil, o: Pedido) => eu.role === 'admin' || o.seller_id === eu._id || o.responsavel_id === eu._id
  || (o.canal === 'site' && o.status === 'aguardando_atendimento' && !o.responsavel_id)
const podeGerenciar = (eu: Perfil, o: Pedido) => eu.role === 'admin' || o.seller_id === eu._id || o.responsavel_id === eu._id
const podeLiberar = (eu: Perfil, o: Pedido) => eu.role === 'admin' || o.responsavel_id === eu._id

async function carregar(ctx: QueryCtx | MutationCtx, id: string) {
  const oid = ctx.db.normalizeId('orders', id)
  const o = oid && (await ctx.db.get(oid))
  if (!o) throw new ConvexError('Pedido não encontrado')
  return o
}
async function gerenciavel(ctx: MutationCtx, id: string) {
  const eu = await exigirEquipe(ctx)
  const o = await carregar(ctx, id)
  if (!podeGerenciar(eu, o)) throw new ConvexError('Sem permissão para esta ação')
  return { eu, o }
}
async function historico(ctx: MutationCtx, o: Pedido, para: Pedido['status'], eu: Perfil | null, nota: string | null, de: Pedido['status'] | null = o.status) {
  await ctx.db.insert('order_status_history', { order_id: o._id, de, para, user_id: eu?._id ?? null, nota, created_at: agora() })
}
const atualizar = (ctx: MutationCtx, id: Id<'orders'>, campos: Partial<Pedido>) => ctx.db.patch(id, { ...campos, updated_at: agora() })

async function comDetalhes(ctx: QueryCtx, o: Pedido) {
  const itens = await ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', o._id)).collect()
  const hist = await ctx.db.query('order_status_history').withIndex('por_pedido', (q) => q.eq('order_id', o._id)).collect()
  return {
    ...saida(o),
    order_items: itens.map((i) => ({ ...saida(i), custo_unit: i.custo_unit ?? 0 })),
    order_status_history: hist.map(saida).sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }
}

// ───────────── leitura ─────────────

export const listar = query({
  args: {},
  handler: async (ctx) => {
    const eu = await exigirEquipe(ctx)
    const recentes = await ctx.db.query('orders').withIndex('por_criacao').order('desc').take(eu.role === 'admin' ? 500 : 2000)
    const visiveis = recentes.filter((o) => podeVer(eu, o)).slice(0, 500)
    const out = await Promise.all(visiveis.map((o) => comDetalhes(ctx, o)))
    // custo do item só para a ADM
    return eu.role === 'admin' ? out : out.map((o) => ({ ...o, order_items: o.order_items.map((i) => ({ ...i, custo_unit: undefined })) }))
  },
})

export const obter = query({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const o = await carregar(ctx, a.id)
    if (!podeVer(eu, o)) throw new ConvexError('Sem permissão para esta ação')
    const d = await comDetalhes(ctx, o)
    return eu.role === 'admin' ? d : { ...d, order_items: d.order_items.map((i) => ({ ...i, custo_unit: undefined })) }
  },
})

/** Marcador barato que muda a cada alteração em qualquer pedido (painel em tempo real). */
export const versao = query({
  args: {},
  handler: async (ctx) => {
    if (!(await perfilLogado(ctx))) return null
    const ultimo = await ctx.db.query('orders').withIndex('por_atualizacao').order('desc').first()
    return ultimo ? `${ultimo._id}|${ultimo.updated_at}` : ''
  },
})

// ───────────── status, pagamento, reserva ─────────────

export const TRANSICOES: Record<string, string[]> = {
  recebido: ['aguardando_pagamento', 'cancelado'], aguardando_atendimento: ['cancelado'], em_atendimento: ['aguardando_pagamento', 'cancelado'],
  aguardando_pagamento: ['cancelado'], pago: ['cancelado'], aguardando_entrega: ['cancelado'], em_entrega: ['entregue', 'cancelado'],
  enviado: ['entregue', 'cancelado'],
}

export const definirStatus = mutation({
  args: { id: v.string(), status: vStatus, nota: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const { eu, o } = await gerenciavel(ctx, a.id)
    if (a.status === 'em_entrega' || a.status === 'enviado') throw new ConvexError('Use "Liberar envio"')
    if (!(TRANSICOES[o.status] ?? []).includes(a.status)) {
      throw new ConvexError(`Mudança de status não permitida: ${ROTULO_STATUS[o.status]} → ${ROTULO_STATUS[a.status]}`)
    }
    if (a.status === 'cancelado') {
      await devolverEstoque(ctx, o._id, eu._id)
      await registrar(ctx, eu, 'cancelar_pedido', 'pedido', o.codigo, { status: o.status }, { status: a.status, nota: a.nota ?? null })
    }
    await atualizar(ctx, o._id, { status: a.status, ...(a.status === 'cancelado' ? { reservado_ate: null } : {}) })
    await historico(ctx, o, a.status, eu, a.nota ?? null)
  },
})

async function confirmarPagamentoInterno(ctx: MutationCtx, eu: Perfil, o: Pedido, valor: number, forma: 'pix' | 'credito') {
  if (o.status === 'aguardando_atendimento') throw new ConvexError('Assuma o pedido antes de confirmar o pagamento')
  if (!['recebido', 'em_atendimento', 'aguardando_pagamento'].includes(o.status)) {
    throw new ConvexError(`Pedido com status "${ROTULO_STATUS[o.status]}" não pode ser confirmado como pago`)
  }
  if (!(valor > 0)) throw new ConvexError('Informe o valor recebido')
  const frete = o.entrega === 'sedex' ? Math.min(o.frete_sedex_valor ?? 0, valor) : 0
  const prod = Math.round((valor - frete) * 100) / 100
  await atualizar(ctx, o._id, { status: 'pago', pago_valor: valor, pago_produtos: prod, pago_frete: frete, pago_forma: forma, pago_por: eu._id,
    pago_em: agora(), reservado_ate: null })
  await historico(ctx, o, 'pago', eu, `Recebido ${brl(valor)} via ${forma}` + (frete > 0 ? ` (produtos ${brl(prod)} + frete ${brl(frete)})` : '')
    + (Math.abs(valor - o.total) > 0.009 ? ` · atenção: ${brl(Math.abs(valor - o.total))} ${valor > o.total ? 'a mais' : 'a menos'} que o total do pedido (${brl(o.total)})` : ''))
  await registrar(ctx, eu, 'confirmar_pagamento', 'pedido', o.codigo, { status: o.status, total: o.total },
    { status: 'pago', valor_recebido: valor, produtos: prod, frete, forma })
  const vend = o.seller_id ? (await ctx.db.get(o.seller_id))?.nome : null
  await avisar(ctx, { tipo: 'pagamento_confirmado', titulo: `✅ Pagamento confirmado · ${primeiroNome(o.cliente_nome)}`,
    corpo: `${vend ?? 'Sem vendedor'} · ${brl(prod)}${frete > 0 ? ' + frete ' + brl(frete) : ''} via ${forma === 'pix' ? 'Pix' : 'crédito'} · ok de ${eu.nome}`,
    url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id } })
  await ctx.scheduler.runAfter(0, internal.pedidos.verificarMetasAgendada, {})   // fora da transação do pagamento (recalcula todas as metas)
}

export const confirmarPagamento = mutation({
  args: { id: v.string(), valor: v.number(), forma: vPay },
  handler: async (ctx, a) => {
    const { eu, o } = await gerenciavel(ctx, a.id)
    await confirmarPagamentoInterno(ctx, eu, o, a.valor, a.forma)
  },
})

export const estenderReserva = mutation({
  args: { id: v.string(), horas: v.number() },
  handler: async (ctx, a) => {
    const { eu, o } = await gerenciavel(ctx, a.id)
    if (!(a.horas >= 0.5 && a.horas <= 48)) throw new ConvexError('Informe entre 0,5 e 48 horas')
    if (!['recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento'].includes(o.status)) {
      throw new ConvexError('Só é possível estender reserva ativa')
    }
    const base = Math.max(o.reservado_ate ? Date.parse(o.reservado_ate) : Date.now(), Date.now())
    const novo = new Date(somarMinutosUteis(await expediente(ctx), base, a.horas * 60)).toISOString()
    await atualizar(ctx, o._id, { reservado_ate: novo, aviso_expiracao_em: null })
    await registrar(ctx, eu, 'estender_reserva', 'pedido', o.codigo, { reservado_ate: o.reservado_ate ?? null }, { horas: a.horas })
  },
})

async function aplicarDescontoInterno(ctx: MutationCtx, eu: Perfil, o: Pedido, pct: number) {
  if (eu.role !== 'admin') throw new ConvexError('Apenas o ADM pode liberar desconto')
  if (!(pct >= 0 && pct <= 100)) throw new ConvexError('Percentual inválido')
  if (!['recebido', 'aguardando_pagamento'].includes(o.status)) throw new ConvexError('Desconto só antes do pagamento')
  const total = Math.round(o.subtotal * (1 - pct / 100) * 100) / 100 + (o.frete_sedex_valor ?? 0)
  await atualizar(ctx, o._id, { desconto_pct: pct, desconto_por: eu._id, desconto_em: agora(), total: Math.round(total * 100) / 100 })
  await registrar(ctx, eu, 'liberar_desconto', 'pedido', o.codigo, { desconto_pct: o.desconto_pct, total: o.total }, { desconto_pct: pct, total })
}

export const aplicarDesconto = mutation({
  args: { id: v.string(), pct: v.number() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    await aplicarDescontoInterno(ctx, eu, await carregar(ctx, a.id), a.pct)
  },
})

async function registrarFreteInterno(ctx: MutationCtx, o: Pedido, valor: number | null, meio: string | null) {
  if (valor != null && (valor < 0 || valor > 10000)) throw new ConvexError('Valor de frete inválido')
  await atualizar(ctx, o._id, { frete_combinado_valor: valor == null ? null : Math.round(valor * 100) / 100,
    frete_combinado_meio: (meio ?? '').trim().slice(0, 60) || null })
}
export const registrarFrete = mutation({
  args: { id: v.string(), valor: v.union(v.number(), v.null()), meio: v.string() },
  handler: async (ctx, a) => {
    const { o } = await gerenciavel(ctx, a.id)
    await registrarFreteInterno(ctx, o, a.valor, a.meio)
  },
})

export const resolverPendenciaFrete = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const { o } = await gerenciavel(ctx, a.id)
    await atualizar(ctx, o._id, { frete_pendente: false })
  },
})

// ───────────── atendimento ─────────────

/** Pedido do site: quem tocar primeiro vira a responsável. */
export const assumir = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    if (!(eu.role === 'admin' || eu.vende)) throw new ConvexError('Sem permissão para assumir pedidos')
    const o = await carregar(ctx, a.id)
    if (o.status !== 'aguardando_atendimento' || o.responsavel_id) {
      const quem = o.responsavel_id ? (await ctx.db.get(o.responsavel_id))?.nome : null
      throw new ConvexError('Este pedido já foi assumido' + (quem ? ` por ${quem}` : ''))
    }
    await atualizar(ctx, o._id, { responsavel_id: eu._id, seller_id: eu._id, status: 'em_atendimento', atribuicao_motivo: 'assumiu',
      atribuido_em: agora(), atribuido_por: eu._id, assumido_em: agora() })
    await historico(ctx, o, 'em_atendimento', eu, `Assumido por ${eu.nome}`)
    await registrar(ctx, eu, 'assumir_pedido', 'pedido', o.codigo, null, { responsavel: eu.nome })
    await avisar(ctx, { tipo: 'pedido_assumido', titulo: `👤 Pedido de ${primeiroNome(o.cliente_nome)} assumido por ${eu.nome}`,
      corpo: `${brl(o.total)} · ${o.cliente_nome}`, url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id }, excluir_id: eu._id })
  },
})

/** Botão "Chamar no WhatsApp": registra o primeiro contato (só a 1ª vez). */
export const primeiroContato = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const { eu, o } = await gerenciavel(ctx, a.id)
    if (o.primeiro_contato_em) return
    await atualizar(ctx, o._id, { primeiro_contato_em: agora(), primeiro_contato_por: eu._id })
    await registrar(ctx, eu, 'primeiro_contato', 'pedido', o.codigo, null,
      { quando: agora(), minutos_comerciais: minutosUteisEntre(await expediente(ctx), Date.parse(o.created_at), Date.now()) })
  },
})

export const reatribuir = mutation({
  args: { id: v.string(), userId: v.union(v.string(), v.null()), centroId: v.union(v.string(), v.null()), motivo: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    if (a.motivo.trim().length < 3) throw new ConvexError('Informe o motivo da reatribuição')
    const o = await carregar(ctx, a.id)
    let pessoa: Perfil | null = null
    if (a.userId) {
      const pid = ctx.db.normalizeId('profiles', a.userId)
      pessoa = pid && (await ctx.db.get(pid))
      if (!pessoa || !pessoa.ativo || pessoa.removido_em) throw new ConvexError('Usuário inválido ou inativo')
    }
    let centroId = o.envio_centro_id ?? null
    if (a.centroId) {
      const cid = ctx.db.normalizeId('shipping_centers', a.centroId)
      if (!cid || !(await ctx.db.get(cid))) throw new ConvexError('Centro inválido')
      centroId = cid
    }
    const centro = centroId ? await ctx.db.get(centroId) : null
    const status: Pedido['status'] = o.status === 'aguardando_atendimento' && pessoa ? 'em_atendimento'
      : o.status === 'em_atendimento' && !pessoa && o.canal === 'site' ? 'aguardando_atendimento' : o.status
    await atualizar(ctx, o._id, { responsavel_id: pessoa?._id ?? null, seller_id: o.canal === 'site' ? pessoa?._id ?? null : o.seller_id,
      envio_centro_id: centroId, envio_centro_nome: centro?.nome ?? null, status,
      atribuicao_motivo: 'reatribuicao_manual', atribuido_em: agora(), atribuido_por: eu._id })
    const antes = o.responsavel_id ? (await ctx.db.get(o.responsavel_id))?.nome ?? null : null
    await registrar(ctx, eu, a.centroId && centroId !== o.envio_centro_id ? 'trocar_centro' : 'reatribuir_pedido', 'pedido', o.codigo,
      { responsavel: antes, centro: o.envio_centro_nome ?? null }, { responsavel: pessoa?.nome ?? null, centro: centro?.nome ?? null, motivo: a.motivo })
    await historico(ctx, o, status, eu, `Reatribuído para ${pessoa?.nome ?? 'ninguém'}${centro ? ' · ' + centro.nome : ''} · ${a.motivo}`)
    if (pessoa) {
      await avisar(ctx, { tipo: 'pedido_reatribuido', titulo: `🔁 Pedido de ${primeiroNome(o.cliente_nome)} agora é seu`,
        corpo: `${brl(o.total)} · ${a.motivo}`, url: `/painel/pedidos?id=${o._id}`, payload: { order_id: o._id }, destinatario_id: pessoa._id })
    }
  },
})

// ───────────── envio ─────────────

export const escolherCentro = mutation({
  args: { id: v.string(), centroId: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const o = await carregar(ctx, a.id)
    if (!(eu.role === 'admin' || o.responsavel_id === eu._id)) throw new ConvexError('Só quem atende o pedido (ou uma ADM) escolhe o centro')
    if (o.status === 'aguardando_atendimento') throw new ConvexError('Assuma o pedido antes de escolher o centro')
    if (['em_entrega', 'enviado', 'entregue', 'cancelado', 'reserva_expirada'].includes(o.status)) throw new ConvexError('O envio já foi liberado ou o pedido foi encerrado')
    if (o.entrega === 'motoboy' && o.envio_centro_id && eu.role !== 'admin') throw new ConvexError('Motoboy: o centro é o do raio do cliente')
    const cid = ctx.db.normalizeId('shipping_centers', a.centroId)
    const c = cid && (await ctx.db.get(cid))
    if (!c) throw new ConvexError('Centro inválido')
    if (o.entrega === 'sedex' && o.frete_sedex_servico === 'Jadlog' && !c.jadlog_painel) {
      throw new ConvexError(`O centro ${c.nome} não envia Jadlog. Escolha um centro com Jadlog ou refaça o frete do pedido.`)
    }
    const servico = o.frete_sedex_servico ?? 'Sedex'
    const cot = ((o.frete_cotacao as any)?.cotacoes ?? []).find((x: any) => x?.centro_id === (c._id as string) && (x.servico ?? 'Sedex') === servico)
    const custo = cot?.valor != null ? Number(cot.valor) : null
    const dif = o.entrega === 'sedex' && custo != null ? Math.max(0, Math.round((custo - (o.frete_sedex_valor ?? 0)) * 100) / 100) : null
    await atualizar(ctx, o._id, { envio_centro_id: c._id, envio_centro_nome: c.nome, frete_centro_valor: custo, frete_diferenca: dif })
    await historico(ctx, o, o.status, eu, `Centro de envio: ${c.nome}` + (custo != null ? ` · ${servico} ${brl(custo)}` : '')
      + ((dif ?? 0) > 0 ? ` · diferença ${brl(dif)} a mais que o cliente pagou` : ''))
    await registrar(ctx, eu, 'escolher_centro', 'pedido', o.codigo, { centro: o.envio_centro_nome ?? null },
      { centro: c.nome, custo_centro: custo, frete_pago: o.frete_sedex_valor ?? null, diferenca: dif })
    return { custo, diferenca: dif }
  },
})

export const liberarEnvio = mutation({
  args: { id: v.string(), rastreio: v.union(v.string(), v.null()) },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const o = await carregar(ctx, a.id)
    if (!podeLiberar(eu, o)) throw new ConvexError('Sem permissão para liberar este envio')
    if (!o.envio_centro_id) throw new ConvexError('Escolha o centro de envio antes de liberar')
    if (!['pago', 'aguardando_entrega'].includes(o.status)) throw new ConvexError('O envio só pode ser liberado com o pagamento confirmado')
    const novo: Pedido['status'] = o.entrega === 'sedex' ? 'enviado' : 'em_entrega'
    const rastreio = (a.rastreio ?? '').trim() || null
    await atualizar(ctx, o._id, { status: novo, rastreio, envio_liberado_em: agora(), envio_liberado_por: eu._id })
    await historico(ctx, o, novo, eu, `Envio liberado · ${o.envio_centro_nome}` + (rastreio ? ` · rastreio ${rastreio}` : ''))
    await registrar(ctx, eu, 'liberar_envio', 'pedido', o.codigo, { status: o.status }, { status: novo, centro: o.envio_centro_nome ?? null, rastreio })
  },
})

export const informarRastreio = mutation({
  args: { id: v.string(), rastreio: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const o = await carregar(ctx, a.id)
    if (!podeLiberar(eu, o)) throw new ConvexError('Sem permissão para esta ação')
    await atualizar(ctx, o._id, { rastreio: a.rastreio.trim() || null })
    await registrar(ctx, eu, 'informar_rastreio', 'pedido', o.codigo, { rastreio: o.rastreio ?? null }, { rastreio: a.rastreio })
  },
})

export const registrarMensagemRastreio = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const { eu, o } = await gerenciavel(ctx, a.id)
    if (!o.rastreio) throw new ConvexError('O pedido ainda não tem código de rastreio')
    await historico(ctx, o, o.status, eu, 'Mensagem de rastreio aberta no WhatsApp')
    await registrar(ctx, eu, 'mensagem_rastreio_aberta', 'pedido', o.codigo, null, { rastreio: o.rastreio })
  },
})

// ───────────── Novo pedido do ADM (já pago) ─────────────

export const registrarPainel = mutation({
  args: { pedido: vPedidoEntrada, valor: v.number(), forma: vPay, freteCombinado: v.optional(v.union(v.number(), v.null())), freteMeio: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const r = await criarPedidoInterno(ctx, { ...a.pedido, canal: 'vendedor' }, null)
    let o = (await ctx.db.get(r.id as Id<'orders'>))!
    if (a.pedido.frete_opcao && o.entrega === 'a_combinar') {
      throw new ConvexError('A cotação do frete venceu. Volte à cotação, registre de novo e confirme o pagamento.')
    }
    if (!(a.valor > 0)) throw new ConvexError('Informe o valor recebido.')
    if (a.valor < (o.frete_sedex_valor ?? 0)) {
      throw new ConvexError(`O valor recebido (${brl(a.valor)}) não pode ser menor que o frete (${brl(o.frete_sedex_valor)}).`)
    }
    if (a.valor < o.total && o.subtotal > 0) {
      await aplicarDescontoInterno(ctx, eu, o, Math.min(Math.round((o.total - a.valor) / o.subtotal * 100 * 10000) / 10000, 100))
      o = (await ctx.db.get(o._id))!
    }
    await confirmarPagamentoInterno(ctx, eu, o, a.valor, a.forma)
    if (o.entrega === 'motoboy') {
      o = (await ctx.db.get(o._id))!
      await atualizar(ctx, o._id, { status: 'aguardando_entrega' })
      await historico(ctx, o, 'aguardando_entrega', eu, 'Motoboy: combinar a entrega', 'pago')
      if (a.freteCombinado != null || (a.freteMeio ?? '').trim()) await registrarFreteInterno(ctx, o, a.freteCombinado ?? null, a.freteMeio ?? null)
    }
    await registrar(ctx, eu, 'pedido_registrado_painel', 'pedido', o.codigo, null, { valor: a.valor, forma: a.forma, entrega: o.entrega })
    return { ...r, status: (await ctx.db.get(o._id))!.status }
  },
})

// ───────────── links de pedido ─────────────

export const criarLink = mutation({
  args: { itens: v.union(v.array(v.object({ product_id: v.string(), qtd: v.number() })), v.null()), forma: v.union(vPay, v.null()), parcelas: v.union(v.number(), v.null()) },
  handler: async (ctx, a) => {
    const eu = await exigirEquipe(ctx)
    const token = Array.from(crypto.getRandomValues(new Uint8Array(12))).map((b) => b.toString(16).padStart(2, '0')).join('')
    const ms = Date.now()
    await ctx.db.insert('order_links', { token, seller_id: eu._id, itens_prefill: a.itens?.length ? a.itens : null,
      forma_pagamento_prefill: a.forma, parcelas_prefill: a.parcelas, expira_em: new Date(ms + 24 * 3600_000).toISOString(),
      usado_em: null, order_id: null, created_at: new Date(ms).toISOString() })
    return token
  },
})

export const listarLinks = query({
  args: {},
  handler: async (ctx) => {
    const eu = await exigirEquipe(ctx)
    const todos = await ctx.db.query('order_links').withIndex('por_criacao').order('desc').take(eu.role === 'admin' ? 50 : 500)
    return todos.filter((l) => eu.role === 'admin' || l.seller_id === eu._id).slice(0, 50).map((l) => {
      const { id, ...resto } = saida(l)
      void id
      return resto
    })
  },
})

// ───────────── dashboard ─────────────

/** O gráfico "Pedidos por situação" e o "frete a definir" olham os pedidos dos últimos N dias (não a tabela inteira). */
export const JANELA_DASHBOARD_DIAS = 90
/** Teto de pedidos lidos para isso (o Convex lê no máximo 16.384 documentos por consulta). Acima dele o resultado é marcado "parcial". */
export const LIMITE_PEDIDOS_DASHBOARD = 8000

export const dashboard = query({
  args: { agora: vAgora },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const msAgora = momento(a.agora)
    const hoje = diaSP(msAgora)
    const [ini, fim] = limitesISO(hoje, hoje)
    // UMA leitura dos pedidos recentes serve para "criados hoje", "por situação" e "frete a definir". Antes eram duas varreduras da
    // tabela inteira (que falham ao passar do teto de leituras do Convex quando houver muitos pedidos). Janela e teto são fixos.
    const desde = new Date(msAgora - JANELA_DASHBOARD_DIAS * 86400_000).toISOString()
    const recentes = await ctx.db.query('orders').withIndex('por_criacao', (q) => q.gte('created_at', desde)).take(LIMITE_PEDIDOS_DASHBOARD + 1)
    const parcial = recentes.length > LIMITE_PEDIDOS_DASHBOARD
    if (parcial) recentes.pop()
    const criadosHoje = recentes.filter((o) => o.created_at >= ini && o.created_at < fim)
    const validos = criadosHoje.filter((o) => o.status !== 'cancelado' && o.status !== 'reserva_expirada')
    // só pedidos ainda pagos (pago e depois cancelado não conta como recebido), igual aos relatórios
    const pagosHoje = (await ctx.db.query('orders').withIndex('por_pago_em', (q) => q.gte('pago_em', ini).lt('pago_em', fim)).collect())
      .filter((o) => estaPago(o.status))
    const por_status: Record<string, number> = {}
    for (const o of recentes) por_status[o.status] = (por_status[o.status] ?? 0) + 1
    const produtos = await ctx.db.query('products').take(2000)
    const semMedidas = produtos.filter((p) => p.ativo && !(Number(p.peso_g) > 0 && Number(p.altura_cm) > 0 && Number(p.largura_cm) > 0 && Number(p.comprimento_cm) > 0))
    const ontem = new Date(msAgora - 24 * 3600_000).toISOString()
    const erros = await ctx.db.query('shipping_errors').withIndex('por_criacao', (q) => q.gt('created_at', ontem)).collect()
    const acoes = await ctx.db.query('arremate_vendas').withIndex('por_data', (q) => q.eq('data', hoje)).collect()
    const soma = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100
    return {
      pedidos_hoje: validos.length,
      vendido_hoje: soma(validos.map((o) => o.total - (o.frete_sedex_valor ?? 0))),
      recebido_hoje: soma(pagosHoje.map((o) => o.pago_produtos ?? o.pago_valor ?? 0)),
      frete_hoje: soma(pagosHoje.map((o) => o.pago_frete ?? 0)),
      por_status, por_status_dias: JANELA_DASHBOARD_DIAS, por_status_parcial: parcial,
      frete_pendentes: recentes.filter((o) => o.frete_pendente && !['cancelado', 'reserva_expirada', 'entregue'].includes(o.status)).length,
      produtos_sem_medidas: semMedidas.length,
      erros_frete_24h: erros.length,
      arremate_hoje: soma(acoes.map((x) => x.valor)), arremate_linhas_hoje: acoes.length,
      arremate_dinamicas_hoje: new Set(acoes.map((x) => x.dinamica_id)).size,
    }
  },
})

export const dashboardAtendimento = query({
  args: { de: v.string(), ate: v.string() },
  handler: async (ctx, a) => {
    await exigirAdmin(ctx)
    const [ini, fim] = limitesISO(a.de, a.ate)
    const doPeriodo = await ctx.db.query('orders').withIndex('por_criacao', (q) => q.gte('created_at', ini).lt('created_at', fim)).take(LIMITE_PEDIDOS_DASHBOARD + 1)
    if (doPeriodo.length > LIMITE_PEDIDOS_DASHBOARD) throw new ConvexError('Período grande demais para este painel. Escolha um intervalo menor.')
    const base = doPeriodo.filter((o) => o.status !== 'cancelado' && o.status !== 'reserva_expirada')
    const contar = <K extends string>(chave: (o: Pedido) => K) => {
      const m = new Map<K, number>()
      for (const o of base) m.set(chave(o), (m.get(chave(o)) ?? 0) + 1)
      return [...m].sort((x, y) => y[1] - x[1])
    }
    const exp = await expediente(ctx, await config(ctx))
    const nomes = new Map<string, string>()
    for (const p of await ctx.db.query('profiles').take(500)) nomes.set(p._id, p.nome)
    const grupos = new Map<string, { n: number; mins: number[]; pend: number }>()
    for (const o of base.filter((x) => x.canal === 'site')) {
      const nome = (o.responsavel_id && nomes.get(o.responsavel_id)) || 'Aguardando atendimento'
      const g = grupos.get(nome) ?? { n: 0, mins: [], pend: 0 }
      g.n++
      if (o.primeiro_contato_em) g.mins.push(minutosUteisEntre(exp, Date.parse(o.created_at), Date.parse(o.primeiro_contato_em)))
      else g.pend++
      grupos.set(nome, g)
    }
    // só os pedidos nesses dois estados (índice por status), em vez de ler a tabela inteira
    const semResp = await ctx.db.query('orders').withIndex('por_status', (q) => q.eq('status', 'aguardando_atendimento')).take(2000)
    const enviados = await ctx.db.query('orders').withIndex('por_status', (q) => q.eq('status', 'enviado')).take(2000)
    return {
      por_centro: contar((o) => o.envio_centro_nome || 'Centro não escolhido').map(([centro, pedidos]) => ({ centro, pedidos })),
      por_modalidade: contar((o) => o.entrega).map(([modalidade, pedidos]) => ({ modalidade, pedidos })),
      primeiro_contato: [...grupos].map(([responsavel, g]) => ({ responsavel, pedidos: g.n, sem_contato: g.pend,
        media_min: g.mins.length ? Math.round(g.mins.reduce((s, x) => s + x, 0) / g.mins.length * 10) / 10 : null }))
        .sort((x, y) => (x.media_min ?? Infinity) - (y.media_min ?? Infinity)),
      sem_responsavel: semResp.length,
      sem_rastreio: enviados.filter((o) => !o.rastreio).length,
      diferenca_frete: Math.round(base.reduce((s, o) => s + Math.max(0, o.frete_diferenca ?? 0), 0) * 100) / 100,
    }
  },
})
