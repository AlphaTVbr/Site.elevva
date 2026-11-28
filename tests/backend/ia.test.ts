import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../convex/_generated/api'
import { novoPreco, filtrar, semMarkdown } from '../../convex/lib/ia'
import { equipe, novoBanco, semear } from './base'

// Gemini simulado: cada chamada devolve a próxima resposta da fila (lista de partes: texto ou chamada de ferramenta)
// ou um Response pronto (ex.: erro 429). `outra` atende o resto da internet (frete).
type Parte = { text?: string; functionCall?: { name: string; args: Record<string, unknown> } }
function gemini(respostas: (Parte[] | Response)[], outra?: (url: string, init: RequestInit) => Promise<Response>) {
  const corpos: any[] = []
  const fila = [...respostas]
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url)
    if (!u.startsWith('https://generativelanguage.googleapis.com/')) { if (outra) return outra(url, init); throw new Error('rede inesperada: ' + u) }
    expect((init.headers as any)['x-goog-api-key']).toBe('chave-teste')
    corpos.push(JSON.parse(String(init.body)))
    const prox = fila.shift() ?? [{ text: 'ok' }]
    if (prox instanceof Response) return prox
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: prox } }] }), { status: 200 })
  }))
  return corpos
}
const simular = (...respostas: (Parte[] | Response)[]) => gemini(respostas)
/** Resultados das ferramentas enviados de volta ao modelo nesta chamada (as partes functionResponse do fim). */
const ferr = (corpo: any): any[] => corpo.contents.at(-1).parts.map((p: any) => p.functionResponse.response.resultado)
const chamar = (name: string, args: Record<string, unknown>): Parte[] => [{ functionCall: { name, args } }]
const pergunta = (texto: string) => ({ mensagens: [{ papel: 'usuario' as const, texto }] })

beforeEach(() => { process.env.GEMINI_API_KEY = 'chave-teste' })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); delete process.env.GEMINI_API_KEY; delete process.env.GEMINI_MODEL; delete process.env.GEMINI_THINKING; delete process.env.GEMINI_MODEL_RESERVA })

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
    simular()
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
    vi.spyOn(console, 'error').mockImplementation(() => {})
    simular(new Response('{}', { status: 429 }), new Response('{}', { status: 429 }))   // principal e reserva
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/atingiu o limite de uso/)
  })
})

describe('leitura', () => {
  it('buscar_produtos devolve os dados do banco para a IA e a resposta final volta em texto', async () => {
    const { adm } = await cenario()
    const corpos = simular(chamar('buscar_produtos', { busca: 'teste' }), [{ text: 'O Produto Teste custa R$ 100,00.' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('quanto custa o produto teste?'))
    expect(r).toEqual({ texto: 'O Produto Teste custa R$ 100,00.', proposta: null, modelo: 'gemini-flash-lite-latest' })
    expect(corpos[1].contents.at(-2).parts[0].functionCall.name).toBe('buscar_produtos')
    expect(ferr(corpos[1])[0].produtos).toEqual([expect.objectContaining({ nome: 'Produto Teste', preco_venda: 100, categoria: 'Cat' })])
    expect(corpos[0].system_instruction.parts[0].text).toContain('PK Assistente')
    expect(corpos[0].system_instruction.parts[0].text).toContain('Ana ADM')
    // ferramentas no formato do Gemini
    const f = corpos[0].tools[0].function_declarations.find((t: any) => t.name === 'alterar_precos')
    expect(f).toMatchObject({ parameters: { type: 'OBJECT', properties: { operacao: { type: 'STRING' } } } })
  })
})

describe('alterar preços', () => {
  it('cria só a prévia (banco intacto); confirmar aplica, audita como o ADM e registra ia_executou', async () => {
    const { t, cat, produto, outro, adm } = await cenario()
    simular(chamar('alterar_precos', { categoria_id: cat, operacao: 'percentual', valor: 10, campo: 'ambos', terminar_em: 0.9 }), [{ text: 'Confira a prévia.' }])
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
    simular(chamar('alterar_precos', { produto_ids: [produto], operacao: 'definir', valor: 120 }))
    const r = await adm.como.action(api.ia.conversar, pergunta('produto teste por 120'))
    await t.run((ctx) => ctx.db.patch(produto as any, { preco_venda: 95 }))
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: false, erro: expect.stringMatching(/Mudou desde a prévia/) })
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).preco_venda).toBe(95)
  })

  it('prévia vencida, cancelada ou de outro ADM é recusada', async () => {
    const { t, produto, adm } = await cenario()
    const outroAdm = await equipe(t, 'admin', 'Carla ADM')
    simular(chamar('alterar_precos', { produto_ids: [produto], operacao: 'somar', valor: 1 }), [], chamar('alterar_precos', { produto_ids: [produto], operacao: 'somar', valor: 2 }), [])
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
    const corpos = simular(chamar('alterar_precos', { busca: 'inexistente', operacao: 'percentual', valor: 5 }), [{ text: 'Não achei.' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('x'))
    expect(r.proposta).toBeNull()
    expect(ferr(corpos[1])[0].erro).toMatch(/Nenhum produto/)
  })
})

describe('editar produto', () => {
  it('prévia campo a campo; confirmar salva tudo de uma vez pelo salvarProduto', async () => {
    const { t, produto, adm } = await cenario()
    simular(chamar('editar_produto', { produto_id: produto, nome: 'Produto Novo', estoque: 25, ativo: false, preco_venda: 100 }))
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

// ───────────── fase 2: cadastro com fotos e categorias ─────────────

const png = () => new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])], { type: 'image/png' })
const comFotos = (texto: string, anexos: string[]) => ({ mensagens: [{ papel: 'usuario' as const, texto, anexos: anexos as any }] })

describe('criar produto', () => {
  it('prévia com campos e fotos; nada é criado antes de confirmar; confirmar cria com as fotos na ordem', async () => {
    const { t, cat, adm } = await cenario()
    const [f1, f2] = await t.run(async (ctx) => [await ctx.storage.store(png()), await ctx.storage.store(png())])
    const corpos = simular(chamar('criar_produto', { nome: 'Sérum Facial', preco_venda: 89.9, categoria_id: cat, estoque: 12, descricao: 'Hidrata e ilumina.', fotos: [2, 1] }))
    const r = await adm.como.action(api.ia.conversar, comFotos('cadastra esse sérum por 89,90', [f1, f2]))
    // a IA recebe as imagens e o aviso da numeração
    const ultima = corpos[0].contents.at(-1).parts
    expect(ultima.filter((p: any) => p.inline_data)).toHaveLength(2)
    expect(ultima[0].inline_data.mime_type).toBe('image/png')
    expect(ultima.at(-1).text).toContain('numeradas de 1 a 2')

    const it0 = r.proposta!.itens
    expect(r.proposta!.titulo).toBe('Cadastrar produto "Sérum Facial"')
    expect(it0.map((i) => [i.rotulo, i.depois])).toEqual([
      ['Nome', 'Sérum Facial'], ['Categoria', 'Cat'], ['Preço', 'R$ 89,90'], ['Estoque', '12'], ['Descrição', 'Hidrata e ilumina.'], ['Ativo', 'sim'], ['Fotos', '2 fotos'],
    ])
    expect(it0.at(-1)!.imagens).toHaveLength(2)
    expect(await t.run((ctx) => ctx.db.query('products').collect())).toHaveLength(2)

    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado.every((x) => x.ok)).toBe(true)
    const novo = (await t.run((ctx) => ctx.db.query('products').collect())).find((p) => p.nome === 'Sérum Facial')!
    expect(novo).toMatchObject({ preco_venda: 89.9, estoque: 12, category_id: cat, ativo: true, slug: 'serum-facial' })
    const fotos = await t.run((ctx) => ctx.db.query('product_images').withIndex('por_produto', (q) => q.eq('product_id', novo._id)).collect())
    expect(fotos.map((f) => [f.storage_id, f.ordem])).toEqual([[f2, 0], [f1, 1]])
  })

  it('nome repetido, sem preço ou foto que não existe voltam como erro para a IA', async () => {
    const { adm } = await cenario()
    const corpos = simular(
      [{ functionCall: { name: 'criar_produto', args: { nome: 'produto teste', preco_venda: 10 } } },
        { functionCall: { name: 'criar_produto', args: { nome: 'X', preco_venda: 0 } } },
        { functionCall: { name: 'criar_produto', args: { nome: 'Y', preco_venda: 5, fotos: [1] } } }],
      [{ text: 'ok' }],
    )
    const r = await adm.como.action(api.ia.conversar, pergunta('x'))
    expect(r.proposta).toBeNull()
    const erros = ferr(corpos[1]).map((r: any) => r.erro)
    expect(erros[0]).toMatch(/Já existe um produto/)
    expect(erros[1]).toMatch(/preço/)
    expect(erros[2]).toMatch(/Não há imagem 1/)
  })

  it('arquivo que não é imagem é recusado na confirmação (mesma regra da tela de produtos)', async () => {
    const { t, adm } = await cenario()
    const txt = await t.run((ctx) => ctx.storage.store(new Blob(['<html>'], { type: 'text/html' })))
    simular(chamar('criar_produto', { nome: 'Kit Z', preco_venda: 50, fotos: [1] }))
    const r = await adm.como.action(api.ia.conversar, comFotos('cadastra', [txt]))
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: false, erro: expect.stringMatching(/Arquivo não aceito/) })
  })
})

describe('categorias', () => {
  it('cria categoria nova e produto nela na mesma prévia (categoria roda primeiro)', async () => {
    const { t, adm } = await cenario()
    simular([
      { functionCall: { name: 'salvar_categoria', args: { nome: 'Skincare', icone: 'droplet' } } },
      { functionCall: { name: 'criar_produto', args: { nome: 'Tônico', preco_venda: 39.9, categoria_nova: 'Skincare' } } },
    ])
    const r = await adm.como.action(api.ia.conversar, pergunta('cria a categoria skincare e o tônico nela'))
    expect(r.proposta!.titulo).toBe('Criar categoria "Skincare" + Cadastrar produto "Tônico"')
    expect(r.proposta!.itens.find((i) => i.rotulo === 'Categoria')!.depois).toBe('Skincare (nova)')
    expect(await t.run((ctx) => ctx.db.query('categories').collect())).toHaveLength(1)
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado.every((x) => x.ok)).toBe(true)
    const nova = (await t.run((ctx) => ctx.db.query('categories').collect())).find((x) => x.nome === 'Skincare')!
    expect(nova).toMatchObject({ icone: 'droplet', ativo: true, ordem: 2, slug: 'skincare' })
    expect((await t.run((ctx) => ctx.db.query('products').collect())).find((p) => p.nome === 'Tônico')!.category_id).toBe(nova._id)
  })

  it('produto com categoria_nova que não foi preparada é recusado', async () => {
    const { adm } = await cenario()
    const corpos = simular(chamar('criar_produto', { nome: 'Tônico', preco_venda: 39.9, categoria_nova: 'Inexistente' }), [{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, pergunta('x'))
    expect(ferr(corpos[1])[0].erro).toMatch(/não existe/)
  })

  it('edita categoria (renomear e desativar) com prévia campo a campo; nome repetido é recusado', async () => {
    const { t, cat, adm } = await cenario()
    simular(chamar('salvar_categoria', { categoria_id: cat, nome: 'Cosméticos', ativo: false }))
    const r = await adm.como.action(api.ia.conversar, pergunta('renomeia Cat para Cosméticos e desativa'))
    expect(r.proposta!.itens).toEqual([{ rotulo: 'Nome', antes: 'Cat', depois: 'Cosméticos' }, { rotulo: 'Ativa', antes: 'sim', depois: 'não' }])
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(await t.run((ctx) => ctx.db.get(cat as any))).toMatchObject({ nome: 'Cosméticos', ativo: false, slug: 'cosmeticos' })

    const corpos = simular(chamar('salvar_categoria', { nome: 'cosmeticos' }), [{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, pergunta('cria cosmeticos'))
    expect(ferr(corpos[1])[0].erro).toMatch(/Já existe a categoria/)
  })
})

describe('adicionar fotos', () => {
  it('em produto existente, depois das que já tem', async () => {
    const { t, produto, adm } = await cenario()
    const f = await t.run((ctx) => ctx.storage.store(png()))
    await t.run((ctx) => ctx.db.insert('product_images', { product_id: produto as any, url: 'https://x/antiga.jpg', ordem: 0 }))
    simular(chamar('adicionar_fotos', { produto_id: produto, fotos: [1] }))
    const r = await adm.como.action(api.ia.conversar, comFotos('põe essa foto no produto teste', [f]))
    expect(r.proposta!.itens[0]).toMatchObject({ rotulo: 'Produto Teste', depois: '+1 foto' })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    const fotos = await t.run((ctx) => ctx.db.query('product_images').withIndex('por_produto', (q) => q.eq('product_id', produto as any)).collect())
    expect(fotos.map((x) => x.ordem)).toEqual([0, 1])
  })
})

// ───────────── fase 3: pedidos a partir de prints ─────────────

import { internal } from '../../convex/_generated/api'
import { centro as centroEx, geoOk, internet, RJ } from './frete-base'
import { pedidoPublico } from './base'

/** Gemini simulado + internet do frete (CEP, geocodificação) no mesmo fetch. */
function simularComFrete(...respostas: Parte[][]) {
  internet(geoOk)
  return gemini(respostas, globalThis.fetch as any)
}
const respostaFerramenta = (corpos: any[], i = 1) => ferr(corpos[i])[0]
const cliente = { nome: 'Maria da Silva', telefone: '(21) 99999-0001', cep: '20230-010', logradouro: 'Rua do Lavradio', numero: '10', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'rj' }

describe('registrar venda paga (print)', () => {
  it('a combinar: prévia sem criar nada; confirmar cria o pedido pago, com desconto e auditado como o ADM', async () => {
    const { t, produto, adm } = await cenario()
    simularComFrete(chamar('registrar_pedido_pago', { cliente, itens: [{ produto_id: produto, qtd: 2 }], valor_recebido: 190, forma: 'pix', entrega: 'a_combinar' }))
    const r = await adm.como.action(api.ia.conversar, pergunta('registra esse pedido'))
    const linhas = Object.fromEntries(r.proposta!.itens.map((i) => [i.rotulo, i.depois]))
    expect(linhas).toMatchObject({
      Cliente: 'Maria da Silva · (21) 99999-0001', '2× Produto Teste': 'R$ 200,00', Frete: 'A combinar', 'Total do pedido': 'R$ 200,00',
      Desconto: '− R$ 10,00', Recebido: 'R$ 190,00 via Pix', Vendedor: 'Você', Situação: 'Pago',
    })
    expect(linhas['Endereço']).toContain('Rua do Lavradio, 10')
    expect(await t.run((ctx) => ctx.db.query('orders').collect())).toHaveLength(0)

    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: true, info: expect.stringMatching(/^Pedido #\w+ registrado$/) })
    const [o] = await t.run((ctx) => ctx.db.query('orders').collect())
    expect(o).toMatchObject({ status: 'pago', pago_valor: 190, pago_forma: 'pix', subtotal: 200, total: 190, cliente_nome: 'Maria da Silva', entrega: 'a_combinar' })
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).estoque).toBe(8)
    const acoes = (await t.run((ctx) => ctx.db.query('audit_log').collect())).filter((l) => l.ator_nome === 'Ana ADM').map((l) => l.acao)
    expect(acoes).toEqual(expect.arrayContaining(['liberar_desconto', 'confirmar_pagamento', 'pedido_registrado_painel', 'ia_executou']))
  })

  it('Sedex: cota na prévia, cota de novo na confirmação e grava o frete escolhido', async () => {
    const { t, produto, adm } = await cenario()
    await t.run(async (ctx) => {
      await ctx.db.patch(produto as any, { peso_g: 300, altura_cm: 5, largura_cm: 10, comprimento_cm: 20 })
      const s = await ctx.db.query('settings').first()
      await ctx.db.patch(s!._id, { frete_preco_teste: true })
      await ctx.db.insert('shipping_centers', centroEx('Centro Lapa', '20040020', { lat: RJ.lat + 1, lng: RJ.lng + 1 }, { raio_motoboy_km: 5 }) as never)
    })
    const corpos = simularComFrete(chamar('registrar_pedido_pago', { cliente, itens: [{ produto_id: produto, qtd: 1 }], valor_recebido: 500, forma: 'credito', parcelas: 3, entrega: 'sedex' }))
    const r = await adm.como.action(api.ia.conversar, pergunta('registra'))
    expect(respostaFerramenta(corpos).erro).toBeUndefined()
    const frete = r.proposta!.itens.find((i) => i.rotulo === 'Frete')!.depois
    expect(frete).toMatch(/^Sedex · Centro Lapa · R\$ [\d,]+ \(\d+ dias?\)$/)
    expect(r.proposta!.itens.find((i) => i.rotulo === 'Recebido')!.depois).toBe('R$ 500,00 via crédito 3x')
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0].ok).toBe(true)
    const [o] = await t.run((ctx) => ctx.db.query('orders').collect())
    expect(o).toMatchObject({ entrega: 'sedex', status: 'pago', parcelas: 3, envio_centro_nome: 'Centro Lapa' })
    expect(frete).toContain(o.frete_sedex_valor!.toFixed(2).replace('.', ','))
  })

  it('motoboy fora do raio, telefone ausente, estoque insuficiente e CEP faltando voltam como erro', async () => {
    const { produto, adm } = await cenario()
    const corpos = simularComFrete([
      { functionCall: { name: 'registrar_pedido_pago', args: { cliente: { nome: 'Ana', telefone: '' }, itens: [{ produto_id: produto, qtd: 1 }], valor_recebido: 100, forma: 'pix', entrega: 'a_combinar' } } },
      { functionCall: { name: 'registrar_pedido_pago', args: { cliente, itens: [{ produto_id: produto, qtd: 99 }], valor_recebido: 100, forma: 'pix', entrega: 'a_combinar' } } },
      { functionCall: { name: 'registrar_pedido_pago', args: { cliente: { ...cliente, cep: '' }, itens: [{ produto_id: produto, qtd: 1 }], valor_recebido: 100, forma: 'pix', entrega: 'sedex' } } },
      { functionCall: { name: 'registrar_pedido_pago', args: { cliente, itens: [{ produto_id: produto, qtd: 1 }], valor_recebido: 100, forma: 'pix', entrega: 'motoboy' } } },
    ], [{ text: 'ok' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('x'))
    expect(r.proposta).toBeNull()
    const erros = ferr(corpos[1]).map((r: any) => r.erro)
    expect(erros[0]).toMatch(/Telefone/)
    expect(erros[1]).toMatch(/Estoque insuficiente/)
    expect(erros[2]).toMatch(/CEP/)
    expect(erros[3]).toMatch(/fora do raio/)
  })

  it('print repetido: avisa o pedido parecido dos últimos dias na prévia', async () => {
    const { produto, adm } = await cenario()
    const args = { cliente, itens: [{ produto_id: produto, qtd: 1 }], valor_recebido: 100, forma: 'pix', entrega: 'a_combinar' }
    simularComFrete(chamar('registrar_pedido_pago', args), [], chamar('registrar_pedido_pago', args), [])
    const r1 = await adm.como.action(api.ia.conversar, pergunta('registra'))
    await adm.como.action(api.ia.confirmar, { id: r1.proposta!.id })
    const r2 = await adm.como.action(api.ia.conversar, pergunta('registra'))
    expect(r2.proposta!.itens[0]).toMatchObject({ rotulo: '⚠ Possível repetido', depois: expect.stringMatching(/^Pedido #\w+ de .* · R\$ 100,00$/) })
  })
})

describe('confirmar pagamento (comprovante)', () => {
  it('pedido aguardando pagamento: prévia com diferença e confirmação marca como pago', async () => {
    const { t, produto, adm } = await cenario()
    const ped: any = await adm.como.mutation(api.loja.criarPedidoEquipe, { pedido: { ...pedidoPublico(produto), canal: 'vendedor' } as any })
    simularComFrete(chamar('confirmar_pagamento', { pedido: ped.codigo, valor_recebido: 95, forma: 'pix' }))
    const r = await adm.como.action(api.ia.conversar, pergunta('chegou o pix desse pedido'))
    const linhas = Object.fromEntries(r.proposta!.itens.map((i) => [i.rotulo, [i.antes, i.depois]]))
    expect(linhas).toMatchObject({ 'Total do pedido': ['', 'R$ 100,00'], Recebido: ['', 'R$ 95,00 via Pix'], '⚠ Diferença': ['', 'R$ 5,00 a menos que o total'],
      Situação: ['Aguardando pagamento', 'Pago'] })
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: true, info: `Pedido #${ped.codigo} pago` })
    expect(await t.run((ctx) => ctx.db.get(ped.id))).toMatchObject({ status: 'pago', pago_valor: 95, pago_forma: 'pix' })
  })

  it('pedido do site sem responsável: o ADM assume e confirma', async () => {
    const { t, produto, adm } = await cenario()
    const ped: any = await t.mutation(internal.loja.criarPedido, { pedido: pedidoPublico(produto) as any, ip: '1.1.1.1' })
    simularComFrete(chamar('confirmar_pagamento', { pedido: ped.codigo, valor_recebido: 100, forma: 'pix' }))
    const r = await adm.como.action(api.ia.conversar, pergunta('pagou'))
    expect(r.proposta!.itens.find((i) => i.rotulo === 'Atendimento')).toMatchObject({ depois: 'você assume o pedido' })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(await t.run((ctx) => ctx.db.get(ped.id))).toMatchObject({ status: 'pago', responsavel_id: adm.perfil })
  })

  it('pedido que mudou depois da prévia não é tocado; pedido já pago é recusado na prévia', async () => {
    const { t, produto, adm } = await cenario()
    const ped: any = await adm.como.mutation(api.loja.criarPedidoEquipe, { pedido: { ...pedidoPublico(produto), canal: 'vendedor' } as any })
    const corpos = simularComFrete(chamar('confirmar_pagamento', { pedido: ped.codigo, valor_recebido: 100, forma: 'pix' }), [], chamar('confirmar_pagamento', { pedido: ped.codigo, valor_recebido: 100, forma: 'pix' }), [{ text: 'ok' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('pagou'))
    await adm.como.mutation(api.pedidos.definirStatus, { id: ped.id, status: 'cancelado' })
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: false, erro: expect.stringMatching(/mudou desde a prévia/) })
    await adm.como.action(api.ia.conversar, pergunta('pagou'))
    expect(respostaFerramenta(corpos, 3).erro).toMatch(/não pode ser confirmado/)
  })
})

describe('prints apagados depois de 1 dia', () => {
  it('apaga os anexos antigos, mas não os que viraram foto de produto', async () => {
    const { t, produto, adm } = await cenario()
    const [print, foto] = await t.run(async (ctx) => [await ctx.storage.store(png()), await ctx.storage.store(png())])
    simular([{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, comFotos('olha', [print, foto]))
    await t.run(async (ctx) => {
      await ctx.db.insert('product_images', { product_id: produto as any, url: 'https://x/f.png', storage_id: foto, ordem: 0 })
      for (const a of await ctx.db.query('ia_anexos').collect()) await ctx.db.patch(a._id, { created_at: '2020-01-01T00:00:00.000Z' })
    })
    expect(await t.mutation(internal.ia.limparAnexos, {})).toBe(1)
    expect(await t.run(async (ctx) => [await ctx.storage.get(print), !!(await ctx.storage.get(foto))])).toEqual([null, true])
    expect(await t.run((ctx) => ctx.db.query('ia_anexos').collect())).toHaveLength(0)
  })
})

// ───────────── fase 4: resto do painel ─────────────

async function comPedido() {
  const c = await cenario()
  const ped: any = await c.adm.como.mutation(api.loja.criarPedidoEquipe, { pedido: { ...pedidoPublico(c.produto, {}, {}), items: [{ product_id: c.produto, qtd: 2 }], canal: 'vendedor' } as any })
  return { ...c, ped }
}
const linhasDe = (r: any) => Object.fromEntries(r.proposta!.itens.map((i: any) => [i.rotulo, [i.antes, i.depois]]))

describe('pedidos: status, rastreio, desconto, reserva', () => {
  it('cancelar: prévia mostra o estoque que volta; confirmar cancela e devolve o estoque', async () => {
    const { t, produto, adm, ped } = await comPedido()
    simular(chamar('mudar_status_pedido', { pedido: '#' + ped.codigo, status: 'cancelado', nota: 'cliente desistiu' }))
    const r = await adm.como.action(api.ia.conversar, pergunta('cancela'))
    expect(r.proposta!.titulo).toBe(`Cancelar pedido #${ped.codigo}`)
    expect(linhasDe(r)).toMatchObject({ Situação: ['Aguardando pagamento', 'Cancelado'], 'Estoque volta': ['', '2× Produto Teste'], Motivo: ['', 'cliente desistiu'] })
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).estoque).toBe(8)
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(await t.run((ctx) => ctx.db.get(ped.id))).toMatchObject({ status: 'cancelado' })
    expect((await t.run((ctx) => ctx.db.get(produto as any)) as any).estoque).toBe(10)
  })

  it('mudança não permitida volta como erro explicando o que pode', async () => {
    const { adm, ped } = await comPedido()
    const corpos = simular(chamar('mudar_status_pedido', { pedido: ped.codigo, status: 'entregue' }), [{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, pergunta('marca como entregue'))
    expect(respostaFerramenta(corpos).erro).toBe('Não dá para ir de "Aguardando pagamento" para "Entregue". Permitido: Cancelado')
  })

  it('desconto: prévia com o total novo; não aplica se o pedido mudou depois', async () => {
    const { t, adm, ped } = await comPedido()
    simular(chamar('aplicar_desconto', { pedido: ped.codigo, pct: 10 }), [], chamar('aplicar_desconto', { pedido: ped.codigo, pct: 5 }), [])
    const r = await adm.como.action(api.ia.conversar, pergunta('10% de desconto'))
    expect(linhasDe(r)).toMatchObject({ Desconto: ['0%', '10%'], Total: ['R$ 200,00', 'R$ 180,00'] })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(await t.run((ctx) => ctx.db.get(ped.id))).toMatchObject({ desconto_pct: 10, total: 180 })

    const r2 = await adm.como.action(api.ia.conversar, pergunta('5%'))
    await adm.como.mutation(api.pedidos.definirStatus, { id: ped.id, status: 'cancelado' })
    const c = await adm.como.action(api.ia.confirmar, { id: r2.proposta!.id })
    expect(c.resultado[0]).toMatchObject({ ok: false, erro: expect.stringMatching(/mudou desde a prévia/) })
  })

  it('rastreio e reserva', async () => {
    const { t, adm, ped } = await comPedido()
    simular([
      { functionCall: { name: 'informar_rastreio', args: { pedido: ped.codigo, rastreio: 'aa123456789br' } } },
      { functionCall: { name: 'estender_reserva', args: { pedido: ped.codigo, horas: 4 } } },
    ])
    const r = await adm.como.action(api.ia.conversar, pergunta('rastreio e mais 4h'))
    expect(linhasDe(r).Rastreio).toEqual(['—', 'AA123456789BR'])
    expect(linhasDe(r)['Reserva até'][1]).toBe('+4 h úteis')
    const antes = (await t.run((ctx) => ctx.db.get(ped.id)) as any).reservado_ate
    const c = await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(c.resultado.every((x) => x.ok)).toBe(true)
    const o: any = await t.run((ctx) => ctx.db.get(ped.id))
    expect(o.rastreio).toBe('AA123456789BR')
    expect(o.reservado_ate > antes).toBe(true)
  })
})

describe('metas, configurações, feriados e centros', () => {
  it('cria meta da loja e depois edita só o valor (prévia mostra só o que muda)', async () => {
    const { t, adm } = await cenario()
    simular(chamar('salvar_meta', { periodo: 'mes', metrica: 'faturamento', inicio: '2026-12-01', valor_meta: 50000 }))
    const r = await adm.como.action(api.ia.conversar, pergunta('meta de 50 mil em dezembro'))
    expect(linhasDe(r)).toEqual({ Quem: ['', 'Loja (geral)'], Período: ['', 'mês desde 01/12/2026'], Meta: ['', 'R$ 50.000,00'] })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    const [g] = await t.run((ctx) => ctx.db.query('sales_goals').collect())
    expect(g).toMatchObject({ seller_id: null, periodo: 'mes', metrica: 'faturamento', inicio: '2026-12-01', valor_meta: 50000, ativo: true })

    simular(chamar('salvar_meta', { meta_id: g._id, valor_meta: 60000 }))
    const r2 = await adm.como.action(api.ia.conversar, pergunta('sobe para 60 mil'))
    expect(linhasDe(r2)).toEqual({ Meta: ['R$ 50.000,00', 'R$ 60.000,00'] })
    await adm.como.action(api.ia.confirmar, { id: r2.proposta!.id })
    expect((await t.run((ctx) => ctx.db.get(g._id)))!.valor_meta).toBe(60000)
  })

  it('configurações: só os campos liberados; o resto é ignorado', async () => {
    const { t, adm } = await cenario()
    simular(chamar('alterar_configuracoes', { reserva_horas: 6, whatsapp_loja: '(21) 98888-7777', frete_provedor: 'outro' }))
    const r = await adm.como.action(api.ia.conversar, pergunta('reserva de 6h e troca o whats'))
    expect(linhasDe(r)).toEqual({ 'Reserva (horas)': ['4', '6'], 'WhatsApp da loja': ['(21) 90000-0000', '(21) 98888-7777'] })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    const s: any = await t.run((ctx) => ctx.db.query('settings').first())
    expect(s).toMatchObject({ reserva_horas: 6, whatsapp_loja: '21988887777' })
    expect(s.frete_provedor).not.toBe('outro')

    const corpos = simular(chamar('alterar_configuracoes', { frete_provedor: 'outro' }), [{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, pergunta('muda o provedor'))
    expect(respostaFerramenta(corpos).erro).toMatch(/Nada mudaria/)
  })

  it('feriado: adiciona e remove', async () => {
    const { t, adm } = await cenario()
    simular(chamar('salvar_feriado', { dia: '2026-12-25', descricao: 'Natal' }), [], chamar('remover_feriado', { dia: '2026-12-25' }), [])
    const r = await adm.como.action(api.ia.conversar, pergunta('fecha no natal'))
    expect(r.proposta!.itens[0]).toMatchObject({ rotulo: '25/12/2026', depois: 'Natal (loja fechada)' })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(await t.run((ctx) => ctx.db.query('business_closures').collect())).toHaveLength(1)
    const r2 = await adm.como.action(api.ia.conversar, pergunta('abre no natal'))
    await adm.como.action(api.ia.confirmar, { id: r2.proposta!.id })
    expect(await t.run((ctx) => ctx.db.query('business_closures').collect())).toHaveLength(0)
  })

  it('centro: desativa e muda o raio; responsável precisa ser ADM', async () => {
    const { t, adm } = await cenario()
    const vend = await equipe(t, 'vendedor')
    const cid = await t.run((ctx) => ctx.db.insert('shipping_centers', centroEx('Centro Lapa', '20040020', RJ) as never))
    const corpos = simular(
      [{ functionCall: { name: 'editar_centro', args: { centro_id: cid, responsavel_id: vend.perfil } } }, { functionCall: { name: 'editar_centro', args: { centro_id: cid, ativo: false, raio_motoboy_km: 15 } } }],
      [{ text: 'ok' }],
    )
    const r = await adm.como.action(api.ia.conversar, pergunta('desativa a lapa'))
    expect(ferr(corpos[1])[0].erro).toMatch(/precisam ser ADM/)
    expect(linhasDe(r)).toEqual({ Ativo: ['sim', 'não'], 'Raio do motoboy': ['40 km', '15 km'] })
    await adm.como.action(api.ia.confirmar, { id: r.proposta!.id })
    expect(await t.run((ctx) => ctx.db.get(cid))).toMatchObject({ ativo: false, raio_motoboy_km: 15 })
  })

  it('leituras: configurações, centros, feriados, metas e caixa respondem para a IA', async () => {
    const { adm } = await cenario()
    const corpos = simular([
      { functionCall: { name: 'ver_configuracoes', args: {} } }, { functionCall: { name: 'listar_centros', args: {} } },
      { functionCall: { name: 'listar_feriados', args: {} } }, { functionCall: { name: 'ver_metas', args: {} } },
      { functionCall: { name: 'caixa_do_dia', args: { dia: '2026-11-28' } } },
    ], [{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, pergunta('resumo'))
    const res = ferr(corpos[1])
    expect(res[0]).toMatchObject({ reserva_horas: 4, whatsapp_loja: '21900000000' })
    expect(res[0].frete_provedor).toBeUndefined()
    expect(res.slice(1, 4)).toEqual([[], [], []])
    expect(res[4]).toEqual({ linhas: [], total: 0 })
  })
})

// ───────────── Gemini: modelo e mensagens de erro ─────────────

describe('Gemini', () => {
  const vaza = /gemini|google|\b(429|500|503)\b|http/i

  it('GEMINI_MODEL escolhe o modelo (vai na URL e volta no campo "modelo")', async () => {
    process.env.GEMINI_MODEL = 'gemini-teste'
    const { adm } = await cenario()
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url))
      return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'oi' }] } }] }), { status: 200 })
    }))
    const r = await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(urls[0]).toContain('/models/gemini-teste:generateContent')
    expect(r.modelo).toBe('gemini-teste')
  })

  it('429 e indisponibilidade: texto claro, sem nome de provedor nem código', async () => {
    const { adm } = await cenario()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const status of [429, 503, 500]) {
      const erro = () => new Response('{"error":{"message":"detalhe interno"}}', { status })
      simular(erro(), erro())
      const e: any = await adm.como.action(api.ia.conversar, pergunta('oi')).catch((x) => x)
      expect(String(e.message)).toMatch(status === 429 ? /atingiu o limite de uso/ : /indisponível agora/)
      expect(String(e.message)).not.toMatch(vaza)
      expect(String(e.message)).not.toMatch(/detalhe interno/)
    }
  })

  it('chave inválida (400 com "API key"): avisa qual variável conferir', async () => {
    const { adm } = await cenario()
    simular(new Response('{"error":{"message":"API key not valid"}}', { status: 400 }))
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/GEMINI_API_KEY\) é inválida/)
  })

  it('padrão é o apelido gemini-flash-lite-latest e a resposta mostra a versão real que o Google usou', async () => {
    const { adm } = await cenario()
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url))
      return new Response(JSON.stringify({ modelVersion: 'gemini-9.9-flash', candidates: [{ content: { role: 'model', parts: [{ text: 'oi' }] } }] }), { status: 200 })
    }))
    const r = await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(urls[0]).toContain('/models/gemini-flash-lite-latest:generateContent')
    expect(r.modelo).toBe('gemini-9.9-flash')
  })

  it('modelo aposentado (404): mensagem própria, e o log do Convex guarda o código e a mensagem do Google, sem a conversa', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    process.env.GEMINI_MODEL = 'gemini-2.5-flash'
    const { adm } = await cenario()
    const nao = () => new Response('{"error":{"message":"models/gemini-2.5-flash is not found"}}', { status: 404 })
    simular(nao(), nao())   // principal e reserva
    await expect(adm.como.action(api.ia.conversar, pergunta('pedido da Maria, telefone 21999990001'))).rejects.toThrow(/modelo do Gemini configurado não existe mais/)
    const linhas = log.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(linhas).toContain('Gemini respondeu 404 (modelo gemini-2.5-flash): models/gemini-2.5-flash is not found')
    expect(linhas).not.toMatch(/Maria|21999990001/)
  })

  it('modelo principal sobrecarregado (503): o reserva (gemini-flash-latest) responde, e o rodapé mostra o reserva', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { adm } = await cenario()
    const urls: string[] = []
    const fila = [new Response('{"error":{"message":"The model is overloaded"}}', { status: 503 }),
      new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'voltei' }] } }] }), { status: 200 })]
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(String(url)); return fila.shift()! }))
    const r = await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(r).toMatchObject({ texto: 'voltei', modelo: 'gemini-flash-latest' })
    expect(urls.map((u) => u.match(/models\/([^:]+):/)![1])).toEqual(['gemini-flash-lite-latest', 'gemini-flash-latest'])
  })

  it('pede raciocínio "low" por padrão (mais rápido); GEMINI_THINKING muda o nível e "off" não manda o parâmetro', async () => {
    const { adm } = await cenario()
    let corpos = simular([{ text: 'a' }])
    await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(corpos[0].generationConfig).toEqual({ temperature: 0.2, thinkingConfig: { thinkingLevel: 'low' } })
    process.env.GEMINI_THINKING = 'high'
    corpos = simular([{ text: 'b' }])
    await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(corpos[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' })
    process.env.GEMINI_THINKING = 'off'
    corpos = simular([{ text: 'c' }])
    await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(corpos[0].generationConfig).toEqual({ temperature: 0.2 })
  })

  it('modelo que recusa o nível de raciocínio (400 citando thinking): repete sem ele e responde', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { adm } = await cenario()
    const corpos = simular(new Response('{"error":{"message":"thinking_level is not supported for this model"}}', { status: 400 }), [{ text: 'ok sem raciocínio' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(r.texto).toBe('ok sem raciocínio')
    expect(corpos[0].generationConfig.thinkingConfig).toBeDefined()
    expect(corpos[1].generationConfig.thinkingConfig).toBeUndefined()
  })

  it('várias ferramentas na mesma resposta funcionam juntas, e o log registra só tempos e nomes (sem conteúdo)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { produto, adm } = await cenario()
    simular(
      [{ functionCall: { name: 'buscar_produtos', args: { busca: 'teste' } } }, { functionCall: { name: 'listar_categorias', args: {} } }],
      chamar('alterar_precos', { produto_ids: [produto], operacao: 'percentual', valor: 10 }),
      [{ text: 'pronto' }],
    )
    const r = await adm.como.action(api.ia.conversar, pergunta('cliente Maria quer o produto teste 10% mais caro'))
    expect(r.proposta!.itens[0]).toMatchObject({ rotulo: 'Produto Teste', depois: 'R$ 110,00' })
    const linha = log.mock.calls.map((c) => c.join(' ')).find((l) => l.startsWith('PK Assistente:'))!
    expect(linha).toMatch(/^PK Assistente: \d+\.\d s no total \(modelo \d+\.\d s, ferramentas \d+\.\d s\); gemini-flash-lite-latest; ferramentas: buscar_produtos, listar_categorias, alterar_precos$/)
    expect(linha).not.toMatch(/Maria/)
  })

  it('principal que não responde a tempo: vai para o reserva em vez de travar a conversa', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { adm } = await cenario()
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (n++ === 0) throw new DOMException('aborted', 'AbortError')   // simula o tempo esgotado
      return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'rápido' }] } }] }), { status: 200 })
    }))
    const r = await adm.como.action(api.ia.conversar, pergunta('oi'))
    expect(r).toMatchObject({ texto: 'rápido', modelo: 'gemini-flash-latest' })
  })

  it('GEMINI_MODEL_RESERVA troca o reserva; "off" desliga (só o principal é tentado)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { adm } = await cenario()
    process.env.GEMINI_MODEL_RESERVA = 'off'
    let urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(String(url)); return new Response('{}', { status: 503 }) }))
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/indisponível agora/)
    expect(urls).toHaveLength(1)
    process.env.GEMINI_MODEL_RESERVA = 'outro-modelo'
    urls = []
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/indisponível agora/)
    expect(urls.map((u) => u.match(/models\/([^:]+):/)![1])).toEqual(['gemini-flash-lite-latest', 'outro-modelo'])
    delete process.env.GEMINI_MODEL_RESERVA
  })

  it('chave sem permissão (403 "permission"): avisa da chave e não fica trocando de modelo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { adm } = await cenario()
    const corpos = simular(new Response('{"error":{"message":"Permission denied on this project"}}', { status: 403 }))
    await expect(adm.como.action(api.ia.conversar, pergunta('oi'))).rejects.toThrow(/GEMINI_API_KEY\) é inválida ou sem permissão/)
    expect(corpos).toHaveLength(1)
  })
})

// ───────────── respostas em texto natural ─────────────

describe('semMarkdown: a tela mostra o texto cru, então a marcação sai', () => {
  it('tira negrito, marcadores de lista, títulos, crases e itens numerados', () => {
    expect(semMarkdown('**Sedex (Rio):** R$ 11,68 (1 dia útil)')).toBe('Sedex (Rio): R$ 11,68 (1 dia útil)')
    expect(semMarkdown('* Jadlog\n- Correios\n+ Outro')).toBe('Jadlog\nCorreios\nOutro')
    expect(semMarkdown('## Resumo\ntexto')).toBe('Resumo\ntexto')
    expect(semMarkdown('pedido `EL-1234` pronto')).toBe('pedido EL-1234 pronto')
    expect(semMarkdown('1. primeiro\n2. segundo')).toBe('primeiro\nsegundo')
    expect(semMarkdown('*itálico* e __forte__')).toBe('itálico e forte')
  })

  it('preserva valores, códigos e medidas', () => {
    expect(semMarkdown('R$ 11,68 · 8 x 10 cm · 3 * 4 = 12 · EL-1234')).toBe('R$ 11,68 · 8 x 10 cm · 3 * 4 = 12 · EL-1234')
    expect(semMarkdown('Total: R$ 1.250,00')).toBe('Total: R$ 1.250,00')
  })

  it('limpa quebras em excesso e espaços das pontas', () => {
    expect(semMarkdown('  oi\n\n\n\ntudo bem  ')).toBe('oi\n\ntudo bem')
  })
})

describe('texto natural no chat', () => {
  it('o prompt do sistema pede frases corridas e proíbe markdown', async () => {
    const { adm } = await cenario()
    const corpos = simular([{ text: 'ok' }])
    await adm.como.action(api.ia.conversar, pergunta('oi'))
    const sistema: string = corpos[0].system_instruction.parts[0].text
    expect(sistema).toMatch(/frases corridas/)
    expect(sistema).toMatch(/Não use markdown/)
  })

  it('a resposta devolvida à tela não leva asteriscos nem cerquilhas', async () => {
    const { adm } = await cenario()
    simular([{ text: '**Sedex:** R$ 11,68.\n* Jadlog: R$ 15,69.\n## Obs\nUse `EL-1234`.' }])
    const r = await adm.como.action(api.ia.conversar, pergunta('frete'))
    expect(r.texto).not.toMatch(/[*#`]/)
    expect(r.texto).toContain('R$ 11,68')
    expect(r.texto).toContain('EL-1234')
  })
})

