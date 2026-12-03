/**
 * Área IA, fase 3: pedidos a partir de prints.
 *  • registrar_pedido_pago → mesma função do "Novo pedido" do ADM (pedidos.registrarPainel): cria o pedido já pago.
 *  • confirmar_pagamento   → mesma função do botão "Confirmar pagamento" (pedidos.confirmarPagamento).
 * A prévia é montada com os dados do banco (preço, estoque, frete cotado agora). O frete é cotado DE NOVO na confirmação:
 * se o valor mudou, nada é gravado e o ADM pede uma prévia nova.
 */
import { ConvexError } from 'convex/values'
import { api } from '../_generated/api'
import { brl, fone, type Pendente } from './ia'
import { brPhone, cent, dataBR, diaSP, digitos, precoDaLinha, semAcento, telefoneValido } from './regras'
import { descontoParaCobrar, recusaPagamento, ROTULO_PAGAMENTO, ROTULO_STATUS, totalDoPedido, type Status } from './pedido'


export const FERRAMENTAS_PEDIDOS = [
  {
    name: 'listar_equipe', description: 'Lista a equipe (id, nome, papel, ativo), para escolher o vendedor de um pedido.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'registrar_pedido_pago',
    description: 'PREPARA (não executa) o registro de uma venda NOVA já paga (igual ao "Novo pedido" do painel). Use quando o print mostrar um pedido/conversa com itens e pagamento que ainda não está no sistema. O usuário confirma na prévia.',
    parameters: { type: 'OBJECT', properties: {
      cliente: { type: 'OBJECT', properties: {
        nome: { type: 'STRING' }, telefone: { type: 'STRING', description: 'Com DDD' }, cep: { type: 'STRING' }, logradouro: { type: 'STRING' },
        numero: { type: 'STRING' }, complemento: { type: 'STRING' }, bairro: { type: 'STRING' }, cidade: { type: 'STRING' }, uf: { type: 'STRING' },
        referencia: { type: 'STRING' }, documento: { type: 'STRING', description: 'CPF, se aparecer' },
      }, required: ['nome', 'telefone'] },
      itens: { type: 'ARRAY', items: { type: 'OBJECT', properties: { produto_id: { type: 'STRING' }, qtd: { type: 'NUMBER' } }, required: ['produto_id', 'qtd'] } },
      valor_recebido: { type: 'NUMBER', description: 'Total pago pelo cliente (produtos + frete). Se for menor que o total, a diferença vira desconto.' },
      forma: { type: 'STRING', enum: ['pix', 'credito'] },
      parcelas: { type: 'NUMBER' },
      entrega: { type: 'STRING', enum: ['sedex', 'motoboy', 'a_combinar'] },
      servico: { type: 'STRING', description: 'Para entrega sedex: Sedex ou Jadlog (opcional; sem isso usa a opção mais barata)' },
      centro: { type: 'STRING', description: 'Para sedex: nome do centro de envio (opcional)' },
      motoboy_valor: { type: 'NUMBER', description: 'Motoboy: valor combinado (opcional)' },
      motoboy_app: { type: 'STRING', description: 'Motoboy: 99, Uber ou Particular (opcional)' },
      vendedor_id: { type: 'STRING', description: 'Quem vendeu (listar_equipe). Sem isso, fica o ADM logado.' },
      observacao: { type: 'STRING' },
    }, required: ['cliente', 'itens', 'valor_recebido', 'forma', 'entrega'] },
  },
  {
    name: 'confirmar_pagamento',
    description: 'PREPARA (não executa) a confirmação de pagamento de um pedido JÁ EXISTENTE (ex.: print de comprovante Pix). Ache o pedido antes com buscar_pedidos.',
    parameters: { type: 'OBJECT', properties: {
      pedido: { type: 'STRING', description: 'Código ou id do pedido' },
      valor_recebido: { type: 'NUMBER' },
      forma: { type: 'STRING', enum: ['pix', 'credito'] },
    }, required: ['pedido', 'valor_recebido', 'forma'] },
  },
]

export const REGRAS_PEDIDOS = `- Prints de pedido: leia cliente, telefone, endereço, itens, quantidades, valor pago e forma (Pix/cartão).
  • Se o print for de uma venda que ainda não está no sistema → registrar_pedido_pago.
  • Se for comprovante de pagamento de um pedido que já existe (procure com buscar_pedidos por nome, telefone ou valor) → confirmar_pagamento.
  • Ache cada produto com buscar_produtos; se um item não bater com nenhum produto ou bater com vários, pergunte.
  • Nunca invente telefone, valor ou forma de pagamento: se não aparecer no print, pergunte.
  • Se o print não disser a entrega (Sedex, motoboy ou a combinar), pergunte.`

type Opcao = { key: string; servico: string; centro?: { id: string; nome: string }; valor: number; prazo_dias: number }
type Cotacao = { quote_id: string | null; opcoes: Opcao[]; motoboy: { centro?: { nome: string }; uber?: { valor: number } | null } | null; erros?: { erro: string }[] }

/** Escolhe a opção de frete pedida (serviço/centro) ou a mais barata. */
function escolherFrete(r: Cotacao, entrega: string, servico?: string, centro?: string): { key: string; valor: number; texto: string } | string {
  if (entrega === 'motoboy') {
    if (!r.motoboy) return 'Este CEP está fora do raio do motoboy'
    const v = Number(r.motoboy.uber?.valor) > 0 ? Number(r.motoboy.uber!.valor) : 0   // preço Uber (com margem) ou "a combinar"
    return { key: 'motoboy', valor: v, texto: `Motoboy (${r.motoboy.centro?.nome ?? 'centro'})${v ? ` · ${brl(v)}` : ''}` }
  }
  let ops = [...(r.opcoes ?? [])]
  if (servico) ops = ops.filter((o) => semAcento(o.servico).includes(semAcento(servico)))
  if (centro) ops = ops.filter((o) => semAcento(o.centro?.nome).includes(semAcento(centro)))
  ops.sort((a, b) => a.valor - b.valor)
  const o = ops[0]
  if (!o) {
    const todas = (r.opcoes ?? []).map((x) => `${x.servico} ${x.centro?.nome ?? ''} ${brl(x.valor)}`).join('; ')
    return todas ? `Nenhuma opção com esse serviço/centro. Disponíveis: ${todas}` : `Sem cotação de frete para este CEP${r.erros?.[0] ? ': ' + r.erros[0].erro : ''}`
  }
  return { key: o.key, valor: o.valor, texto: `${o.servico} · ${o.centro?.nome ?? ''} · ${brl(o.valor)} (${o.prazo_dias} dia${o.prazo_dias === 1 ? '' : 's'})` }
}

async function cotar(ctx: any, cep: string, itens: { product_id: string; qtd: number }[], salvar: boolean): Promise<Cotacao | string> {
  const r: any = await ctx.runAction(api.frete.opcoes, { cep, items: itens, salvar })
  if (r?.erro) return r.mensagem ?? 'Sem permissão'
  if (r?.invalido) return r.invalido
  return r as Cotacao
}

export async function prepararPedido(ctx: any, a: any, pend: Pendente[]) {
  const c = a.cliente ?? {}
  const nome = String(c.nome ?? '').trim()
  const tel = brPhone(c.telefone)
  if (nome.length < 2) return { erro: 'Falta o nome do cliente' }
  if (!telefoneValido(tel)) return { erro: 'Telefone inválido ou ausente; peça ao usuário' }
  if (!['pix', 'credito'].includes(a.forma)) return { erro: 'Forma de pagamento deve ser pix ou credito' }
  if (!['sedex', 'motoboy', 'a_combinar'].includes(a.entrega)) return { erro: 'Entrega deve ser sedex, motoboy ou a_combinar' }
  const valor = cent(Number(a.valor_recebido))
  if (!(valor > 0)) return { erro: 'Falta o valor recebido' }
  const pedidos = Array.isArray(a.itens) ? a.itens : []
  if (!pedidos.length) return { erro: 'Nenhum item' }

  const produtos: any[] = await ctx.runQuery(api.loja.produtos, { incluirInativos: true })
  const itens: { product_id: string; qtd: number }[] = []
  const linhas: { rotulo: string; antes: string; depois: string }[] = []
  let subtotal = 0
  for (const it of pedidos) {
    const p = produtos.find((x) => x.id === it.produto_id)
    const qtd = Math.floor(Number(it.qtd))
    if (!p) return { erro: `Produto ${it.produto_id} não encontrado; use buscar_produtos` }
    if (!(qtd >= 1)) return { erro: `Quantidade inválida para ${p.nome}` }
    if (!p.ativo) return { erro: `${p.nome} está inativo` }
    const juntos = itens.find((x) => x.product_id === p.id)
    const total = (juntos?.qtd ?? 0) + qtd
    if (p.estoque < total) return { erro: `Estoque insuficiente: ${p.nome} (disponível: ${p.estoque})` }
    if (!precoDaLinha(p, total)) return { erro: `${p.nome}: a oferta vale só para ${(p.oferta_progressiva ?? []).map((o: any) => o.qtd).sort((a: number, b: number) => a - b).join(', ')} unidades` }
    if (juntos) juntos.qtd = total
    else itens.push({ product_id: p.id, qtd })
  }
  for (const it of itens) {
    const p = produtos.find((x) => x.id === it.product_id)
    const linha = precoDaLinha(p, it.qtd)!
    subtotal += linha.preco_total
    linhas.push({ rotulo: `${it.qtd}× ${p.nome}`, antes: it.qtd > 1 ? `${brl(linha.preco_unit)} cada` : '', depois: brl(linha.preco_total) })
  }
  subtotal = cent(subtotal)

  const cep = digitos(c.cep)
  let frete: { key: string; valor: number; texto: string } | null = null
  if (a.entrega !== 'a_combinar') {
    if (cep.length !== 8) return { erro: 'Para Sedex ou motoboy é preciso o CEP do cliente' }
    const r = await cotar(ctx, cep, itens, false)
    if (typeof r === 'string') return { erro: r }
    const f = escolherFrete(r, a.entrega, a.servico, a.centro)
    if (typeof f === 'string') return { erro: f }
    frete = f
  }
  const totalCheio = totalDoPedido({ subtotal, frete_sedex_valor: frete?.valor })
  if (valor < (frete?.valor ?? 0)) return { erro: `O valor recebido (${brl(valor)}) é menor que o frete (${brl(frete!.valor)})` }

  let vendedor: string | null = null
  if (a.vendedor_id) {
    const equipe: any[] = await ctx.runQuery(api.equipe.listar, {})
    const v = equipe.find((x) => x.id === a.vendedor_id && x.ativo)
    if (!v) return { erro: 'Vendedor não encontrado; use listar_equipe' }
    vendedor = v.nome
  }

  // mesmo cliente com pedido de mesmo valor nos últimos 3 dias: provável print repetido
  const recentes: any[] = await ctx.runQuery(api.pedidos.listar, {})
  const limite = new Date(Date.now() - 3 * 86400_000).toISOString()
  const parecidos = recentes.filter((o) => o.created_at >= limite && digitos(o.cliente_telefone).endsWith(tel.slice(-9))
    && o.status !== 'cancelado' && (Math.abs((o.pago_valor ?? o.total) - valor) < 0.01 || Math.abs(o.subtotal - subtotal) < 0.01))

  const end = [c.logradouro, c.numero, c.complemento, c.bairro, c.cidade && c.uf ? `${c.cidade}/${c.uf}` : c.cidade, cep && `CEP ${cep}`].filter(Boolean).join(', ')
  // mesma conta do registro no painel (pedidos.registrarPainel): o desconto vira percentual sobre os produtos
  const desconto = cent(totalCheio - totalDoPedido({ subtotal, desconto_pct: descontoParaCobrar({ subtotal, total: totalCheio }, valor), frete_sedex_valor: frete?.valor }))
  const final = a.entrega === 'motoboy' ? 'Pago · aguardando entrega (motoboy)' : 'Pago'
  const todas = [
    ...parecidos.map((o) => ({ rotulo: '⚠ Possível repetido', antes: '', depois: `Pedido #${o.codigo} de ${dataBR(diaSP(Date.parse(o.created_at)))} · ${brl(o.pago_valor ?? o.total)}` })),
    { rotulo: 'Cliente', antes: '', depois: `${nome} · ${fone(tel)}` },
    ...(end ? [{ rotulo: 'Endereço', antes: '', depois: end }] : []),
    ...linhas,
    { rotulo: 'Frete', antes: '', depois: frete ? frete.texto : 'A combinar' },
    ...(a.entrega === 'motoboy' && (a.motoboy_valor != null || a.motoboy_app) ? [{ rotulo: 'Motoboy combinado', antes: '', depois: [a.motoboy_valor != null ? brl(Number(a.motoboy_valor)) : '', a.motoboy_app ?? ''].filter(Boolean).join(' · ') }] : []),
    { rotulo: 'Total do pedido', antes: '', depois: brl(totalCheio) },
    ...(desconto > 0.009 ? [{ rotulo: 'Desconto', antes: '', depois: `− ${brl(desconto)}` }] : []),
    ...(valor > totalCheio + 0.009 ? [{ rotulo: '⚠ Valor acima do total', antes: '', depois: `+ ${brl(valor - totalCheio)}` }] : []),
    { rotulo: 'Recebido', antes: '', depois: `${brl(valor)} via ${a.forma === 'pix' ? 'Pix' : `crédito${a.parcelas > 1 ? ` ${a.parcelas}x` : ''}`}` },
    { rotulo: 'Vendedor', antes: '', depois: vendedor ?? 'Você' },
    { rotulo: 'Situação', antes: '', depois: final },
  ]
  const cliente: Record<string, string> = { nome, telefone: tel }
  for (const k of ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'referencia', 'documento']) {
    if (c[k] != null && String(c[k]).trim()) cliente[k] = k === 'cep' ? cep : k === 'uf' ? String(c[k]).trim().toUpperCase().slice(0, 2) : String(c[k]).trim()
  }
  const acao = {
    tipo: 'registrar_pedido',
    args: {
      pedido: { items: itens, cliente, forma_pagamento: a.forma, parcelas: a.forma === 'credito' ? Math.max(1, Math.floor(Number(a.parcelas) || 1)) : 1,
        ...(a.vendedor_id ? { seller_id: a.vendedor_id } : {}), ...(a.observacao ? { observacao: String(a.observacao).slice(0, 1000) } : {}), canal: 'vendedor' },
      valor, forma: a.forma, entrega: a.entrega, servico: a.servico ?? null, centro: a.centro ?? null, frete_previa: frete?.valor ?? null,
      motoboy_valor: a.motoboy_valor ?? null, motoboy_app: a.motoboy_app ?? null,
    },
  }
  pend.push({ titulo: `Registrar venda paga · ${nome} · ${brl(valor)}`, itens: todas.map((l, i) => ({ ...l, acao: i === 0 ? acao : { tipo: 'nada' } })) })
  return { prévia_criada: true, total: totalCheio, desconto: desconto > 0 ? desconto : 0, possiveis_repetidos: parecidos.map((o) => o.codigo) }
}

/** Confirmação: cota o frete de novo (a cotação vale 2 h) e registra pelo mesmo caminho do painel. Devolve o código criado. */
export async function executarPedido(ctx: any, a: any): Promise<string> {
  const pedido = { ...a.pedido }
  if (a.entrega !== 'a_combinar') {
    const r = await cotar(ctx, pedido.cliente.cep ?? '', pedido.items, true)
    if (typeof r === 'string') throw new ConvexError(r)
    const f = escolherFrete(r, a.entrega, a.servico ?? undefined, a.centro ?? undefined)
    if (typeof f === 'string') throw new ConvexError(f)
    // só barra quando o frete SUBIU (o preço do motoboy pela Uber muda o tempo todo; se caiu, o cliente paga menos)
    if (a.frete_previa != null && f.valor - a.frete_previa > 0.009) {
      throw new ConvexError(`O frete mudou desde a prévia (${brl(a.frete_previa)} → ${brl(f.valor)}). Peça uma prévia nova.`)
    }
    pedido.frete_cotacao_id = r.quote_id
    pedido.frete_opcao = f.key
  }
  const r: any = await ctx.runMutation(api.pedidos.registrarPainel, {
    pedido, valor: a.valor, forma: a.forma,
    freteCombinado: a.entrega === 'motoboy' && a.motoboy_valor != null ? Number(a.motoboy_valor) : null,
    freteMeio: a.entrega === 'motoboy' ? a.motoboy_app ?? null : null,
  })
  return `Pedido #${r.codigo} registrado`
}

export async function prepararPagamento(ctx: any, a: any, pend: Pendente[]) {
  const o: any = await ctx.runQuery(api.pedidos.porReferencia, { ref: String(a.pedido ?? '') })
  if (!o) return { erro: 'Pedido não encontrado; use buscar_pedidos' }
  // a IA assume o pedido do site sozinha antes de confirmar (executarPagamento); fora isso vale a regra do painel
  if (o.status !== 'aguardando_atendimento' && recusaPagamento(o.status)) return { erro: `Pedido #${o.codigo} está "${ROTULO_STATUS[o.status as Status]}" e não pode ser confirmado como pago` }
  const valor = cent(Number(a.valor_recebido))
  if (!(valor > 0)) return { erro: 'Falta o valor recebido' }
  if (!['pix', 'credito'].includes(a.forma)) return { erro: 'Forma deve ser pix ou credito' }
  const dif = cent(valor - o.total)
  const linhas = [
    { rotulo: 'Pedido', antes: '', depois: `#${o.codigo} · ${o.cliente_nome} · ${fone(o.cliente_telefone ?? '')}` },
    { rotulo: 'Itens', antes: '', depois: (o.order_items ?? []).map((i: any) => `${i.qtd}× ${i.nome}`).join(', ') || '—' },
    { rotulo: 'Total do pedido', antes: '', depois: brl(o.total) },
    { rotulo: 'Recebido', antes: '', depois: `${brl(valor)} via ${ROTULO_PAGAMENTO[a.forma as 'pix' | 'credito']}` },
    ...(Math.abs(dif) > 0.009 ? [{ rotulo: '⚠ Diferença', antes: '', depois: `${brl(Math.abs(dif))} ${dif > 0 ? 'a mais' : 'a menos'} que o total` }] : []),
    ...(o.status === 'aguardando_atendimento' ? [{ rotulo: 'Atendimento', antes: 'sem responsável', depois: 'você assume o pedido' }] : []),
    { rotulo: 'Situação', antes: ROTULO_STATUS[o.status as Status], depois: 'Pago' },
  ]
  const acao = { tipo: 'confirmar_pagamento', args: { id: o.id, valor, forma: a.forma, status: o.status } }
  pend.push({ titulo: `Confirmar pagamento · pedido #${o.codigo}`, itens: linhas.map((l, i) => ({ ...l, acao: i === 0 ? acao : { tipo: 'nada' } })) })
  return { prévia_criada: true, diferenca: dif }
}

export async function executarPagamento(ctx: any, a: any): Promise<string> {
  const o: any = await ctx.runQuery(api.pedidos.obter, { id: a.id })
  if (o.status !== a.status) throw new ConvexError(`O pedido mudou desde a prévia (agora: ${ROTULO_STATUS[o.status as Status]})`)
  if (o.status === 'aguardando_atendimento') await ctx.runMutation(api.pedidos.assumir, { id: a.id })
  await ctx.runMutation(api.pedidos.confirmarPagamento, { id: a.id, valor: a.valor, forma: a.forma })
  return `Pedido #${o.codigo} pago`
}
