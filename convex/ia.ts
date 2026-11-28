/**
 * Área IA do painel (só ADM): chat com o Gemini que consulta e prepara alterações.
 *
 * Regra central: a IA NUNCA grava nada sozinha.
 *  • Ferramentas de LEITURA (produtos, pedidos, frete, vendas) rodam na hora, com as consultas que o painel já usa.
 *  • Ferramentas de ESCRITA só montam uma PROPOSTA (tabela ia_propostas) com a prévia antes → depois. Os valores
 *    "antes" vêm do banco e os preços novos são calculados aqui (convex/lib/ia.ts), nunca pela IA.
 *  • `confirmar` roda cada item com as MESMAS mutations do painel (admin.salvarProduto…), como o ADM logado:
 *    validações e Histórico (audit_log) continuam iguais, e ainda fica o registro "ia_executou".
 *
 * Chave: `npx convex env set GEMINI_API_KEY …` (Google AI Studio). Modelo: GEMINI_MODEL (padrão gemini-2.5-flash).
 */
import { ConvexError, v } from 'convex/values'
import { action, internalMutation, internalQuery, mutation } from './_generated/server'
import { api, internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { agora, exigirAdmin, perfilLogado, registrar } from './lib/acesso'
import { brl, filtrar, novoPreco, type CampoPreco, type Operacao, type ProdutoResumo } from './lib/ia'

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

const vItem = v.object({ rotulo: v.string(), antes: v.string(), depois: v.string(), acao: v.any(), esperado: v.optional(v.any()) })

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
      throw new ConvexError('A prévia venceu (30 min). Peça de novo para a IA montar uma prévia atualizada.')
    }
    await ctx.db.patch(p._id, { status: 'executando' })
    return { titulo: p.titulo, itens: p.itens }
  },
})

export const finalizarExecucao = internalMutation({
  args: { id: v.string(), resultado: v.array(v.object({ rotulo: v.string(), ok: v.boolean(), erro: v.optional(v.string()) })) },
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

type Resultado = { rotulo: string; ok: boolean; erro?: string }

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
        await executar(ctx, it.acao)
        resultado.push({ rotulo: it.rotulo, ok: true })
      } catch (e) {
        resultado.push({ rotulo: it.rotulo, ok: false, erro: mensagem(e) })
      }
    }
    await ctx.runMutation(internal.ia.finalizarExecucao, { id: a.id, resultado })
    return { resultado }
  },
})

/** Única porta de escrita: cada tipo de ação chama a mutation que o painel já usa. */
async function executar(ctx: any, acao: { tipo: string; args: any }) {
  switch (acao.tipo) {
    case 'salvar_produto': await ctx.runMutation(api.admin.salvarProduto, acao.args); return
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
]

const SISTEMA = (nome: string) => `Você é o assistente administrativo do painel da Elevva Pharma Shop (loja online com atendimento pelo WhatsApp).
Fala com ${nome}, administrador(a). Responda em português do Brasil, curto e direto. Valores em reais (R$). Hoje é ${hoje()}.
Regras:
- Nunca invente ids, preços ou dados: consulte com as ferramentas (buscar_produtos, listar_categorias, buscar_pedidos…).
- Alterações (alterar_precos, editar_produto) NÃO são executadas por você: elas geram uma prévia que o usuário confirma num botão. Depois de preparar, diga em uma frase o que vai mudar e peça para conferir e confirmar.
- Se o pedido for ambíguo (ex.: mais de um produto com o mesmo nome), pergunte antes de preparar.
- Se não houver ferramenta para algo, diga que ainda não consegue fazer isso pelo chat.`

type Pendente = { titulo: string; itens: { rotulo: string; antes: string; depois: string; acao: any; esperado?: any }[] }

/** Executa uma ferramenta. Leitura devolve dados; escrita acrescenta itens à proposta e devolve o resumo. */
async function ferramenta(ctx: any, nome: string, args: any, pend: Pendente[]): Promise<unknown> {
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
    default: return { erro: 'Ferramenta desconhecida' }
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

// ───────────── Gemini ─────────────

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

async function gemini(body: unknown): Promise<any> {
  const chave = process.env.GEMINI_API_KEY
  if (!chave) throw new ConvexError('A IA ainda não foi configurada (falta a chave GEMINI_API_KEY no Convex).')
  const modelo = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 60_000)
  let r: Response
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(body), signal: ctl.signal,
    })
  } catch {
    throw new ConvexError('A IA demorou para responder. Tente de novo.')
  } finally { clearTimeout(timer) }
  if (r.status === 429) throw new ConvexError('Limite gratuito da IA atingido por agora. Espere um minuto e tente de novo.')
  if (r.status === 400 || r.status === 403) {
    const j: any = await r.json().catch(() => ({}))
    if (/API key/i.test(j?.error?.message ?? '')) throw new ConvexError('A chave da IA (GEMINI_API_KEY) é inválida.')
    throw new ConvexError('A IA recusou o pedido. Tente escrever de outro jeito.')
  }
  if (!r.ok) throw new ConvexError('A IA está indisponível agora. Tente de novo em instantes.')
  return r.json()
}

export const conversar = action({
  args: { mensagens: v.array(vMensagem) },
  handler: async (ctx, a): Promise<{ texto: string; proposta: null | { id: string; titulo: string; itens: { rotulo: string; antes: string; depois: string }[]; expira_em: string } }> => {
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
      const texto = m.texto.slice(0, 4000)
      if (texto.trim()) parts.push({ text: texto })
      if (parts.length) contents.push({ role: m.papel === 'usuario' ? 'user' : 'model', parts })
    }

    const pend: Pendente[] = []
    let texto = ''
    for (let passo = 0; passo < MAX_PASSOS; passo++) {
      const r = await gemini({
        system_instruction: { parts: [{ text: SISTEMA(eu.nome) }] },
        contents,
        tools: [{ function_declarations: FERRAMENTAS }],
        generationConfig: { temperature: 0.2 },
      })
      const conteudo = r?.candidates?.[0]?.content
      const partes: any[] = conteudo?.parts ?? []
      const chamadas = partes.filter((p) => p.functionCall)
      texto = partes.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim()
      if (!chamadas.length) break
      contents.push(conteudo)
      const respostas: any[] = []
      for (const c of chamadas) {
        let saida: unknown
        try { saida = await ferramenta(ctx, c.functionCall.name, c.functionCall.args ?? {}, pend) } catch (e) { saida = { erro: mensagem(e) } }
        respostas.push({ functionResponse: { name: c.functionCall.name, response: { resultado: saida } } })
      }
      contents.push({ role: 'user', parts: respostas })
      if (passo === MAX_PASSOS - 1) texto = texto || 'Precisei de passos demais para isso. Tente dividir o pedido em partes menores.'
    }

    let proposta = null
    if (pend.length) {
      const titulo = pend.length === 1 ? pend[0].titulo : pend.map((p) => p.titulo).join(' + ')
      const itens = pend.flatMap((p) => p.itens).slice(0, MAX_ITENS)
      const id: string = await ctx.runMutation(internal.ia.criarProposta, { titulo, itens })
      proposta = { id, titulo, itens: itens.map(({ rotulo, antes, depois }) => ({ rotulo, antes, depois })), expira_em: new Date(Date.now() + VALIDADE_MIN * 60_000).toISOString() }
    }
    return { texto: texto || (proposta ? 'Preparei a alteração abaixo. Confira e confirme.' : 'Não entendi. Pode explicar de outro jeito?'), proposta }
  },
})
