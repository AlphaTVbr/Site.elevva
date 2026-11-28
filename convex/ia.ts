/**
 * PK Assistente (área IA do painel, só ADM): chat com o Gemini que consulta e prepara alterações.
 *
 * Regra central: a IA NUNCA grava nada sozinha.
 *  • Ferramentas de LEITURA (produtos, pedidos, frete, vendas) rodam na hora, com as consultas que o painel já usa.
 *  • Ferramentas de ESCRITA só montam uma PROPOSTA (tabela ia_propostas) com a prévia antes → depois. Os valores
 *    "antes" vêm do banco e os preços novos são calculados aqui (convex/lib/ia.ts), nunca pela IA.
 *  • `confirmar` roda cada item com as MESMAS mutations do painel (admin.salvarProduto…), como o ADM logado:
 *    validações e Histórico (audit_log) continuam iguais, e ainda fica o registro "ia_executou".
 *
 * Chave: `npx convex env set GEMINI_API_KEY …` (Google AI Studio). Modelo: GEMINI_MODEL (padrão: o apelido gemini-flash-lite-latest).
 */
import { ConvexError, v } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { action, internalMutation, internalQuery, mutation } from './_generated/server'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { agora, exigirAdmin, perfilLogado, registrar } from './lib/acesso'
import { ESCRITAS_PAINEL, executarPainel, FERRAMENTAS_PAINEL, LEITURAS_PAINEL, lerPainel, prepararPainel } from './lib/iaPainel'
import { executarPagamento, executarPedido, FERRAMENTAS_PEDIDOS, prepararPagamento, prepararPedido, REGRAS_PEDIDOS } from './lib/iaPedidos'
import { brl, filtrar, ICONES, novoPreco, semMarkdown, slugDe, type CampoPreco, type Operacao, type Pendente, type ProdutoResumo, type Turno } from './lib/ia'

const VALIDADE_MIN = 30
const MAX_MENSAGENS = 20
const MAX_PASSOS = 6
const MAX_ITENS = 300

// ───────────── quem pode ─────────────

export const quemSou = internalQuery({
  args: {},
  handler: async (ctx) => {
    const p = await perfilLogado(ctx)
    return p && p.role === 'admin' ? { id: p._id as string, nome: p.nome } : null
  },
})

/** URL para enviar prints/fotos ao chat. */
export const urlEnvio = mutation({
  args: {},
  handler: async (ctx) => { await exigirAdmin(ctx); return await ctx.storage.generateUploadUrl() },
})

// ───────────── propostas ─────────────

const vItem = v.object({ rotulo: v.string(), antes: v.string(), depois: v.string(), acao: v.any(), esperado: v.optional(v.any()), imagens: v.optional(v.array(v.string())) })

export const criarProposta = internalMutation({
  args: { titulo: v.string(), itens: v.array(vItem) },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const t = Date.now()
    const id = await ctx.db.insert('ia_propostas', {
      criado_por: eu._id, status: 'pendente', titulo: a.titulo.slice(0, 200), itens: a.itens,
      expira_em: new Date(t + VALIDADE_MIN * 60_000).toISOString(), created_at: new Date(t).toISOString(),
    })
    return id as string
  },
})

/** Trava a proposta para execução (impede clique duplo e uso por outra pessoa). */
export const iniciarExecucao = internalMutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const id = ctx.db.normalizeId('ia_propostas', a.id)
    const p = id ? await ctx.db.get(id) : null
    if (!p || p.criado_por !== eu._id) throw new ConvexError('Proposta não encontrada')
    if (p.status !== 'pendente') throw new ConvexError(p.status === 'executada' ? 'Esta alteração já foi feita' : 'Esta proposta não está mais disponível')
    if (p.expira_em < agora()) {
      await ctx.db.patch(p._id, { status: 'cancelada' })
      throw new ConvexError('A prévia venceu (30 min). Peça de novo ao PK Assistente uma prévia atualizada.')
    }
    await ctx.db.patch(p._id, { status: 'executando' })
    return { titulo: p.titulo, itens: p.itens }
  },
})

export const finalizarExecucao = internalMutation({
  args: { id: v.string(), resultado: v.array(v.object({ rotulo: v.string(), ok: v.boolean(), erro: v.optional(v.string()), info: v.optional(v.string()) })) },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const id = ctx.db.normalizeId('ia_propostas', a.id)!
    const p = (await ctx.db.get(id))!
    const feitos = a.resultado.filter((r) => r.ok).length
    await ctx.db.patch(id, { status: feitos ? 'executada' : 'falhou', resultado: a.resultado, executada_em: agora() })
    await registrar(ctx, eu, 'ia_executou', 'ia_proposta', id, null, { titulo: p.titulo, feitos, falhas: a.resultado.length - feitos })
  },
})

export const cancelar = mutation({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const eu = await exigirAdmin(ctx)
    const id = ctx.db.normalizeId('ia_propostas', a.id)
    const p = id ? await ctx.db.get(id) : null
    if (!p || p.criado_por !== eu._id) throw new ConvexError('Proposta não encontrada')
    if (p.status === 'pendente') await ctx.db.patch(p._id, { status: 'cancelada' })
  },
})

type Resultado = { rotulo: string; ok: boolean; erro?: string; info?: string }

export const confirmar = action({
  args: { id: v.string() },
  handler: async (ctx, a): Promise<{ resultado: Resultado[] }> => {
    const eu: { id: string } | null = await ctx.runQuery(internal.ia.quemSou, {})
    if (!eu) throw new ConvexError('Sem permissão para esta ação')
    const p: { itens: { rotulo: string; acao: any; esperado?: any }[] } = await ctx.runMutation(internal.ia.iniciarExecucao, { id: a.id })
    const atuais = await produtosResumo(ctx)
    const resultado: Resultado[] = []
    for (const it of p.itens) {
      // item só de prévia (outra linha da mesma edição): segue o resultado do item que fez o salvamento
      if (it.acao?.tipo === 'nada') {
        const ant = resultado.at(-1)
        resultado.push({ rotulo: it.rotulo, ok: ant?.ok ?? false, ...(ant?.erro ? { erro: ant.erro } : {}) })
        continue
      }
      try {
        // se o produto mudou desde a prévia (outra pessoa alterou), não sobrescreve
        if (it.esperado?.produto_id) {
          const prod = atuais.find((x) => x.id === it.esperado.produto_id)
          if (!prod) throw new ConvexError('Produto não existe mais')
          for (const [k, val] of Object.entries(it.esperado.valores ?? {})) {
            if ((prod as any)[k] !== val) throw new ConvexError('Mudou desde a prévia; não alterado')
          }
        }
        const info = await executar(ctx, it.acao)
        resultado.push({ rotulo: it.rotulo, ok: true, ...(info ? { info } : {}) })
      } catch (e) {
        resultado.push({ rotulo: it.rotulo, ok: false, erro: mensagem(e) })
      }
    }
    await ctx.runMutation(internal.ia.finalizarExecucao, { id: a.id, resultado })
    return { resultado }
  },
})

/** Única porta de escrita: cada tipo de ação chama a mutation que o painel já usa. */
async function executar(ctx: any, acao: { tipo: string; args: any }): Promise<string | void> {
  switch (acao.tipo) {
    case 'salvar_produto': await ctx.runMutation(api.admin.salvarProduto, acao.args); return
    case 'criar_produto': {
      const produto = { ...acao.args.produto }
      // categoria criada nesta mesma prévia: só agora ela tem id
      if (acao.args.categoria_nova) {
        const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
        const c = cats.find((x) => slugDe(x.nome) === slugDe(acao.args.categoria_nova))
        if (!c) throw new ConvexError(`Categoria "${acao.args.categoria_nova}" não existe`)
        produto.category_id = c.id
      }
      const id: string = await ctx.runMutation(api.admin.salvarProduto, { produto })
      for (const storageId of acao.args.fotos ?? []) await ctx.runMutation(api.admin.adicionarFotoProduto, { produtoId: id, storageId })
      return
    }
    case 'adicionar_fotos':
      for (const storageId of acao.args.fotos) await ctx.runMutation(api.admin.adicionarFotoProduto, { produtoId: acao.args.produto_id, storageId })
      return
    case 'salvar_categoria': await ctx.runMutation(api.admin.salvarCategoria, acao.args); return
    case 'registrar_pedido': return executarPedido(ctx, acao.args)
    case 'confirmar_pagamento': return executarPagamento(ctx, acao.args)
    case 'mutacao': return executarPainel(ctx, acao as any)
    default: throw new ConvexError('Ação desconhecida')
  }
}

const mensagem = (e: unknown) => {
  if (e instanceof ConvexError) return typeof e.data === 'string' ? e.data : 'Erro'
  const m = (e as Error)?.message ?? String(e)
  return m.replace(/^\[.*?\]\s*/, '').replace(/^Uncaught ConvexError:\s*/, '').split('\n')[0].slice(0, 200)
}

// ───────────── leitura (para a IA) ─────────────

async function produtosResumo(ctx: any): Promise<ProdutoResumo[]> {
  const lista: any[] = await ctx.runQuery(api.loja.produtos, { incluirInativos: true })
  return lista.map((p) => ({
    id: p.id, nome: p.nome, category_id: p.category_id ?? null, preco_venda: p.preco_venda, preco_atacado: p.preco_atacado ?? null,
    qtd_atacado: p.qtd_atacado ?? null, estoque: p.estoque, ativo: p.ativo,
  }))
}

const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)   // Brasília

/** Declarações das ferramentas (formato do Gemini). */
const FERRAMENTAS = [
  {
    name: 'buscar_produtos',
    description: 'Lista produtos do catálogo (inclusive inativos) com id, nome, categoria, preços, atacado e estoque. Use antes de qualquer alteração para achar os ids.',
    parameters: { type: 'OBJECT', properties: {
      busca: { type: 'STRING', description: 'Palavras do nome (opcional)' },
      categoria_id: { type: 'STRING', description: 'Id da categoria (opcional)' },
    } },
  },
  { name: 'listar_categorias', description: 'Lista as categorias (id, nome, ativa).', parameters: { type: 'OBJECT', properties: {} } },
  {
    name: 'buscar_pedidos',
    description: 'Lista pedidos recentes (código, status, cliente, total, data). Filtra por texto (código, nome ou telefone) e/ou status.',
    parameters: { type: 'OBJECT', properties: {
      busca: { type: 'STRING' },
      status: { type: 'STRING', description: 'recebido, aguardando_atendimento, em_atendimento, aguardando_pagamento, pago, aguardando_entrega, em_entrega, enviado, entregue, cancelado, reserva_expirada' },
    } },
  },
  {
    name: 'ver_pedido', description: 'Detalhes de um pedido pelo código (ex.: EL-1234) ou id.',
    parameters: { type: 'OBJECT', properties: { codigo: { type: 'STRING' } }, required: ['codigo'] },
  },
  {
    name: 'calcular_frete',
    description: 'Calcula opções de frete (Sedex/Jadlog por centro, motoboy) para um CEP. Sem itens, usa o pacote padrão da loja.',
    parameters: { type: 'OBJECT', properties: {
      cep: { type: 'STRING' },
      itens: { type: 'ARRAY', items: { type: 'OBJECT', properties: { produto_id: { type: 'STRING' }, qtd: { type: 'NUMBER' } }, required: ['produto_id', 'qtd'] } },
    }, required: ['cep'] },
  },
  {
    name: 'resumo_vendas', description: 'Faturamento, pedidos, itens, custo e lucro num período (datas AAAA-MM-DD).',
    parameters: { type: 'OBJECT', properties: { de: { type: 'STRING' }, ate: { type: 'STRING' } }, required: ['de', 'ate'] },
  },
  {
    name: 'alterar_precos',
    description: 'PREPARA (não executa) uma alteração de preços, de um ou vários produtos. O sistema calcula os valores e mostra a prévia para o usuário confirmar. Informe ao menos um filtro (produto_ids, categoria_id ou busca).',
    parameters: { type: 'OBJECT', properties: {
      produto_ids: { type: 'ARRAY', items: { type: 'STRING' } },
      categoria_id: { type: 'STRING' },
      busca: { type: 'STRING' },
      operacao: { type: 'STRING', enum: ['percentual', 'somar', 'definir'], description: 'percentual: +10 = aumenta 10%, -5 = desconto 5%; somar: soma reais (negativo diminui); definir: valor final em reais' },
      valor: { type: 'NUMBER' },
      campo: { type: 'STRING', enum: ['preco_venda', 'preco_atacado', 'ambos'], description: 'Padrão: preco_venda' },
      terminar_em: { type: 'NUMBER', description: 'Opcional: centavos finais (ex.: 0.90 para terminar em ,90), arredondando para cima' },
    }, required: ['operacao', 'valor'] },
  },
  {
    name: 'editar_produto',
    description: 'PREPARA (não executa) a edição de UM produto já cadastrado. Envie só os campos que mudam. O usuário confirma na prévia.',
    parameters: { type: 'OBJECT', properties: {
      produto_id: { type: 'STRING' },
      nome: { type: 'STRING' }, descricao: { type: 'STRING' }, apresentacao: { type: 'STRING' },
      preco_venda: { type: 'NUMBER' }, preco_atacado: { type: 'NUMBER' }, qtd_atacado: { type: 'NUMBER' },
      estoque: { type: 'NUMBER', description: 'Estoque final (não é a diferença)' }, estoque_minimo: { type: 'NUMBER' },
      ativo: { type: 'BOOLEAN' }, destaque: { type: 'BOOLEAN' }, categoria_id: { type: 'STRING' },
      peso_g: { type: 'NUMBER' }, altura_cm: { type: 'NUMBER' }, largura_cm: { type: 'NUMBER' }, comprimento_cm: { type: 'NUMBER' },
    }, required: ['produto_id'] },
  },
  {
    name: 'criar_produto',
    description: 'PREPARA (não executa) o cadastro de UM produto novo, com fotos opcionais (imagens da última mensagem). O usuário confirma na prévia.',
    parameters: { type: 'OBJECT', properties: {
      nome: { type: 'STRING' }, preco_venda: { type: 'NUMBER' },
      categoria_id: { type: 'STRING', description: 'Categoria existente' },
      categoria_nova: { type: 'STRING', description: 'Nome de uma categoria criada NESTA mesma prévia com salvar_categoria' },
      descricao: { type: 'STRING' }, apresentacao: { type: 'STRING', description: 'Ex.: frasco 30 ml, caixa com 60 cápsulas' },
      preco_atacado: { type: 'NUMBER' }, qtd_atacado: { type: 'NUMBER' }, custo: { type: 'NUMBER' },
      estoque: { type: 'NUMBER' }, estoque_minimo: { type: 'NUMBER' }, ativo: { type: 'BOOLEAN', description: 'Padrão: true' }, destaque: { type: 'BOOLEAN' },
      peso_g: { type: 'NUMBER' }, altura_cm: { type: 'NUMBER' }, largura_cm: { type: 'NUMBER' }, comprimento_cm: { type: 'NUMBER' },
      fotos: { type: 'ARRAY', items: { type: 'NUMBER' }, description: 'Números das imagens anexadas (1, 2…) a usar como fotos, na ordem' },
    }, required: ['nome', 'preco_venda'] },
  },
  {
    name: 'adicionar_fotos',
    description: 'PREPARA (não executa) a inclusão de fotos (imagens da última mensagem) num produto já cadastrado.',
    parameters: { type: 'OBJECT', properties: {
      produto_id: { type: 'STRING' },
      fotos: { type: 'ARRAY', items: { type: 'NUMBER' }, description: 'Números das imagens anexadas (1, 2…)' },
    }, required: ['produto_id', 'fotos'] },
  },
  {
    name: 'salvar_categoria',
    description: 'PREPARA (não executa) a criação de uma categoria (sem categoria_id) ou a edição de uma existente (com categoria_id).',
    parameters: { type: 'OBJECT', properties: {
      categoria_id: { type: 'STRING' }, nome: { type: 'STRING' }, ativo: { type: 'BOOLEAN' }, ordem: { type: 'NUMBER' },
      icone: { type: 'STRING', enum: ICONES },
    } },
  },
]

const SISTEMA = (nome: string) => `Você é o PK Assistente, o assistente administrativo do painel da Elevva Pharma Shop (loja online com atendimento pelo WhatsApp).
Fala com ${nome}, administrador(a). Responda em português do Brasil, curto e direto. Valores em reais (R$). Hoje é ${hoje()}.
Estilo: escreva em frases corridas, como numa conversa. Não use markdown: nada de asteriscos, negrito, títulos, listas com marcadores nem tabelas. Para várias opções, use frases curtas separadas por ponto ou ponto e vírgula. Exemplo: em vez de uma lista, escreva "Para o CEP 26310080, o Sedex do Rio sai por R$ 11,68 em 1 dia útil; a Jadlog do Rio, por R$ 15,69 em 7 dias; e a de São Paulo, por R$ 16,28 em 5 dias úteis".
Regras:
- Nunca invente ids, preços ou dados: consulte com as ferramentas (buscar_produtos, listar_categorias, buscar_pedidos…).
- Alterações (toda ferramenta cuja descrição começa com PREPARA) NÃO são executadas por você: elas geram uma prévia que o usuário confirma num botão. Depois de preparar, diga em uma frase o que vai mudar e peça para conferir e confirmar.
- Se o pedido for ambíguo (ex.: mais de um produto com o mesmo nome), pergunte antes de preparar.
- Novo produto (criar_produto): precisa de nome e preço; se faltar o preço, pergunte. Use a categoria existente que combinar (listar_categorias); se não houver, pergunte se deve criar uma nova (salvar_categoria) e passe categoria_nova com o mesmo nome. Pode escrever uma descrição curta e vendedora a partir das fotos e do que o usuário disse, sem inventar dados técnicos.
- Imagens: as da última mensagem são numeradas 1, 2, 3… na ordem. Para usar como fotos do produto, passe esses números em "fotos".
${REGRAS_PEDIDOS}
- Configurações sensíveis (horário comercial, conteúdo do site, provedor de frete) e cadastro de equipe só pela tela do painel: indique onde fica.
- Se não houver ferramenta para algo, diga que ainda não consegue fazer isso pelo chat.`



/** Executa uma ferramenta. Leitura devolve dados; escrita acrescenta itens à proposta e devolve o resumo. */
async function ferramenta(ctx: any, nome: string, args: any, turno: Turno): Promise<unknown> {
  const { pend } = turno
  switch (nome) {
    case 'buscar_produtos': {
      const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
      const lista = filtrar(await produtosResumo(ctx), { busca: args.busca, categoria_id: args.categoria_id })
      return { total: lista.length, produtos: lista.slice(0, 80).map((p) => ({ ...p, categoria: cats.find((c) => c.id === p.category_id)?.nome ?? null })) }
    }
    case 'listar_categorias': {
      const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
      return cats.map((c) => ({ id: c.id, nome: c.nome, ativa: c.ativo }))
    }
    case 'buscar_pedidos': {
      const todos: any[] = await ctx.runQuery(api.pedidos.listar, {})
      const b = String(args.busca ?? '').toLowerCase().trim()
      const dig = b.replace(/\D/g, '')
      const lista = todos.filter((o) => (!args.status || o.status === args.status)
        && (!b || String(o.codigo).toLowerCase().includes(b) || String(o.cliente_nome ?? '').toLowerCase().includes(b) || (dig.length >= 4 && String(o.cliente_telefone ?? '').includes(dig))))
      return { total: lista.length, pedidos: lista.slice(0, 25).map((o) => ({
        id: o.id, codigo: o.codigo, status: o.status, cliente: o.cliente_nome, telefone: o.cliente_telefone, total: o.total,
        pagamento: o.forma_pagamento, entrega: o.entrega, criado_em: o.created_at,
      })) }
    }
    case 'ver_pedido': {
      const todos: any[] = await ctx.runQuery(api.pedidos.listar, {})
      const c = String(args.codigo ?? '').trim().toLowerCase()
      const o = todos.find((x) => x.id === args.codigo || String(x.codigo).toLowerCase() === c)
      if (!o) return { erro: 'Pedido não encontrado' }
      return {
        id: o.id, codigo: o.codigo, status: o.status, cliente: o.cliente_nome, telefone: o.cliente_telefone, endereco: o.endereco,
        itens: (o.order_items ?? []).map((i: any) => ({ nome: i.nome, qtd: i.qtd, preco_unit: i.preco_unit })),
        subtotal: o.subtotal, desconto: o.desconto_valor, frete: o.frete_valor, total: o.total, pagamento: o.forma_pagamento,
        pago_valor: o.pago_valor, pago_em: o.pago_em, entrega: o.entrega, rastreio: o.rastreio, observacao: o.observacao, criado_em: o.created_at,
      }
    }
    case 'calcular_frete': {
      const itens = (args.itens ?? []).map((i: any) => ({ product_id: String(i.produto_id), qtd: Number(i.qtd) || 1 }))
      const r: any = await ctx.runAction(api.frete.opcoes, { cep: String(args.cep ?? ''), items: itens, pacote: itens.length ? undefined : 'padrao', salvar: false })
      if (r?.erro) return { erro: r.mensagem ?? r.erro }
      return {
        opcoes: (r.opcoes ?? []).map((o: any) => ({ servico: o.servico, centro: o.centro?.nome, valor: o.valor, prazo_dias: o.prazo_dias })),
        motoboy: r.motoboy ? { centro: r.motoboy.centro?.nome, distancia_km: r.motoboy.distancia_km } : null,
        erros: r.erros, pacote_padrao: !itens.length,
      }
    }
    case 'resumo_vendas': {
      const r: any = await ctx.runQuery(api.relatorios.resumo, { de: String(args.de), ate: String(args.ate) })
      return { pedidos: r.pedidos, itens: r.itens, faturamento: r.faturamento, custo: r.custo, lucro: r.lucro }
    }
    case 'alterar_precos': return prepararPrecos(ctx, args, pend)
    case 'editar_produto': return prepararEdicao(ctx, args, pend)
    case 'criar_produto': return prepararNovoProduto(ctx, args, turno)
    case 'adicionar_fotos': return prepararFotos(ctx, args, turno)
    case 'salvar_categoria': return prepararCategoria(ctx, args, pend)
    case 'registrar_pedido_pago': return prepararPedido(ctx, args, pend)
    case 'confirmar_pagamento': return prepararPagamento(ctx, args, pend)
    case 'listar_equipe': {
      const eq: any[] = await ctx.runQuery(api.equipe.listar, {})
      return eq.map((p) => ({ id: p.id, nome: p.nome, papel: p.role, ativo: p.ativo }))
    }
    default:
      if (LEITURAS_PAINEL.has(nome)) return lerPainel(ctx, nome, args)
      if (ESCRITAS_PAINEL.has(nome)) return prepararPainel(ctx, nome, args, pend)
      return { erro: 'Ferramenta desconhecida' }
  }
}

async function prepararPrecos(ctx: any, a: any, pend: Pendente[]) {
  const op = a.operacao as Operacao
  if (!['percentual', 'somar', 'definir'].includes(op)) return { erro: 'Operação inválida' }
  const valor = Number(a.valor)
  if (!Number.isFinite(valor)) return { erro: 'Valor inválido' }
  if (!a.produto_ids?.length && !a.categoria_id && !a.busca) return { erro: 'Informe produto_ids, categoria_id ou busca' }
  const campos: CampoPreco[] = a.campo === 'ambos' ? ['preco_venda', 'preco_atacado'] : a.campo === 'preco_atacado' ? ['preco_atacado'] : ['preco_venda']
  const terminar = a.terminar_em == null ? null : Number(a.terminar_em)
  const alvo = filtrar(await produtosResumo(ctx), { produto_ids: a.produto_ids, categoria_id: a.categoria_id, busca: a.busca })
  if (!alvo.length) return { erro: 'Nenhum produto encontrado com esse filtro' }
  if (alvo.length > MAX_ITENS) return { erro: `Filtro pega ${alvo.length} produtos; o limite por vez é ${MAX_ITENS}` }
  const itens: Pendente['itens'] = []
  const ignorados: string[] = []
  for (const p of alvo) {
    const novo: Record<string, number> = {}
    const esperado: Record<string, number | null> = {}
    for (const c of campos) {
      const atual = p[c]
      if (atual == null) continue   // sem preço de atacado: não cria do nada
      const n = novoPreco(atual, op, valor, terminar)
      if (n == null) { ignorados.push(`${p.nome} (resultado inválido)`); continue }
      if (n !== atual) { novo[c] = n; esperado[c] = atual }
    }
    if (!Object.keys(novo).length) continue
    const fmt = (o: Record<string, number | null>) => Object.entries(o).map(([k, val]) => (campos.length > 1 ? (k === 'preco_venda' ? 'varejo ' : 'atacado ') : '') + brl(val)).join(' · ')
    itens.push({ rotulo: p.nome, antes: fmt(esperado), depois: fmt(novo), acao: { tipo: 'salvar_produto', args: { produto: { id: p.id, ...novo } } }, esperado: { produto_id: p.id, valores: esperado } })
  }
  if (!itens.length) return { erro: 'Nenhum preço mudaria com essa regra', ignorados }
  const desc = op === 'percentual' ? `${valor > 0 ? '+' : ''}${valor}%` : op === 'somar' ? `${valor > 0 ? '+' : ''}${brl(valor)}` : `= ${brl(valor)}`
  pend.push({ titulo: `Alterar preços (${desc}) de ${itens.length} produto${itens.length > 1 ? 's' : ''}`, itens })
  return { prévia_criada: true, produtos: itens.length, ignorados, exemplo: itens.slice(0, 5).map((i) => `${i.rotulo}: ${i.antes} → ${i.depois}`) }
}

const CAMPOS_EDICAO: Record<string, string> = {
  nome: 'Nome', descricao: 'Descrição', apresentacao: 'Apresentação', preco_venda: 'Preço', preco_atacado: 'Preço atacado', qtd_atacado: 'Qtd. atacado',
  estoque: 'Estoque', estoque_minimo: 'Estoque mínimo', ativo: 'Ativo', destaque: 'Destaque', category_id: 'Categoria',
  peso_g: 'Peso (g)', altura_cm: 'Altura (cm)', largura_cm: 'Largura (cm)', comprimento_cm: 'Comprimento (cm)',
}

async function prepararEdicao(ctx: any, a: any, pend: Pendente[]) {
  const lista: any[] = await ctx.runQuery(api.loja.produtos, { incluirInativos: true })
  const p = lista.find((x) => x.id === a.produto_id)
  if (!p) return { erro: 'Produto não encontrado; use buscar_produtos para achar o id' }
  const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
  const entrada: Record<string, unknown> = { ...a }
  if (entrada.categoria_id !== undefined) entrada.category_id = entrada.categoria_id
  const mud: Record<string, unknown> = {}
  const esperado: Record<string, unknown> = {}
  const linhas: string[][] = []
  const mostra = (k: string, val: unknown) => val == null || val === '' ? '—'
    : k === 'category_id' ? (cats.find((c) => c.id === val)?.nome ?? '?')
    : typeof val === 'boolean' ? (val ? 'sim' : 'não')
    : ['preco_venda', 'preco_atacado'].includes(k) ? brl(val as number)
    : String(val).length > 80 ? String(val).slice(0, 77) + '…' : String(val)
  for (const k of Object.keys(CAMPOS_EDICAO)) {
    if (entrada[k] === undefined) continue
    if (k === 'category_id' && entrada[k] && !cats.some((c) => c.id === entrada[k])) return { erro: 'Categoria não encontrada' }
    if (JSON.stringify(entrada[k]) === JSON.stringify(p[k] ?? null)) continue
    mud[k] = entrada[k]; esperado[k] = p[k] ?? null
    linhas.push([CAMPOS_EDICAO[k], mostra(k, p[k]), mostra(k, entrada[k])])
  }
  if (!linhas.length) return { erro: 'Nada mudaria: os valores já são esses' }
  pend.push({
    titulo: `Editar "${p.nome}"`,
    itens: linhas.map(([campo, antes, depois], i) => ({
      rotulo: campo, antes, depois,
      // a ação inteira vai no 1º item; os outros só mostram a prévia (a edição é um único salvamento)
      acao: i === 0 ? { tipo: 'salvar_produto', args: { produto: { id: p.id, ...mud } } } : { tipo: 'nada' },
      ...(i === 0 ? { esperado: { produto_id: p.id, valores: Object.fromEntries(Object.entries(esperado).filter(([k]) => k in { preco_venda: 1, preco_atacado: 1, qtd_atacado: 1, estoque: 1, ativo: 1, nome: 1, category_id: 1 })) } } : {}),
    })),
  })
  return { prévia_criada: true, mudancas: linhas.map(([c, x, y]) => `${c}: ${x} → ${y}`) }
}

/** Imagens da última mensagem escolhidas pelos números 1, 2… (sem repetir). */
function fotosEscolhidas(turno: Turno, numeros: unknown): Id<'_storage'>[] | string {
  const ns = Array.isArray(numeros) ? numeros.map(Number) : []
  const out: Id<'_storage'>[] = []
  for (const n of ns) {
    const id = turno.anexos[n - 1]
    if (!Number.isInteger(n) || !id) return `Não há imagem ${n} nesta mensagem (anexadas: ${turno.anexos.length})`
    if (!out.includes(id)) out.push(id)
  }
  return out
}
async function urls(ctx: any, ids: Id<'_storage'>[]) {
  return (await Promise.all(ids.map((id) => ctx.storage.getUrl(id)))).filter(Boolean) as string[]
}

const CAMPOS_NOVO: Record<string, string> = {
  nome: 'Nome', category_id: 'Categoria', preco_venda: 'Preço', preco_atacado: 'Preço atacado', qtd_atacado: 'Qtd. atacado', custo: 'Custo',
  estoque: 'Estoque', estoque_minimo: 'Estoque mínimo', apresentacao: 'Apresentação', descricao: 'Descrição', ativo: 'Ativo', destaque: 'Destaque',
  peso_g: 'Peso (g)', altura_cm: 'Altura (cm)', largura_cm: 'Largura (cm)', comprimento_cm: 'Comprimento (cm)',
}

async function prepararNovoProduto(ctx: any, a: any, turno: Turno) {
  const nome = String(a.nome ?? '').trim()
  if (!nome) return { erro: 'Informe o nome do produto' }
  const preco = Number(a.preco_venda)
  if (!(preco > 0)) return { erro: 'Informe o preço de venda' }
  const produtos = await produtosResumo(ctx)
  const igual = produtos.find((p) => slugDe(p.nome) === slugDe(nome))
  if (igual) return { erro: `Já existe um produto com esse nome: "${igual.nome}" (id ${igual.id}). Para mudar ele, use editar_produto.` }
  const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
  let categoriaNova: string | null = null
  const produto: Record<string, unknown> = { nome, preco_venda: preco, ativo: a.ativo ?? true }
  if (a.categoria_id) {
    if (!cats.some((c) => c.id === a.categoria_id)) return { erro: 'Categoria não encontrada; use listar_categorias' }
    produto.category_id = a.categoria_id
  } else if (a.categoria_nova) {
    const nova = String(a.categoria_nova).trim()
    const existente = cats.find((c) => slugDe(c.nome) === slugDe(nova))
    if (existente) produto.category_id = existente.id
    else if (turno.pend.some((p) => p.categoria && p.itens[0]?.acao?.args?.categoria?.nome && slugDe(p.itens[0].acao.args.categoria.nome) === slugDe(nova))) categoriaNova = nova
    else return { erro: `A categoria "${nova}" não existe. Prepare antes a criação dela com salvar_categoria.` }
  }
  for (const k of ['descricao', 'apresentacao', 'preco_atacado', 'qtd_atacado', 'custo', 'estoque', 'estoque_minimo', 'destaque', 'peso_g', 'altura_cm', 'largura_cm', 'comprimento_cm']) {
    if (a[k] !== undefined && a[k] !== null && a[k] !== '') produto[k] = a[k]
  }
  const fotos = fotosEscolhidas(turno, a.fotos)
  if (typeof fotos === 'string') return { erro: fotos }
  const mostra = (k: string, val: unknown) => k === 'category_id' ? (cats.find((c) => c.id === val)?.nome ?? '?')
    : typeof val === 'boolean' ? (val ? 'sim' : 'não')
    : ['preco_venda', 'preco_atacado', 'custo'].includes(k) ? brl(Number(val))
    : String(val).length > 120 ? String(val).slice(0, 117) + '…' : String(val)
  const linhas: { rotulo: string; antes: string; depois: string; imagens?: string[] }[] = Object.keys(CAMPOS_NOVO)
    .filter((k) => produto[k] !== undefined)
    .map((k) => ({ rotulo: CAMPOS_NOVO[k], antes: '—', depois: mostra(k, produto[k]) }))
  if (categoriaNova) linhas.splice(1, 0, { rotulo: 'Categoria', antes: '—', depois: `${categoriaNova} (nova)` })
  if (fotos.length) linhas.push({ rotulo: 'Fotos', antes: '—', depois: `${fotos.length} foto${fotos.length > 1 ? 's' : ''}`, imagens: await urls(ctx, fotos) })
  turno.pend.push({
    titulo: `Cadastrar produto "${nome}"`,
    itens: linhas.map((l, i) => ({
      ...l,
      acao: i === 0 ? { tipo: 'criar_produto', args: { produto, fotos, ...(categoriaNova ? { categoria_nova: categoriaNova } : {}) } } : { tipo: 'nada' },
    })),
  })
  return { prévia_criada: true, campos: linhas.map((l) => `${l.rotulo}: ${l.depois}`) }
}

async function prepararFotos(ctx: any, a: any, turno: Turno) {
  const p = (await produtosResumo(ctx)).find((x) => x.id === a.produto_id)
  if (!p) return { erro: 'Produto não encontrado; use buscar_produtos para achar o id' }
  const fotos = fotosEscolhidas(turno, a.fotos)
  if (typeof fotos === 'string') return { erro: fotos }
  if (!fotos.length) return { erro: 'Nenhuma imagem anexada para adicionar' }
  turno.pend.push({
    titulo: `Adicionar ${fotos.length} foto${fotos.length > 1 ? 's' : ''} em "${p.nome}"`,
    itens: [{ rotulo: p.nome, antes: '—', depois: `+${fotos.length} foto${fotos.length > 1 ? 's' : ''}`, imagens: await urls(ctx, fotos),
      acao: { tipo: 'adicionar_fotos', args: { produto_id: p.id, fotos } } }],
  })
  return { prévia_criada: true }
}

async function prepararCategoria(ctx: any, a: any, pend: Pendente[]) {
  const cats: any[] = await ctx.runQuery(api.loja.categorias, { incluirInativas: true })
  if (a.icone !== undefined && !ICONES.includes(a.icone)) return { erro: 'Ícone inválido' }
  const nome = a.nome === undefined ? undefined : String(a.nome).trim()
  if (a.categoria_id) {
    const c = cats.find((x) => x.id === a.categoria_id)
    if (!c) return { erro: 'Categoria não encontrada' }
    if (nome && cats.some((x) => x.id !== c.id && slugDe(x.nome) === slugDe(nome))) return { erro: 'Já existe outra categoria com esse nome' }
    const mud: Record<string, unknown> = {}
    const linhas: [string, string, string][] = []
    const sn = (b: boolean) => (b ? 'sim' : 'não')
    if (nome && nome !== c.nome) { mud.nome = nome; linhas.push(['Nome', c.nome, nome]) }
    if (a.ativo !== undefined && a.ativo !== c.ativo) { mud.ativo = !!a.ativo; linhas.push(['Ativa', sn(c.ativo), sn(!!a.ativo)]) }
    if (a.ordem !== undefined && Number(a.ordem) !== c.ordem) { mud.ordem = Number(a.ordem); linhas.push(['Ordem', String(c.ordem), String(a.ordem)]) }
    if (a.icone !== undefined && a.icone !== c.icone) { mud.icone = a.icone; linhas.push(['Ícone', c.icone, a.icone]) }
    if (!linhas.length) return { erro: 'Nada mudaria' }
    pend.push({ titulo: `Editar categoria "${c.nome}"`, categoria: true, itens: linhas.map(([rotulo, antes, depois], i) => ({
      rotulo, antes, depois, acao: i === 0 ? { tipo: 'salvar_categoria', args: { categoria: { id: c.id, ...mud } } } : { tipo: 'nada' } })) })
    return { prévia_criada: true }
  }
  if (!nome) return { erro: 'Informe o nome da nova categoria' }
  const igual = cats.find((x) => slugDe(x.nome) === slugDe(nome))
  if (igual) return { erro: `Já existe a categoria "${igual.nome}" (id ${igual.id})` }
  const categoria = { nome, icone: a.icone ?? 'package', ativo: a.ativo ?? true, ordem: a.ordem ?? (Math.max(0, ...cats.map((c) => c.ordem ?? 0)) + 1) }
  pend.push({ titulo: `Criar categoria "${nome}"`, categoria: true, itens: [{ rotulo: 'Nova categoria', antes: '—', depois: nome, acao: { tipo: 'salvar_categoria', args: { categoria } } }] })
  return { prévia_criada: true }
}

// ───────────── conversa (Gemini) ─────────────

const vMensagem = v.object({
  papel: v.union(v.literal('usuario'), v.literal('ia')),
  texto: v.string(),
  anexos: v.optional(v.array(v.id('_storage'))),
})

function base64(buf: ArrayBuffer) {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Modelo do Gemini: GEMINI_MODEL no Convex, ou o padrão. */
/**
 * Modelo do Gemini: GEMINI_MODEL no Convex, ou o padrão. O padrão é o apelido `gemini-flash-lite-latest` (Flash-Lite atual,
 * mantido pelo Google): em produção ele responde em poucos segundos, enquanto o Flash completo vinha estourando 30 s por
 * sobrecarga. Por ser apelido, a aposentadoria de uma versão não derruba o assistente.
 */
const MODELO_PADRAO = 'gemini-flash-lite-latest'
const modeloGemini = () => (process.env.GEMINI_MODEL ?? '').trim() || MODELO_PADRAO

/**
 * Raciocínio interno do modelo (Gemini 3.x vem com ele ligado e fica lento). Padrão `low`: respostas rápidas, suficiente
 * para consultas e para montar prévias, já que as contas de preço são feitas no servidor. GEMINI_THINKING muda o nível
 * (low, medium, high) e `off` não manda o parâmetro (usa o padrão do modelo).
 */
function geracao() {
  const nivel = (process.env.GEMINI_THINKING ?? '').trim().toLowerCase() || 'low'
  return { temperature: 0.2, ...(nivel === 'off' ? {} : { thinkingConfig: { thinkingLevel: nivel } }) }
}

/**
 * Modelo reserva: usado quando o principal está sobrecarregado (5xx), demora demais, estoura o limite (429) ou não existe
 * mais (404). Padrão `gemini-flash-latest` (apelido do Google para o Flash completo atual: mais capaz, porém mais disputado).
 * GEMINI_MODEL_RESERVA troca o reserva; `off` desliga.
 */
const RESERVA_PADRAO = 'gemini-flash-latest'
function modelos(): string[] {
  const principal = modeloGemini()
  const r = (process.env.GEMINI_MODEL_RESERVA ?? '').trim()
  const reserva = r.toLowerCase() === 'off' ? null : r || RESERVA_PADRAO
  return reserva && reserva !== principal ? [principal, reserva] : [principal]
}
/** Espera máxima por modelo: passou disso, tenta o reserva (antes eram 60 s parados num modelo só). */
const TEMPO_MODELO_MS = 30_000
/** Falhas em que vale tentar o modelo reserva. */
const TROCA = new Set([404, 429, 500, 502, 503, 504])

async function gemini(body: any): Promise<any> {
  const chave = process.env.GEMINI_API_KEY
  if (!chave) throw new ConvexError('O PK Assistente ainda não foi configurado (falta a chave GEMINI_API_KEY no Convex).')
  const lista = modelos()
  const falhas: number[] = []   // código de cada modelo que falhou (0 = demorou demais)
  for (const modelo of lista) {
    let corpo = body
    for (;;) {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), TEMPO_MODELO_MS)
      let r: Response
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(corpo), signal: ctl.signal,
        })
      } catch {
        console.error(`PK Assistente: Gemini não respondeu em ${TEMPO_MODELO_MS / 1000} s (modelo ${modelo})`)
        falhas.push(0)
        break
      } finally { clearTimeout(timer) }
      if (r.ok) {
        if (falhas.length) console.warn(`PK Assistente: respondido pelo modelo reserva ${modelo}`)
        const j: any = await r.json()
        return { ...j, modelVersion: j?.modelVersion ?? modelo }   // o rodapé mostra quem respondeu de fato
      }
      // registro para diagnóstico (log do Convex): só o código e a mensagem do Google, NUNCA o conteúdo da conversa
      const j: any = await r.json().catch(() => ({}))
      const detalhe = String(j?.error?.message ?? '').slice(0, 300)
      // modelo que não aceita o nível de raciocínio pedido: repete no mesmo modelo sem ele
      if (r.status === 400 && corpo?.generationConfig?.thinkingConfig && /thinking/i.test(detalhe)) {
        console.warn(`PK Assistente: modelo ${modelo} recusou thinkingConfig; seguindo sem ele`)
        const { thinkingConfig, ...resto } = corpo.generationConfig
        void thinkingConfig
        corpo = { ...corpo, generationConfig: resto }
        continue
      }
      console.error(`PK Assistente: Gemini respondeu ${r.status} (modelo ${modelo})${detalhe ? ': ' + detalhe : ''}`)
      if (TROCA.has(r.status)) { falhas.push(r.status); break }   // tenta o próximo modelo
      // erro do pedido ou da chave: trocar de modelo não resolve
      if ((r.status === 400 || r.status === 401 || r.status === 403) && /API key|permission|unauthenticated/i.test(detalhe)) {
        throw new ConvexError('A chave do Gemini (GEMINI_API_KEY) é inválida ou sem permissão.')
      }
      throw new ConvexError('O PK Assistente não conseguiu atender esse pedido. Tente escrever de outro jeito.')
    }
  }
  // todos os modelos falharam
  if (falhas.every((s) => s === 429)) throw new ConvexError('O PK Assistente atingiu o limite de uso por agora. Espere alguns minutos e tente de novo.')
  if (falhas.every((s) => s === 404)) {
    throw new ConvexError('O modelo do Gemini configurado não existe mais. Apague a variável GEMINI_MODEL no Convex (para usar o padrão) ou troque por um modelo atual.')
  }
  if (falhas.every((s) => s === 0)) throw new ConvexError('O PK Assistente demorou para responder. Tente de novo.')
  throw new ConvexError('O PK Assistente está indisponível agora. Tente de novo em instantes.')
}

export const conversar = action({
  args: { mensagens: v.array(vMensagem) },
  handler: async (ctx, a): Promise<{ texto: string; modelo: string | null; proposta: null | { id: string; titulo: string; itens: { rotulo: string; antes: string; depois: string; imagens?: string[] }[]; expira_em: string } }> => {
    const eu: { id: string; nome: string } | null = await ctx.runQuery(internal.ia.quemSou, {})
    if (!eu) throw new ConvexError('Sem permissão para esta ação')
    const msgs = a.mensagens.slice(-MAX_MENSAGENS)
    if (!msgs.length || msgs.at(-1)!.papel !== 'usuario') throw new ConvexError('Mensagem vazia')

    // imagens só da última mensagem (as antigas já foram lidas; reenviar gastaria a cota)
    const contents: any[] = []
    for (const [i, m] of msgs.entries()) {
      const parts: any[] = []
      const ultima = i === msgs.length - 1
      for (const sid of m.anexos ?? []) {
        if (!ultima) { parts.push({ text: '[imagem enviada antes]' }); continue }
        const blob = await ctx.storage.get(sid as Id<'_storage'>)
        if (!blob) continue
        if (blob.size > 8 * 1024 * 1024) throw new ConvexError('Imagem muito grande (máx. 8 MB)')
        parts.push({ inline_data: { mime_type: blob.type || 'image/jpeg', data: base64(await blob.arrayBuffer()) } })
      }
      let texto = m.texto.slice(0, 4000)
      if (ultima && m.anexos?.length) texto += `\n[${m.anexos.length} imagem(ns) anexada(s) nesta mensagem, numeradas de 1 a ${m.anexos.length}]`
      if (texto.trim()) parts.push({ text: texto })
      if (parts.length) contents.push({ role: m.papel === 'usuario' ? 'user' : 'model', parts })
    }

    const todosAnexos = msgs.flatMap((m) => m.anexos ?? [])
    if (todosAnexos.length) await ctx.runMutation(internal.ia.anotarAnexos, { ids: todosAnexos })
    const turno: Turno = { pend: [], anexos: (msgs.at(-1)!.anexos ?? []) as Id<'_storage'>[] }
    const pend = turno.pend
    // dentro de uma mesma resposta, a mesma consulta (ex.: lista de pedidos ou de produtos) roda uma vez só:
    // várias ferramentas leem os mesmos dados e nada é gravado durante a conversa (gravar só na confirmação)
    const consultas = new Map<string, Promise<any>>()
    // herda tudo do ctx original (storage, runMutation, runAction…) e só troca o runQuery
    const ctxTurno = Object.assign(Object.create(ctx), {
      runQuery: (ref: any, args: any = {}) => {
        const k = getFunctionName(ref) + JSON.stringify(args)
        if (!consultas.has(k)) consultas.set(k, ctx.runQuery(ref, args))
        return consultas.get(k)!
      },
    }) as typeof ctx
    // medição (vai para o log do Convex): só tempos e nomes de ferramentas, nunca o conteúdo
    const t0 = Date.now()
    let tModelo = 0
    let tFerramentas = 0
    const usadas: string[] = []
    let texto = ''
    let modeloUsado = modeloGemini()
    for (let passo = 0; passo < MAX_PASSOS; passo++) {
      const tm = Date.now()
      const r = await gemini({
        system_instruction: { parts: [{ text: SISTEMA(eu.nome) }] },
        contents,
        tools: [{ function_declarations: [...FERRAMENTAS, ...FERRAMENTAS_PEDIDOS, ...FERRAMENTAS_PAINEL] }],
        generationConfig: geracao(),
      })
      tModelo += Date.now() - tm
      if (r?.modelVersion) modeloUsado = String(r.modelVersion)
      const conteudo = r?.candidates?.[0]?.content
      const partes: any[] = conteudo?.parts ?? []
      const chamadas = partes.filter((p) => p.functionCall)
      texto = partes.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim()
      if (!chamadas.length) break
      contents.push(conteudo)
      const respostas: any[] = []
      const tf = Date.now()
      for (const c of chamadas) {
        let saida: unknown
        usadas.push(c.functionCall.name)
        try { saida = await ferramenta(ctxTurno, c.functionCall.name, c.functionCall.args ?? {}, turno) } catch (e) { saida = { erro: mensagem(e) } }
        respostas.push({ functionResponse: { name: c.functionCall.name, response: { resultado: saida } } })
      }
      tFerramentas += Date.now() - tf
      contents.push({ role: 'user', parts: respostas })
      if (passo === MAX_PASSOS - 1) texto = texto || 'Precisei de passos demais para isso. Tente dividir o pedido em partes menores.'
    }

    const seg = (ms: number) => (ms / 1000).toFixed(1) + ' s'
    console.log(`PK Assistente: ${seg(Date.now() - t0)} no total (modelo ${seg(tModelo)}, ferramentas ${seg(tFerramentas)}); ${modeloUsado}; ferramentas: ${usadas.join(', ') || 'nenhuma'}`)

    let proposta = null
    if (pend.length) {
      pend.sort((x, y) => Number(!!y.categoria) - Number(!!x.categoria))   // categoria nova antes do produto que a usa
      const titulo = pend.length === 1 ? pend[0].titulo : pend.map((p) => p.titulo).join(' + ')
      const itens = pend.flatMap((p) => p.itens).slice(0, MAX_ITENS)
      const id: string = await ctx.runMutation(internal.ia.criarProposta, { titulo, itens })
      proposta = { id, titulo, itens: itens.map(({ rotulo, antes, depois, imagens }) => ({ rotulo, antes, depois, ...(imagens ? { imagens } : {}) })), expira_em: new Date(Date.now() + VALIDADE_MIN * 60_000).toISOString() }
    }
    return { texto: semMarkdown(texto) || (proposta ? 'Preparei a alteração abaixo. Confira e confirme.' : 'Não entendi. Pode explicar de outro jeito?'), modelo: modeloUsado, proposta }
  },
})

// ───────────── limpeza dos prints ─────────────
// Prints de pedido têm dados de clientes: o arquivo enviado ao chat é apagado 1 dia depois,
// a não ser que tenha virado foto de produto.

export const anotarAnexos = internalMutation({
  args: { ids: v.array(v.id('_storage')) },
  handler: async (ctx, a) => {
    for (const id of a.ids) {
      if (!(await ctx.db.query('ia_anexos').withIndex('por_storage', (q) => q.eq('storage_id', id)).first())) {
        await ctx.db.insert('ia_anexos', { storage_id: id, created_at: agora() })
      }
    }
  },
})

export const limparAnexos = internalMutation({
  args: {},
  handler: async (ctx) => {
    const limite = new Date(Date.now() - 86400_000).toISOString()
    const velhos = await ctx.db.query('ia_anexos').withIndex('por_criacao', (q) => q.lt('created_at', limite)).take(200)
    let apagados = 0
    for (const an of velhos) {
      const emUso = await ctx.db.query('product_images').withIndex('por_storage', (q) => q.eq('storage_id', an.storage_id)).first()
      if (!emUso && (await ctx.db.system.get(an.storage_id))) { await ctx.storage.delete(an.storage_id); apagados++ }
      await ctx.db.delete(an._id)
    }
    return apagados
  },
})
