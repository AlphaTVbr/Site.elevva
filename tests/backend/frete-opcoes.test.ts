import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../convex/_generated/api'
import { BH, cenario, centro, erros, geoOk, internet, kmEsperado, RJ, SP, so, trocarConfig, VIACEP } from './frete-base'
import { equipe } from './base'

// Descreve o comportamento atual de `opcoes` (painel da equipe) e `coordenadasCentro` (ADM) em convex/frete.ts.
beforeEach(() => { vi.useFakeTimers(); process.env.SUPERFRETE_TOKEN = 'token-teste' })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete process.env.SUPERFRETE_TOKEN; delete process.env.MELHOR_ENVIO_TOKEN })

type Cenario = Awaited<ReturnType<typeof cenario>>
type Equipe = Awaited<ReturnType<typeof equipe>>
const opcoes = (e: Equipe, c: Cenario, cep: string, extra: Record<string, unknown> = {}) =>
  e.como.action(api.frete.opcoes, { cep, items: [{ product_id: c.produto, qtd: 1 }], ...extra }) as Promise<Record<string, any>>
const dois = () => [centro('Centro RJ', '20040020', RJ, { jadlog_painel: true }), centro('Centro SP', '01001000', SP, { ordem: 2, uf: 'SP' })]

describe('opcoes: quem pode e entrada', () => {
  it('visitante é recusado; vendedor e ADM podem', async () => {
    const c = await cenario({ testePreco: true, centros: dois() }); internet(geoOk)
    const vendedor = await equipe(c.t, 'vendedor')
    expect(await c.t.action(api.frete.opcoes, { cep: '30130010', items: [{ product_id: c.produto, qtd: 1 }] })).toMatchObject({ erro: 'sem_permissao' })
    expect((await opcoes(vendedor, c, '30130010')).modalidade).toBe('opcoes')
  })
  it('CEP inválido devolve a lista vazia e o motivo', async () => {
    const c = await cenario({ testePreco: true, centros: dois() }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const r = await opcoes(adm, c, '123')
    expect(r).toMatchObject({ quote_id: null, opcoes: [], motoboy: null, invalido: 'CEP inválido. Confira os 8 números.' })
  })
  it('carrinho vazio é recusado, exceto com o "pacote padrão"', async () => {
    const c = await cenario({ testePreco: true, centros: dois() }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const vazio = await adm.como.action(api.frete.opcoes, { cep: '30130010', items: [] }) as Record<string, any>
    expect(vazio.erros[0].erro).toBe('Carrinho vazio.')
    const padrao = await adm.como.action(api.frete.opcoes, { cep: '30130010', items: [], pacote: 'padrao' }) as Record<string, any>
    expect(padrao.pacote_fixo).toBe(true)
    expect(padrao.opcoes.length).toBeGreaterThan(0)
  })
})

describe('opcoes: Sedex e Jadlog de todos os centros', () => {
  it('preço de teste: Sedex de cada centro e Jadlog (85% do Sedex, +2 dias) só dos centros marcados, em ordem de preço', async () => {
    const c = await cenario({ testePreco: true, centros: dois() }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const r = await opcoes(adm, c, '30130010')
    const kmRJ = kmEsperado(BH, RJ), kmSP = kmEsperado(BH, SP)
    const sedexRJ = Math.round((18 + kmRJ * 0.025) * 100) / 100
    const lista = r.opcoes as any[]
    const rj = lista.filter((o) => o.centro.nome === 'Centro RJ')
    expect(rj.map((o) => o.servico).sort()).toEqual(['Jadlog', 'Sedex'])
    expect(rj.find((o) => o.servico === 'Sedex')).toMatchObject({ valor: sedexRJ, prazo_dias: 1 + Math.ceil(kmRJ / 400), distancia_km: kmRJ })
    expect(rj.find((o) => o.servico === 'Jadlog')).toMatchObject({ valor: Math.round(sedexRJ * 0.85 * 100) / 100, prazo_dias: 3 + Math.ceil(kmRJ / 400) })
    expect(lista.filter((o) => o.centro.nome === 'Centro SP').map((o) => o.servico)).toEqual(['Sedex'])   // SP não tem Jadlog
    expect(lista.find((o) => o.centro.nome === 'Centro SP').distancia_km).toBe(kmSP)
    expect(lista.map((o) => o.valor)).toEqual([...lista.map((o) => o.valor)].sort((a, b) => a - b))
    expect(lista[0].key).toMatch(/:(Sedex|Jadlog)$/)
    expect(r.cotacoes).toHaveLength(lista.length)
  })

  it('destino dentro do raio de um centro inclui o motoboy além das opções', async () => {
    const c = await cenario({ testePreco: true, centros: dois() }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const r = await opcoes(adm, c, '20230010')
    expect(r.motoboy).toMatchObject({ centro: { nome: 'Centro RJ' } })
    expect(r.opcoes.length).toBeGreaterThan(0)
  })

  it('guarda a cotação (quote_id) para o pedido do painel', async () => {
    const c = await cenario({ testePreco: true, centros: dois() }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const r = await opcoes(adm, c, '30130010')
    const q = await c.t.run((ctx) => ctx.db.get(r.quote_id as never)) as any
    expect(q.chave).toMatch(/^painel\|30130010\|/)
    expect(q.resultado.modalidade).toBe('opcoes')
  })

  it('salvar=false: não guarda a cotação, não grava erros nem o cache de CEP', async () => {
    const c = await cenario({ centros: dois() }); internet({ ...geoOk, superfrete: () => new Response('fora', { status: 500 }) }); const adm = await equipe(c.t, 'admin')
    const r = await opcoes(adm, c, '30130010', { salvar: false })
    expect(r.quote_id).toBeNull()
    expect(await erros(c.t)).toHaveLength(0)
    expect(await c.t.run((ctx) => ctx.db.query('cep_geocache').collect())).toHaveLength(0)
    expect(await c.t.run((ctx) => ctx.db.query('shipping_quotes').collect())).toHaveLength(0)
  })
})

describe('opcoes: SuperFrete', () => {
  it('pede "2,3" para centro com Jadlog e "2" para o outro, e usa o pacote real dos produtos', async () => {
    const c = await cenario({ centros: dois() }); const adm = await equipe(c.t, 'admin')
    const chamadas = internet({ ...geoOk, superfrete: () => [{ id: 2, name: 'SEDEX', price: '30', delivery_time: 2 }, { id: 3, name: 'Jadlog .Package', price: '20', delivery_time: 4 }] })
    await opcoes(adm, c, '30130010')
    const pedidos = so(chamadas, 'superfrete')
    expect(pedidos.find((p) => p.corpo.from.postal_code === '20040020')!.corpo.services).toBe('2,3')
    expect(pedidos.find((p) => p.corpo.from.postal_code === '01001000')!.corpo.services).toBe('2')
    expect(pedidos[0].corpo.products).toEqual([{ quantity: 1, height: 5, width: 10, length: 20, weight: 0.3 }])
  })

  it('Jadlog só aparece para centro marcado, mesmo que a API devolva para os outros', async () => {
    const c = await cenario({ centros: dois() }); const adm = await equipe(c.t, 'admin')
    internet({ ...geoOk, superfrete: () => [{ id: 2, name: 'SEDEX', price: '30', delivery_time: 2 }, { id: 3, name: 'Jadlog .Package', price: '20', delivery_time: 4 }] })
    const r = await opcoes(adm, c, '30130010')
    const jad = (r.opcoes as any[]).filter((o) => o.servico === 'Jadlog')
    expect(jad.map((o) => o.centro.nome)).toEqual(['Centro RJ'])
  })

  it('Jadlog marcado mas sem atender o trecho vira um aviso, sem derrubar o Sedex', async () => {
    const c = await cenario({ centros: dois() }); const adm = await equipe(c.t, 'admin')
    internet({ ...geoOk, superfrete: () => [{ id: 2, name: 'SEDEX', price: '30', delivery_time: 2 }] })
    const r = await opcoes(adm, c, '30130010')
    expect(r.erros).toContainEqual({ centro: 'Centro RJ', erro: 'Jadlog não atende este trecho' })
    expect((r.opcoes as any[]).some((o) => o.servico === 'Sedex')).toBe(true)
  })

  it('centro que falha vira aviso com o nome e é registrado como erro do painel', async () => {
    const c = await cenario({ centros: dois() }); const adm = await equipe(c.t, 'admin')
    internet({ ...geoOk, superfrete: (_u, corpo) => corpo.from.postal_code === '01001000' ? new Response('erro', { status: 500 }) : [{ id: 2, name: 'SEDEX', price: '30', delivery_time: 2 }] })
    const r = await opcoes(adm, c, '30130010')
    expect((r.erros as any[]).find((e) => e.centro === 'Centro SP').erro).toMatch(/SuperFrete 500/)
    expect((await erros(c.t)).find((e) => e.etapa === 'cotacao')!.mensagem).toMatch(/^\[painel\]/)
  })

  it('pacote padrão usa as medidas das configurações, não as do produto', async () => {
    const c = await cenario({ centros: dois() }); const adm = await equipe(c.t, 'admin')
    await trocarConfig(c.t, { pacote_peso_g: 500, pacote_altura_cm: 8, pacote_largura_cm: 15, pacote_comprimento_cm: 25 })
    const chamadas = internet({ ...geoOk, superfrete: () => [{ id: 2, name: 'SEDEX', price: '30', delivery_time: 2 }] })
    await adm.como.action(api.frete.opcoes, { cep: '30130010', items: [], pacote: 'padrao' })
    expect(so(chamadas, 'superfrete')[0].corpo.products).toEqual([{ quantity: 1, height: 8, width: 15, length: 25, weight: 0.5 }])
  })

  it('produto sem peso ou medidas: lista vazia com o aviso, sem consultar transportadora', async () => {
    const c = await cenario({ semMedidas: true, centros: dois() }); const adm = await equipe(c.t, 'admin')
    const chamadas = internet({ ...geoOk, superfrete: () => [{ id: 2, name: 'SEDEX', price: '30', delivery_time: 2 }] })
    const r = await opcoes(adm, c, '30130010')
    expect(r.opcoes).toEqual([])
    expect(r.erros[0]).toMatchObject({ centro: 'todos' })
    expect(r.erros[0].erro).toMatch(/Sem peso\/medidas/)
    expect(so(chamadas, 'superfrete')).toHaveLength(0)
  })

  it('Melhor Envio: só Sedex (sem Jadlog)', async () => {
    const c = await cenario({ centros: dois() }); const adm = await equipe(c.t, 'admin')
    await trocarConfig(c.t, { frete_provedor: 'melhorenvio' }); process.env.MELHOR_ENVIO_TOKEN = 'token-me'
    internet({ ...geoOk, melhorenvio: () => [{ name: 'SEDEX', price: '30', custom_price: '27', delivery_time: 3, custom_delivery_time: 2 }] })
    const r = await opcoes(adm, c, '30130010')
    expect((r.opcoes as any[]).every((o) => o.servico === 'Sedex' && o.provedor === 'melhorenvio' && o.valor === 27)).toBe(true)
  })
})

describe('coordenadasCentro (ADM): coordenadas do centro a partir do CEP', () => {
  const calcular = (e: Equipe, id: string) => e.como.action(api.frete.coordenadasCentro, { centroId: id }) as Promise<Record<string, any>>

  it('só o ADM; vendedor e visitante são recusados', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20230010', null)] }); internet(geoOk); const vendedor = await equipe(c.t, 'vendedor')
    expect(await calcular(vendedor, c.centros[0])).toEqual({ ok: false, mensagem: 'Apenas o ADM.' })
    expect(await c.t.action(api.frete.coordenadasCentro, { centroId: c.centros[0] })).toEqual({ ok: false, mensagem: 'Apenas o ADM.' })
  })
  it('centro inexistente', async () => {
    const c = await cenario(); internet(geoOk); const adm = await equipe(c.t, 'admin')
    expect(await calcular(adm, 'id-que-nao-existe')).toEqual({ ok: false, mensagem: 'Centro não encontrado.' })
  })
  it('acha as coordenadas, grava no centro (com a fonte) e guarda no cache de CEP', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20230-010', null)] }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const r = await calcular(adm, c.centros[0])
    expect(r).toMatchObject({ ok: true, fonte: 'osm' })
    const ct = await c.t.run((ctx) => ctx.db.get(c.centros[0] as never)) as any
    expect(ct).toMatchObject({ lat: r.lat, lng: r.lng, geocode_fonte: 'osm' })
    expect(ct.geocodificado_em).toBeTruthy()
    expect((await c.t.run((ctx) => ctx.db.query('cep_geocache').collect()))[0]).toMatchObject({ cep: '20230010' })
  })
  it('só a cidade (aproximado): grava no centro, mas não no cache de CEP', async () => {
    VIACEP['30000000'] = { localidade: 'Belo Horizonte', uf: 'MG', estado: 'Minas Gerais' }
    const c = await cenario({ centros: [centro('Centro BH', '30000000', null)] }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    expect(await calcular(adm, c.centros[0])).toMatchObject({ ok: true, fonte: 'osm-cidade' })
    expect(await c.t.run((ctx) => ctx.db.query('cep_geocache').collect())).toHaveLength(0)
  })
  it('CEP que não localiza: avisa para informar à mão e registra o erro', async () => {
    const c = await cenario({ centros: [centro('Centro X', '99999999', null)] }); internet(geoOk); const adm = await equipe(c.t, 'admin')
    const r = await calcular(adm, c.centros[0])
    expect(r.ok).toBe(false)
    expect(r.mensagem).toMatch(/latitude e longitude manualmente/i)
    expect((await erros(c.t)).map((e) => e.etapa)).toContain('coordenadas')
    expect(((await c.t.run((ctx) => ctx.db.get(c.centros[0] as never))) as any).lat).toBeNull()
  })
})
