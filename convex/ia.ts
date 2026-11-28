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
import { ferramenta, mensagem, MAX_ITENS, produtosResumo } from './lib/iaPrepara'
import { base64, gemini, geracao, modeloGemini } from './lib/iaGemini'
import { FERRAMENTAS, SISTEMA } from './lib/iaPrompt'

const VALIDADE_MIN = 30
const MAX_MENSAGENS = 20
const MAX_PASSOS = 6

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

// ───────────── leitura (para a IA) ─────────────

// ───────────── conversa (Gemini) ─────────────

const vMensagem = v.object({
  papel: v.union(v.literal('usuario'), v.literal('ia')),
  texto: v.string(),
  anexos: v.optional(v.array(v.id('_storage'))),
})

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
