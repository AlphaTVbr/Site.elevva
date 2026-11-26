import { describe, expect, it } from 'vitest'
import { api } from '../../convex/_generated/api'
import { equipe, novoBanco, semear } from './base'

async function comoAdm() { const t = novoBanco(); const adm = await equipe(t, 'admin'); return { t, adm } }
const centro = (extra: Record<string, unknown> = {}) => ({ nome: 'Centro RJ', cep: '20040020', logradouro: 'Rua A', cidade: 'Rio de Janeiro', uf: 'rj', ...extra })
const salvarCentro = (adm: Awaited<ReturnType<typeof comoAdm>>['adm'], c: Record<string, unknown>) => adm.como.mutation(api.admin.salvarCentro, { centro: c })

describe('painel: centros de envio (antes lat/ordem inválidos viravam NaN e quebravam o frete em silêncio)', () => {
  it('latitude e longitude aceitam vírgula e valores negativos (Brasil)', async () => {
    const { t, adm } = await comoAdm()
    const id = await salvarCentro(adm, centro({ lat: '-22,9068', lng: '-43.1729' })) as string
    const c = await t.run((ctx) => ctx.db.get(id as never)) as { lat: number; lng: number; uf: string } | null
    expect(c?.lat).toBeCloseTo(-22.9068); expect(c?.lng).toBeCloseTo(-43.1729)
    expect(c?.uf).toBe('RJ')
  })
  it('latitude vazia vira null (calcular pelo CEP)', async () => {
    const { t, adm } = await comoAdm()
    const id = await salvarCentro(adm, centro({ lat: '', lng: null })) as string
    const c = await t.run((ctx) => ctx.db.get(id as never)) as { lat: number | null; lng: number | null } | null
    expect(c?.lat).toBeNull(); expect(c?.lng).toBeNull()
  })
  it.each([['lat', 'abc'], ['lat', 95], ['lat', -91], ['lng', 181], ['lng', 'norte'], ['lat', 'Infinity']])('recusa %s = %s', async (campo, valor) => {
    const { adm } = await comoAdm()
    await expect(salvarCentro(adm, centro({ [campo]: valor }))).rejects.toThrow(/inválido/i)
  })
  it('ordem e raio não numéricos ou negativos são recusados; texto numérico vale', async () => {
    const { t, adm } = await comoAdm()
    await expect(salvarCentro(adm, centro({ ordem: 'x' }))).rejects.toThrow(/inválido/i)
    await expect(salvarCentro(adm, centro({ raio_motoboy_km: -5 }))).rejects.toThrow(/inválido/i)
    const id = await salvarCentro(adm, centro({ ordem: '3', raio_motoboy_km: '25,5' })) as string
    const c = await t.run((ctx) => ctx.db.get(id as never)) as { ordem: number; raio_motoboy_km: number } | null
    expect(c).toMatchObject({ ordem: 3, raio_motoboy_km: 25.5 })
  })
  it('responsável com id inválido é erro (antes virava "sem responsável" em silêncio)', async () => {
    const { adm } = await comoAdm()
    await expect(salvarCentro(adm, centro({ responsavel_id: 'id-que-nao-existe' }))).rejects.toThrow(/Responsável inválido/)
    await expect(salvarCentro(adm, centro({ substituta_id: 'xyz' }))).rejects.toThrow(/Substituta inválida/)
  })
  it('nome é obrigatório ao criar e não pode ser esvaziado ao editar', async () => {
    const { adm } = await comoAdm()
    await expect(salvarCentro(adm, centro({ nome: '   ' }))).rejects.toThrow(/nome do centro/i)
    const id = await salvarCentro(adm, centro()) as string
    await expect(salvarCentro(adm, { id, nome: '' })).rejects.toThrow(/nome do centro/i)
  })
  it('campos de tipo errado (booleano, texto) são recusados', async () => {
    const { adm } = await comoAdm()
    await expect(salvarCentro(adm, centro({ ativo: 'sim' }))).rejects.toThrow(/inválido/i)
    await expect(salvarCentro(adm, centro({ bairro: 123 }))).rejects.toThrow(/inválido/i)
  })
  it('só o ADM altera centros', async () => {
    const t = novoBanco(); const vendedor = await equipe(t, 'vendedor')
    await expect(vendedor.como.mutation(api.admin.salvarCentro, { centro: centro() })).rejects.toThrow(/Sem permissão/)
  })
})

describe('painel: produtos', () => {
  const salvar = (adm: Awaited<ReturnType<typeof comoAdm>>['adm'], produto: Record<string, unknown>) => adm.como.mutation(api.admin.salvarProduto, { produto })
  it('editar não deixa esvaziar o nome', async () => {
    const t = novoBanco(); const { produto } = await semear(t); const adm = await equipe(t, 'admin')
    await expect(salvar(adm, { id: produto, nome: '  ' })).rejects.toThrow(/nome do produto/i)
    expect((await t.run((ctx) => ctx.db.get(produto)))?.nome).toBe('Produto Teste')
  })
  it('categoria que não existe é erro (antes virava "sem categoria")', async () => {
    const t = novoBanco(); const { produto } = await semear(t); const adm = await equipe(t, 'admin')
    await expect(salvar(adm, { id: produto, category_id: 'categoria-fantasma' })).rejects.toThrow(/Categoria não encontrada/)
    expect((await t.run((ctx) => ctx.db.get(produto)))?.category_id).not.toBeNull()
  })
  it('preço e estoque inválidos, e booleano em texto, são recusados', async () => {
    const t = novoBanco(); const { produto } = await semear(t); const adm = await equipe(t, 'admin')
    await expect(salvar(adm, { id: produto, preco_venda: 'abc' })).rejects.toThrow(/inválido/i)
    await expect(salvar(adm, { id: produto, preco_venda: -1 })).rejects.toThrow(/inválido/i)
    await expect(salvar(adm, { id: produto, ativo: 'sim' })).rejects.toThrow(/inválido/i)
    expect((await t.run((ctx) => ctx.db.get(produto)))?.preco_venda).toBe(100)
  })
  it('edição válida funciona (preço com vírgula, estoque, categoria, nome aparado)', async () => {
    const t = novoBanco(); const { produto, cat } = await semear(t); const adm = await equipe(t, 'admin')
    await salvar(adm, { id: produto, nome: '  Novo Nome  ', preco_venda: '149,90', estoque: 25, category_id: cat, destaque: true })
    expect(await t.run((ctx) => ctx.db.get(produto))).toMatchObject({ nome: 'Novo Nome', preco_venda: 149.9, estoque: 25, destaque: true })
  })
  it('criar produto exige nome', async () => {
    const t = novoBanco(); await semear(t); const adm = await equipe(t, 'admin')
    await expect(salvar(adm, { preco_venda: 10 })).rejects.toThrow(/nome do produto/i)
  })
})

describe('painel: categorias', () => {
  const salvar = (adm: Awaited<ReturnType<typeof comoAdm>>['adm'], categoria: Record<string, unknown>) => adm.como.mutation(api.admin.salvarCategoria, { categoria })
  it('criar exige nome; ordem inválida e "ativo" em texto são recusados', async () => {
    const { adm } = await comoAdm()
    await expect(salvar(adm, { nome: '  ' })).rejects.toThrow(/nome da categoria/i)
    await expect(salvar(adm, { nome: 'X', ordem: 'abc' })).rejects.toThrow(/inválido/i)
    await expect(salvar(adm, { nome: 'X', ativo: 'sim' })).rejects.toThrow(/inválido/i)
  })
  it('criação e edição válidas funcionam', async () => {
    const { t, adm } = await comoAdm()
    await salvar(adm, { nome: 'Peptídeos', ordem: '2', ativo: true })
    const todas = await t.run((ctx) => ctx.db.query('categories').collect())
    expect(todas).toHaveLength(1)
    expect(todas[0]).toMatchObject({ nome: 'Peptídeos', slug: 'peptideos', ordem: 2, ativo: true })
    await salvar(adm, { id: todas[0]._id, nome: 'Peptídeos 2' })
    expect((await t.run((ctx) => ctx.db.get(todas[0]._id)))?.nome).toBe('Peptídeos 2')
    await expect(salvar(adm, { id: todas[0]._id, nome: '' })).rejects.toThrow(/nome da categoria/i)
  })
})
