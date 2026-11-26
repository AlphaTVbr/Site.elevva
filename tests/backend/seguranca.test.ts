import { afterEach, describe, expect, it } from 'vitest'
import { api, internal } from '../../convex/_generated/api'
import { enderecoPushValido } from '../../convex/admin'
import { ipDe } from '../../convex/http'
import { exigirImagem, MAX_IMAGEM_BYTES } from '../../convex/lib/imagens'
import { equipe, novoBanco, pedidoPublico, semear } from './base'

describe('autorização por papel (visitante, vendedor, ADM)', () => {
  // funções que só o ADM pode chamar: quem tirar o exigirAdmin de alguma delas derruba este teste
  const soAdm: [string, (c: ReturnType<typeof novoBanco>) => Promise<unknown>][] = [
    ['rifinha.limpar', (c) => c.mutation(api.rifinha.limpar, {})],
    ['rifinha.totalSalvar', (c) => c.mutation(api.rifinha.totalSalvar, { total: 40 })],
    ['rifinha.configObter', (c) => c.query(api.rifinha.configObter, {})],
    ['sorteio.listar', (c) => c.query(api.sorteio.listar, {})],
    ['sorteio.limpar', (c) => c.mutation(api.sorteio.limpar, {})],
  ]
  for (const [nome, chamar] of soAdm) {
    it(`${nome}: visitante e vendedor são recusados, ADM passa`, async () => {
      const t = novoBanco()
      const vendedor = await equipe(t, 'vendedor'); const adm = await equipe(t, 'admin')
      await expect(chamar(t)).rejects.toThrow(/Sem permissão/)
      await expect(chamar(vendedor.como as never)).rejects.toThrow(/Sem permissão/)
      await expect(chamar(adm.como as never)).resolves.not.toThrow()
    })
  }

  it('conta desativada perde o acesso na hora', async () => {
    const t = novoBanco(); const adm = await equipe(t, 'admin')
    await expect(adm.como.query(api.sorteio.listar, {})).resolves.toBeDefined()
    await t.run((ctx) => ctx.db.patch(adm.perfil, { ativo: false }))
    await expect(adm.como.query(api.sorteio.listar, {})).rejects.toThrow(/Sem permissão/)
  })
})

describe('cliente recorrente: privacidade', () => {
  const cliente = { telefone: '21999990001', nome: 'Maria da Silva', cep: '20040020', logradouro: 'Rua A', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ', numero: '1' }
  const semearCliente = (t: ReturnType<typeof novoBanco>) => t.run((ctx) => ctx.db.insert('customers', { ...cliente, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }))

  it('visitante recebe só o primeiro nome, sem CEP, bairro nem cidade', async () => {
    const t = novoBanco(); await semearCliente(t)
    const r = await t.mutation(internal.loja.consultarCliente, { telefone: '21999990001', ip: '203.0.113.9' }) as Record<string, unknown>
    expect(r).toMatchObject({ found: true, nome: 'Maria' })
    const texto = JSON.stringify(r)
    for (const segredo of ['20040020', 'Centro', 'Rio de Janeiro', 'Rua A', 'Silva']) expect(texto).not.toContain(segredo)
  })
  it('a equipe logada vê os dados completos', async () => {
    const t = novoBanco(); await semearCliente(t); const adm = await equipe(t, 'admin')
    const r = await adm.como.mutation(internal.loja.consultarCliente, { telefone: '21999990001', ip: '203.0.113.9' }) as Record<string, unknown>
    expect(r.cep).toBe('20040020')
  })
  it('consulta de telefone sem cadastro responde só "não achei"', async () => {
    const t = novoBanco()
    expect(await t.mutation(internal.loja.consultarCliente, { telefone: '21911112222', ip: '203.0.113.9' })).toEqual({ found: false })
  })
  it('limite de 30 consultas a cada 10 min por IP', async () => {
    const t = novoBanco(); await semearCliente(t)
    for (let i = 0; i < 30; i++) await t.mutation(internal.loja.consultarCliente, { telefone: '21999990001', ip: '203.0.113.50' })
    expect(await t.mutation(internal.loja.consultarCliente, { telefone: '21999990001', ip: '203.0.113.50' })).toEqual({ found: false })
    expect(await t.mutation(internal.loja.consultarCliente, { telefone: '21999990001', ip: '203.0.113.51' })).toMatchObject({ found: true })
  })
  it('cepSalvo é interno: devolve o CEP guardado ou null', async () => {
    const t = novoBanco(); await semearCliente(t)
    expect(await t.query(internal.loja.cepSalvo, { telefone: '21999990001' })).toBe('20040020')
    expect(await t.query(internal.loja.cepSalvo, { telefone: '21900000000' })).toBeNull()
  })
})

describe('limites anti-abuso', () => {
  it('Rifinha: 16ª tentativa do mesmo IP em 10 min é recusada; outro IP passa', async () => {
    const t = novoBanco()
    const tenta = (ip: string) => t.mutation(internal.rifinha.reservar, { numeros: [1], nome: 'x', telefone: '1', ip })
    for (let i = 0; i < 15; i++) await tenta('198.51.100.1')
    await expect(tenta('198.51.100.1')).rejects.toThrow(/Muitas tentativas/)
    await expect(tenta('198.51.100.2')).resolves.toBeDefined()
  })
  it('Lista misteriosa: 11ª inscrição do mesmo IP na hora é recusada', async () => {
    const t = novoBanco()
    const tenta = (ip: string) => t.mutation(internal.sorteio.inscrever, { nome: 'x', telefone: '1', ip })
    for (let i = 0; i < 10; i++) await tenta('198.51.100.3')
    await expect(tenta('198.51.100.3')).rejects.toThrow(/Muitas inscrições/)
  })
  it('freio global: o 41º pedido da hora é recusado mesmo vindo de outro IP', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 200 })
    for (let i = 0; i < 40; i++) {
      await t.mutation(internal.loja.criarPedido, { pedido: pedidoPublico(produto, {}, { telefone: `2197777${String(1000 + i)}` }) as never, ip: `192.0.2.${i + 1}` })
    }
    await expect(t.mutation(internal.loja.criarPedido, { pedido: pedidoPublico(produto, {}, { telefone: '21966665555' }) as never, ip: '192.0.2.200' }))
      .rejects.toThrow(/muitos pedidos neste momento/i)
  })
})

describe('rotas HTTP: IP só vale com o segredo do Worker (falha fechada)', () => {
  const reqCom = (h: Record<string, string>) => new Request('https://x.convex.site/loja/pedido', { method: 'POST', headers: h })
  afterEach(() => { delete process.env.PROXY_SECRET; delete process.env.ELEVVA_DEV })

  it('com PROXY_SECRET: segredo certo devolve o IP do cabeçalho; errado ou ausente é recusado', () => {
    process.env.PROXY_SECRET = 'segredo-forte'
    expect(ipDe(reqCom({ 'x-elevva-secret': 'segredo-forte', 'x-elevva-ip': '203.0.113.7' }))).toBe('203.0.113.7')
    expect(ipDe(reqCom({ 'x-elevva-secret': 'errado', 'x-elevva-ip': '203.0.113.7' }))).toBeNull()
    expect(ipDe(reqCom({ 'x-elevva-ip': '203.0.113.7' }))).toBeNull()
    expect(ipDe(reqCom({ 'cf-connecting-ip': '1.2.3.4' }))).toBeNull()   // cabeçalho do cliente não vale
  })
  it('sem PROXY_SECRET e fora do modo dev: recusa tudo (nunca volta a confiar em cabeçalho forjável)', () => {
    expect(ipDe(reqCom({ 'cf-connecting-ip': '1.2.3.4' }))).toBeNull()
    expect(ipDe(reqCom({ 'x-forwarded-for': '1.2.3.4' }))).toBeNull()
  })
  it('só com ELEVVA_DEV=1 (e sem segredo) aceita o IP do cabeçalho, para o desenvolvimento local', () => {
    process.env.ELEVVA_DEV = '1'
    expect(ipDe(reqCom({ 'cf-connecting-ip': '1.2.3.4' }))).toBe('1.2.3.4')
  })
})

describe('endereço de push (evita o servidor ser usado para chamar qualquer endereço)', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('aceita %s', (u) => expect(enderecoPushValido(u)).toBe(true))
  it.each([
    'https://fcm.googleapis.com.evil.com/x', 'https://evil.com/fcm.googleapis.com', 'http://fcm.googleapis.com/x',
    'https://user:senha@fcm.googleapis.com/x', 'https://169.254.169.254/latest/meta-data', 'https://localhost/x', 'nao-e-url',
    'https://fcm.googleapis.com/' + 'a'.repeat(1100),
  ])('recusa %s', (u) => expect(enderecoPushValido(u)).toBe(false))
})

describe('imagens enviadas: só imagem e até 8 MB (o que não passa é recusado e nunca é adotado)', () => {
  const guardar = (t: ReturnType<typeof novoBanco>, tipo: string, bytes = 10) =>
    t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(bytes)], { type: tipo })))
  it('aceita JPG, PNG e WebP', async () => {
    const t = novoBanco()
    for (const tipo of ['image/png', 'image/webp', 'image/jpeg']) {
      const id = await guardar(t, tipo)
      await t.run((ctx) => exigirImagem(ctx, id))   // não lança
    }
  })
  it('recusa HTML, SVG e tipos genéricos disfarçados de imagem', async () => {
    const t = novoBanco()
    for (const tipo of ['text/html', 'image/svg+xml', 'application/octet-stream']) {
      const id = await guardar(t, tipo)
      await expect(t.run((ctx) => exigirImagem(ctx, id))).rejects.toThrow(/não aceito/i)
    }
  })
  it('recusa imagem maior que 8 MB', async () => {
    const t = novoBanco(); const id = await guardar(t, 'image/png', MAX_IMAGEM_BYTES + 1)
    await expect(t.run((ctx) => exigirImagem(ctx, id))).rejects.toThrow(/grande demais/i)
  })
  it('um arquivo recusado NÃO vira foto de produto (a mutation real falha e não grava nada)', async () => {
    const t = novoBanco(); const { produto } = await semear(t); const adm = await equipe(t, 'admin')
    const html = await guardar(t, 'text/html')
    await expect(adm.como.mutation(api.admin.adicionarFotoProduto, { produtoId: produto, storageId: html })).rejects.toThrow(/não aceito/i)
    expect(await t.run((ctx) => ctx.db.query('product_images').collect())).toHaveLength(0)
    const png = await guardar(t, 'image/png')
    await adm.como.mutation(api.admin.adicionarFotoProduto, { produtoId: produto, storageId: png })
    expect(await t.run((ctx) => ctx.db.query('product_images').collect())).toHaveLength(1)
  })
})
