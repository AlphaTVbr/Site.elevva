import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../convex/_generated/api'
import { novoPreco, filtrar } from '../../convex/lib/ia'
import { equipe, novoBanco, semear } from './base'

// Gemini simulado: cada chamada devolve a próxima resposta da fila (functionCall ou texto).
type Parte = { text?: string; functionCall?: { name: string; args: Record<string, unknown> } }
function gemini(...respostas: Parte[][]) {
  const corpos: any[] = []
  const fila = [...respostas]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(String(url)).toContain('generativelanguage.googleapis.com')
    corpos.push(JSON.parse(String(init.body)))
    const parts = fila.shift() ?? [{ text: 'ok' }]
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] }), { status: 200 })
  }))
  return corpos
}
const chamar = (name: string, args: Record<string, unknown>): Parte[] => [{ functionCall: { name, args } }]
const pergunta = (texto: string) => ({ mensagens: [{ papel: 'usuario' as const, texto }] })

beforeEach(() => { process.env.GEMINI_API_KEY = 'chave-teste' })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); delete process.env.GEMINI_API_KEY })

async function cenario() {
  const t = novoBanco()
  const { cat, produto } = await semear(t, { preco: 100, atacado: { qtd: 5, preco: 80 } })
  const outro = await t.run(async (ctx) => ctx.db.insert('products', {
    category_id: cat, nome: 'Outro Item', slug: 'outro-item', descricao: '', preco_venda: 47.13, estoque: 3,
    ativo: true, destaque: false, ordem: 2, cor: '#000000', estoque_minimo: 0, created_at: '2026-01-01', updated_at: '2026-01-01',
  }))
  const adm = await equipe(t, 'admin')
  return { t, cat: cat as string, produto: produto as string, outro: outro as string, adm }
}

describe('regras de preço (sem banco)', () => {
  it('percentual, somar, definir e terminar em ,90 (sempre para cima)', () => {
    expect(novoPreco(100, 'percentual', 10)).toBe(110)
    expect(novoPreco(100, 'percentual', -15)).toBe(85)
    expect(novoPreco(100, 'somar', 5.5)).toBe(105.5)
    expect(novoPreco(100, 'definir', 79.9)).toBe(79.9)
    expect(novoPreco(47.13, 'percentual', 0, 0.9)).toBe(47.9)
    expect(novoPreco(47.95, 'percentual', 0, 0.9)).toBe(48.9)
    expect(novoPreco(100, 'percentual', 10, 0.9)).toBe(110.9)
    expect(novoPreco(10, 'somar', -20)).toBeNull()
    expect(novoPreco(10, 'percentual', 0, 1.5)).toBeNull()
  })
  it('filtro por busca ignora acento e maiúsculas', () => {
    const ps = [{ id: '1', nome: 'Óleo Essencial', category_id: 'a', preco_venda: 1, preco_atacado: null, qtd_atacado: null, estoque: 1, ativo: true }]
    expect(filtrar(ps, { busca: 'oleo ESSENCIAL' })).toHaveLength(1)
    expect(filtrar(ps, { busca: 'oleo creme' })).toHaveLength(0)
    expect(filtrar(ps, { categoria_id: 'b' })).toHaveLength(0)
  })
})

describe('quem pode', () => {
  it('vendedor e visitante são recusados em conversar, confirmar e urlEnvio', async () => {
    const { t } = await cenario()
    const vend = await equipe(t, 'vendedor')
    gemini()
    await expect(vend.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/Sem permissão/)
    await expect(t.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/Sem permissão/)
    await expect(vend.como.action(api.ia.confirmar, { id: 'x' })).rejects.toThrow(/Sem permissão/)
    await expect(vend.como.mutation(api.ia.urlEnvio, {})).rejects.toThrow(/Sem permissão/)
  })
  it('sem chave configurada: mensagem clara', async () => {
    const { adm } = await cenario()
    delete process.env.GEMINI_API_KEY
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/GEMINI_API_KEY/)
  })
  it('cota gratuita estourada (429): mensagem amigável', async () => {
    const { adm } = await cenario()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429 })))
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/Limite gratuito/)
  })
})

describe('leitura', () => {
  it('buscar_produtos devolve os dados do banco para a IA e a resposta final volta em texto', async () => {
    const { adm } = await cenario()
    const corpos = gemini(chamar('buscar_produtos', { busca: 'teste' }), [{ text: 'O Produto Teste custa R$ 100,00.' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('quanto custa o produto teste?'))
    expect(r).toEqual({ texto: 'O Produto Teste custa R$ 100,00.', proposta: null })
    const resposta = corpos[1].contents.at(-1).parts[0].functionResponse
    expect(resposta.name).toBe('buscar_produtos')
    expect(resposta.response.resultado.produtos).toEqual([expect.objectContaining({ nome: 'Produto Teste', preco_venda: 100, categoria: 'Cat' })])
    expect(corpos[0].system_instruction.parts[0].text).toContain('Ana ADM')
  })
})

describe('alterar preços', () => {
  it('cria só a prévia (banco intacto); confirmar aplica, audita como o ADM e registra ia_executou', async () => {
    const { t, cat, produto, outro, adm } = await cenario()
    gemini(chamar('alterar_precos', { categoria_id: cat, operacao: 'percentual', valor: 10, campo: 'ambos', terminar_em: 0.9 }), [{ text: 'Confira a prévia.' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('aumenta 10% a categoria Cat terminando em 90'))
    expect(r.proposta!.itens).toEqual([
      { rotulo: 'Produto Teste', antes: 'varejo R$ 100,00 · atacado R$ 80,00', depois: 'varejo R$ 110,90 · atacado R$ 88,90' },
      { rotulo: 'Outro Item', antes: 'varejo R$ 47,13', depois: 'varejo R$ 51,90' },
    ])
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).preco_venda).toBe(100)

    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado.every((x) => x.ok)).toBe(true)
    const [p1, p2] = await t.run(async (ctx) => [await ctx.db.get(produto as any), await ctx.db.get(outro as any)]) as any[]
    expect([p1.preco_venda, p1.preco_atacado, p2.preco_venda]).toEqual([110.9, 88.9, 51.9])
    const log = await t.run((ctx) => ctx.db.query('audit_log').collect())
    expect(log.filter((l) => l.acao === 'alterar_preco').every((l) => l.ator_nome === 'Ana ADM')).toBe(true)
    expect(log.find((l) => l.acao === 'ia_executou')).toMatchObject({ ator_nome: 'Ana ADM', depois: { feitos: 2, falhas: 0 } })

    // não roda duas vezes
    await expect(adm.como.action(api.ia.confirmar, { id: r.proposta!.id })).rejects.toThrow(/já foi feita/)
  })

  it('produto alterado por outra pessoa depois da prévia não é sobrescrito', async () => {
    const { t, produto, adm } = await cenario()
    gemini(chamar('alterar_precos', { produto_ids: [produto], operacao: 'definir', valor: 120 }))
    const r = await adm.como.action(api.ia.conversar, pergunta('produto teste por 120'))
    await t.run((ctx) => ctx.db.patch(produto as any, { preco_venda: 95 }))
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: false, erro: expect.stringMatching(/Mudou desde a prévia/) })
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).preco_venda).toBe(95)
  })

  it('prévia vencida, cancelada ou de outro ADM é recusada', async () => {
    const { t, produto, adm } = await cenario()
    const outroAdm = await equipe(t, 'admin', 'Carla ADM')
    gemini(chamar('alterar_precos', { produto_ids: [produto], operacao: 'somar', valor: 1 }), [], chamar('alterar_precos', { produto_ids: [produto], operacao: 'somar', valor: 2 }), [])
    const r1 = await adm.como.action(api.ia.conversar, pergunta('a'))
    const r2 = await adm.como.action(api.ia.conversar, pergunta('b'))
    await expect(outroAdm.como.action(api.ia.confirmar, { id: r1.proposta!.id })).rejects.toThrow(/não encontrada/)
    await adm.como.mutation(api.ia.cancelar, { id: r1.proposta!.id })
    await expect(adm.como.action(api.ia.confirmar, { id: r1.proposta!.id })).rejects.toThrow(/não está mais disponível/)
    await t.run((ctx) => ctx.db.patch(r2.proposta!.id as any, { expira_em: '2020-01-01T00:00:00.000Z' }))
    await expect(adm.como.action(api.ia.confirmar, { id: r2.proposta!.id })).rejects.toThrow(/venceu/)
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).preco_venda).toBe(100)
  })

  it('filtro sem resultado volta como erro para a IA, sem proposta', async () => {
    const { adm } = await cenario()
    const corpos = gemini(chamar('alterar_precos', { busca: 'inexistente', operacao: 'percentual', valor: 5 }), [{ text: 'Não achei.' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('x'))
    expect(r.proposta).toBeNull()
    expect(corpos[1].contents.at(-1).parts[0].functionResponse.response.resultado.erro).toMatch(/Nenhum produto/)
  })
})

describe('editar produto', () => {
  it('prévia campo a campo; confirmar salva tudo de uma vez pelo salvarProduto', async () => {
    const { t, produto, adm } = await cenario()
    gemini(chamar('editar_produto', { produto_id: produto, nome: 'Produto Novo', estoque: 25, ativo: false, preco_venda: 100 }))
    const r = await adm.como.action(api.ia.conversar, pergunta('renomeia e ajusta'))
    expect(r.proposta!.itens).toEqual([
      { rotulo: 'Nome', antes: 'Produto Teste', depois: 'Produto Novo' },
      { rotulo: 'Estoque', antes: '10', depois: '25' },
      { rotulo: 'Ativo', antes: 'sim', depois: 'não' },
    ])
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado.every((x) => x.ok)).toBe(true)
    expect(await t.run((ctx) => ctx.db.get(produto as any))).toMatchObject({ nome: 'Produto Novo', estoque: 25, ativo: false })
    const log = await t.run((ctx) => ctx.db.query('audit_log').collect())
    expect(log.map((l) => l.acao)).toEqual(expect.arrayContaining(['alterar_estoque', 'ia_executou']))
  })
})
