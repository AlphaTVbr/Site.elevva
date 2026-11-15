// Vendas de Arremate — lê a foto da folha com o Claude e devolve um RASCUNHO (nada vira venda aqui).
// Só ADM. A venda só é gravada depois, pela função arremate_confirmar, com o preço da dinâmica.
//
// Secret necessário (Supabase › Edge Functions › Secrets): ANTHROPIC_API_KEY
import { createClient } from 'jsr:@supabase/supabase-js@2'
import Anthropic from 'npm:@anthropic-ai/sdk@1.8.0'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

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
} as const

const SYSTEM = `Você transcreve folhas de papel com vendas de "arremate" feitas num grupo de WhatsApp de uma loja brasileira.
Cada linha da folha registra uma venda: nome do cliente, produto e, às vezes, a quantidade.
Regras:
- Transcreva todas as linhas de venda, na ordem da folha. Ignore títulos, datas, totais e rabiscos que não sejam vendas.
- "quantidade" é o número de unidades da linha; se não houver número de quantidade, use 1. Não confunda a dose do produto (ex.: "15 mg", "4 ampolas" no nome) com a quantidade vendida.
- Para "item_id", compare o produto escrito com a lista de itens da dinâmica (nome e apelidos). Escolha o id só quando a correspondência for clara, inclusive o número de ampolas/variação. Na dúvida, devolva "" — a pessoa escolhe depois.
- "confianca": "baixa" quando a letra estiver difícil de ler ou você tiver adivinhado parte da linha.
- Se a foto estiver ilegível, cortada ou não for uma lista de vendas, devolva legivel=false e linhas vazias.`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const auth = req.headers.get('Authorization') ?? ''
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
    const { data: isAdmin } = await userDb.rpc('is_admin')
    if (isAdmin !== true) return json({ erro: 'sem_permissao', mensagem: 'Apenas ADM.' }, 403)

    const body = await req.json().catch(() => ({}))
    const folhaId = String(body.folha_id ?? '')
    const tipo = String(body.media_type ?? '') as Tipo
    const imagem = String(body.imagem_base64 ?? '')
    if (!folhaId || !imagem) return json({ erro: 'dados', mensagem: 'Foto não recebida.' }, 400)
    if (!TIPOS.includes(tipo)) return json({ erro: 'tipo', mensagem: 'Formato de imagem não suportado para leitura. Envie JPG ou PNG, ou digite as linhas.' }, 400)
    if (imagem.length > 7_000_000) return json({ erro: 'tamanho', mensagem: 'Imagem grande demais para leitura.' }, 400)

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const { data: folha } = await db.from('arremate_folhas').select('id,dinamica_id,status').eq('id', folhaId).maybeSingle()
    if (!folha) return json({ erro: 'folha', mensagem: 'Folha não encontrada.' }, 404)
    if (folha.status === 'confirmada') return json({ erro: 'confirmada', mensagem: 'Esta folha já foi confirmada.' }, 409)
    const { data: itens } = await db.from('arremate_itens').select('id,nome,apelidos').eq('dinamica_id', folha.dinamica_id).order('ordem')
    if (!itens?.length) return json({ erro: 'itens', mensagem: 'Cadastre os itens da dinâmica antes de ler a folha.' }, 400)
    // padrão de anotação da dinâmica (como a folha é escrita)
    const { data: din } = await db.from('arremate_dinamicas').select('padrao:arremate_padroes(nome,instrucoes)').eq('id', folha.dinamica_id).maybeSingle()
    const padrao = (din as any)?.padrao as { nome: string; instrucoes: string } | null

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
    const falhar = async (mensagem: string) => {
      await db.from('arremate_folhas').update({ status: 'falhou', erro: mensagem.slice(0, 500), modelo: MODEL }).eq('id', folhaId)
      return json({ erro: 'leitura', mensagem }, 502)
    }
    if (!apiKey) return await falhar('Leitura automática não configurada (falta a chave da Anthropic). Digite as linhas.')

    const lista = itens.map((i) => `- id=${i.id} | ${i.nome}${i.apelidos?.length ? ` | apelidos: ${i.apelidos.join(', ')}` : ''}`).join('\n')
    const client = new Anthropic({ apiKey })
    let resp
    try {
      resp = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
        system: padrao?.instrucoes ? `${SYSTEM}\n\nPadrão de anotação desta folha (${padrao.nome}):\n${padrao.instrucoes}` : SYSTEM,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: tipo, data: imagem } },
            { type: 'text', text: `Itens da dinâmica:\n${lista}\n\nTranscreva as linhas de venda desta folha.` },
          ],
        }],
      } as any)
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) return await falhar('Muitas leituras ao mesmo tempo. Tente de novo em instantes ou digite as linhas.')
      if (e instanceof Anthropic.AuthenticationError) return await falhar('A chave da Anthropic é inválida. Digite as linhas.')
      if (e instanceof Anthropic.APIError) return await falhar(`Falha na leitura (${e.status}). Digite as linhas.`)
      return await falhar('Falha de conexão com o leitor. Digite as linhas.')
    }
    if (resp.stop_reason === 'refusal') return await falhar('O leitor recusou esta imagem. Digite as linhas.')
    if (resp.stop_reason === 'max_tokens') return await falhar('A folha é longa demais para uma leitura. Divida em duas fotos ou digite as linhas.')
    const texto = resp.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
    let leitura: { legivel: boolean; observacao: string; linhas: { cliente: string; produto_lido: string; quantidade: number; item_id: string; confianca: string; marcada?: boolean; riscada?: boolean; grupo?: string; obs?: string }[] }
    try { leitura = JSON.parse(texto) } catch { return await falhar('Não consegui interpretar a leitura. Digite as linhas.') }

    // o servidor só aceita item da própria dinâmica
    const ids = new Set(itens.map((i) => i.id))
    const linhas = (leitura.linhas ?? []).map((l, k) => ({
      ref: `L${k + 1}`,
      cliente: String(l.cliente ?? '').trim(),
      produto_lido: String(l.produto_lido ?? '').trim(),
      qtd: Math.max(1, Math.floor(Number(l.quantidade) || 1)),
      item_id: ids.has(l.item_id) ? l.item_id : null,
      confianca: ['alta', 'media', 'baixa'].includes(l.confianca) ? l.confianca : 'baixa',
      marcada: l.marcada !== false,
      riscada: l.riscada === true,
      ignorar: l.riscada === true, // linha riscada já vem marcada para ignorar (dá para desfazer na prévia)
      grupo: String(l.grupo ?? '').trim().slice(0, 40),
      obs: String(l.obs ?? '').trim().slice(0, 200),
    }))
    const resultado = { legivel: !!leitura.legivel && linhas.length > 0, observacao: leitura.observacao ?? '', linhas, modelo: resp.model }
    await db.from('arremate_folhas').update({ status: resultado.legivel ? 'lida' : 'falhou', leitura: resultado, modelo: resp.model, erro: resultado.legivel ? null : 'Foto ilegível' }).eq('id', folhaId)
    return json(resultado)
  } catch (e) {
    return json({ erro: 'servidor', mensagem: 'Erro inesperado na leitura. Digite as linhas.', detalhe: String(e).slice(0, 200) }, 500)
  }
})
