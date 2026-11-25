'use node'
/**
 * Ações no grupo — lê a foto da folha com o Claude e devolve um RASCUNHO (nada vira venda aqui).
 * Só ADM. A venda só é gravada depois, por arremates:confirmar, com o preço da dinâmica.
 * Variável de ambiente no Convex: ANTHROPIC_API_KEY
 */
import Anthropic from '@anthropic-ai/sdk'
import { v } from 'convex/values'
import { action } from './_generated/server'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'

const MODEL = 'claude-opus-5-5'
const TIPOS = ['image/jpeg', 'image/png', 'image/webp'] as const
type Tipo = (typeof TIPOS)[number]

// Formato fixo da resposta (structured outputs): o modelo só pode devolver isto.
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['legivel', 'observacao', 'linhas'],
  properties: {
    legivel: { type: 'boolean', description: 'false se a foto estiver ilegível, cortada ou não for uma lista de vendas' },
    observacao: { type: 'string', description: 'Comentário curto em português sobre a leitura (vazio se não houver)' },
    linhas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['cliente', 'produto_lido', 'quantidade', 'item_id', 'confianca', 'marcada', 'riscada', 'grupo', 'obs'],
        properties: {
          cliente: { type: 'string', description: 'Nome do cliente como escrito na linha' },
          produto_lido: { type: 'string', description: 'Produto exatamente como escrito na folha' },
          quantidade: { type: 'integer', description: 'Quantidade da linha; 1 se não houver número' },
          item_id: { type: 'string', description: 'id do item da dinâmica que corresponde ao produto, ou "" se não tiver certeza' },
          confianca: { type: 'string', enum: ['alta', 'media', 'baixa'] },
          marcada: { type: 'boolean', description: 'true se a linha tem o visto (✓) de conferência' },
          riscada: { type: 'boolean', description: 'true se o nome ou a linha estiver riscado/cancelado' },
          grupo: { type: 'string', description: 'Cabeçalho da coluna da linha (ex.: "RS", "SP"); "" se a folha não tiver colunas' },
          obs: { type: 'string', description: 'Anotação da linha que não é produto nem quantidade (ex.: "sedex"); "" se não houver' },
        },
      },
    },
  },
}

const SYSTEM = `Você transcreve folhas de papel com vendas de "arremate" feitas num grupo de WhatsApp de uma loja brasileira.
Cada linha da folha registra uma venda: nome do cliente, produto e, às vezes, a quantidade.
Regras:
- Transcreva todas as linhas de venda, na ordem da folha. Ignore títulos, datas, totais e rabiscos que não sejam vendas.
- "quantidade" é o número de unidades da linha; se não houver número de quantidade, use 1. Não confunda a dose do produto (ex.: "15 mg", "4 ampolas" no nome) com a quantidade vendida.
- Para "item_id", compare o produto escrito com a lista de itens da dinâmica (nome e apelidos). Escolha o id só quando a correspondência for clara, inclusive o número de ampolas/variação. Na dúvida, devolva "" — a pessoa escolhe depois.
- "confianca": "baixa" quando a letra estiver difícil de ler ou você tiver adivinhado parte da linha.
- Se a foto estiver ilegível, cortada ou não for uma lista de vendas, devolva legivel=false e linhas vazias.`

type Resultado = { ok: true; leitura: unknown } | { ok: false; mensagem: string }
type DadosFolha = { id: Id<'arremate_folhas'>; status: string; itens: { id: string; nome: string; apelidos: string[] }[]; padrao: { nome: string; instrucoes: string } | null }

export const lerFolha = action({
  args: { folhaId: v.string(), mediaType: v.string(), imagemBase64: v.string() },
  handler: async (ctx, a): Promise<Resultado> => {
    const eu: { equipe: boolean; admin: boolean } = await ctx.runQuery(internal.frete.quemSou, {})
    if (!eu.admin) return { ok: false, mensagem: 'Apenas ADM.' }
    if (!TIPOS.includes(a.mediaType as Tipo)) return { ok: false, mensagem: 'Formato de imagem não suportado para leitura. Envie JPG ou PNG, ou digite as linhas.' }
    if (a.imagemBase64.length > 7_000_000) return { ok: false, mensagem: 'Imagem grande demais para leitura.' }
    const f: DadosFolha | null = await ctx.runQuery(internal.arremates.dadosLeitura, { folhaId: a.folhaId })
    if (!f) return { ok: false, mensagem: 'Folha não encontrada.' }
    if (f.status === 'confirmada') return { ok: false, mensagem: 'Esta folha já foi confirmada.' }
    if (!f.itens.length) return { ok: false, mensagem: 'Cadastre os itens da dinâmica antes de ler a folha.' }

    const falhar = async (mensagem: string): Promise<Resultado> => {
      await ctx.runMutation(internal.arremates.gravarLeitura, { id: f.id, status: 'falhou', erro: mensagem, modelo: MODEL })
      return { ok: false, mensagem }
    }
    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) return await falhar('Leitura automática não configurada (falta a chave da Anthropic). Digite as linhas.')

    const lista = f.itens.map((i) => `- id=${i.id} | ${i.nome}${i.apelidos?.length ? ` | apelidos: ${i.apelidos.join(', ')}` : ''}`).join('\n')
    const client = new Anthropic({ apiKey })
    let resp: Anthropic.Beta.BetaMessage
    try {
      resp = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',   // se o modelo recusar, a própria API refaz em outro modelo
        output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
        system: f.padrao?.instrucoes ? `${SYSTEM}\n\nPadrão de anotação desta folha (${f.padrao.nome}):\n${f.padrao.instrucoes}` : SYSTEM,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: a.mediaType as Tipo, data: a.imagemBase64 } },
            { type: 'text', text: `Itens da dinâmica:\n${lista}\n\nTranscreva as linhas de venda desta folha.` },
          ],
        }],
      })
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) return await falhar('Muitas leituras ao mesmo tempo. Tente de novo em instantes ou digite as linhas.')
      if (e instanceof Anthropic.AuthenticationError) return await falhar('A chave da Anthropic é inválida. Digite as linhas.')
      if (e instanceof Anthropic.APIError) return await falhar(`Falha na leitura (${e.status}). Digite as linhas.`)
      return await falhar('Falha de conexão com o leitor. Digite as linhas.')
    }
    if (resp.stop_reason === 'refusal') return await falhar('O leitor recusou esta imagem. Digite as linhas.')
    if (resp.stop_reason === 'max_tokens') return await falhar('A folha é longa demais para uma leitura. Divida em duas fotos ou digite as linhas.')
    const texto = resp.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
    let leitura: { legivel: boolean; observacao: string; linhas: { cliente: string; produto_lido: string; quantidade: number; item_id: string; confianca: string;
      marcada?: boolean; riscada?: boolean; grupo?: string; obs?: string }[] }
    try { leitura = JSON.parse(texto) } catch { return await falhar('Não consegui interpretar a leitura. Digite as linhas.') }

    // o servidor só aceita item da própria dinâmica
    const ids = new Set(f.itens.map((i) => i.id))
    const linhas = (leitura.linhas ?? []).map((l, k) => ({
      ref: `L${k + 1}`,
      cliente: String(l.cliente ?? '').trim(),
      produto_lido: String(l.produto_lido ?? '').trim(),
      qtd: Math.max(1, Math.floor(Number(l.quantidade) || 1)),
      item_id: ids.has(l.item_id) ? l.item_id : null,
      confianca: ['alta', 'media', 'baixa'].includes(l.confianca) ? l.confianca : 'baixa',
      marcada: l.marcada !== false,
      riscada: l.riscada === true,
      ignorar: l.riscada === true,   // linha riscada já vem marcada para ignorar (dá para desfazer na prévia)
      grupo: String(l.grupo ?? '').trim().slice(0, 40),
      obs: String(l.obs ?? '').trim().slice(0, 200),
    }))
    const resultado = { legivel: !!leitura.legivel && linhas.length > 0, observacao: leitura.observacao ?? '', linhas, modelo: resp.model }
    await ctx.runMutation(internal.arremates.gravarLeitura, { id: f.id, status: resultado.legivel ? 'lida' : 'falhou', leitura: resultado,
      erro: resultado.legivel ? null : 'Foto ilegível', modelo: resp.model })
    return { ok: true, leitura: resultado }
  },
})
