import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { internal } from '../../convex/_generated/api'
import { BH, cenario, centro, erros, geoOk, internet, kmEsperado, RJ, SP, so, trocarConfig, VIACEP } from './frete-base'

// Estes testes DESCREVEM o comportamento atual do cálculo de frete (convex/frete.ts, função `cotar`): são a rede de segurança
// para refatorar o arquivo depois. Nada aqui chama transportadora ou CEP de verdade.
beforeEach(() => { vi.useFakeTimers(); process.env.SUPERFRETE_TOKEN = 'token-teste' })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete process.env.SUPERFRETE_TOKEN; delete process.env.MELHOR_ENVIO_TOKEN })

const DEST_RJ = { lat: -22.9035, lng: -43.18 }   // o que a geocodificação de teste devolve para o CEP 20230010
type Cenario = Awaited<ReturnType<typeof cenario>>
const cotar = (c: Cenario, cep: string, qtd = 1, produto = c.produto) =>
  c.t.action(internal.frete.cotar, { cep, items: [{ product_id: produto, qtd }] }) as Promise<Record<string, any>>
const sedexSuperFrete = (preco: number, prazo = 2) => (_u: URL, corpo: any) => [{ id: 2, name: 'SEDEX', price: String(preco), delivery_time: prazo, from: corpo?.from }]

describe('cotar: entrada', () => {
  it('CEP com menos de 8 números é recusado', async () => {
    const c = await cenario(); internet({})
    expect(await cotar(c, '2023001')).toMatchObject({ erro: 'cep_invalido', status: 400 })
  })
  it('carrinho vazio é recusado', async () => {
    const c = await cenario(); internet({})
    expect(await c.t.action(internal.frete.cotar, { cep: '20230010', items: [] })).toMatchObject({ erro: 'carrinho_vazio', status: 400 })
  })
  it('aceita o CEP com pontuação e ignora quantidade zero', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); internet(geoOk)
    const r = await c.t.action(internal.frete.cotar, { cep: '20230-010', items: [{ product_id: c.produto, qtd: 1 }, { product_id: c.produto, qtd: 0 }] }) as Record<string, any>
    expect(r.modalidade).toBe('motoboy')
  })
})

describe('cotar: sem centro e sem coordenadas', () => {
  it('sem centro de envio cadastrado devolve "a combinar" e registra o erro de configuração', async () => {
    const c = await cenario(); internet(geoOk)
    const r = await cotar(c, '20230010')
    expect(r).toMatchObject({ modalidade: 'a_combinar', motivo: 'Nenhum centro de envio cadastrado', centro: null, sedex: null })
    expect((await erros(c.t)).map((e) => e.etapa)).toContain('configuracao')
  })
  it('CEP que nenhuma fonte localiza devolve "a combinar" e registra o erro', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); internet(geoOk)
    const r = await cotar(c, '99999999')
    expect(r).toMatchObject({ modalidade: 'a_combinar', motivo: 'Não foi possível localizar o CEP' })
    expect((await erros(c.t)).map((e) => e.etapa)).toContain('coordenadas')
  })
  it('modo de teste "coordenadas" não chama nenhuma fonte de CEP', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet(geoOk)
    await trocarConfig(c.t, { frete_simular_falha: 'coordenadas' })
    expect(await cotar(c, '20230010')).toMatchObject({ modalidade: 'a_combinar', motivo: 'Não foi possível localizar o CEP' })
    expect(chamadas).toHaveLength(0)
  })
})

describe('cotar: motoboy (destino dentro do raio de algum centro)', () => {
  it('escolhe motoboy, com o centro mais perto e a distância (linha reta x fator de rota)', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ), centro('Centro SP', '01001000', SP, { ordem: 2, uf: 'SP' })] })
    const chamadas = internet(geoOk)
    const r = await cotar(c, '20230010')
    expect(r.modalidade).toBe('motoboy')
    expect(r.centro).toMatchObject({ nome: 'Centro RJ' })
    expect(r.distancia_km).toBe(kmEsperado(DEST_RJ, RJ))
    expect(r.sedex).toBeNull()
    expect(r.cotacoes).toHaveLength(2)
    expect(so(chamadas, 'superfrete')).toHaveLength(0)   // motoboy não consulta transportadora
  })
  it('o raio de cada centro decide: fora do raio vira Sedex', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ, { raio_motoboy_km: 1 })] }); internet(geoOk)
    const r = await cotar(c, '20230010')   // ~2 km de distância: fora de um raio de 1 km
    expect(r.modalidade).toBe('sedex')
  })
})

describe('cotar: Sedex', () => {
  it('preço de teste: 18 + km x 0,025 e prazo 1 + ceil(km/400), sem chamar transportadora', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet(geoOk)
    const r = await cotar(c, '30130010')
    const km = kmEsperado(BH, RJ)
    expect(r.modalidade).toBe('sedex')
    expect(r.distancia_km).toBe(km)
    expect(r.sedex).toMatchObject({ valor: Math.round((18 + km * 0.025) * 100) / 100, prazo_dias: 1 + Math.ceil(km / 400), servico: 'Sedex (simulado)', provedor: 'teste' })
    expect(so(chamadas, 'superfrete')).toHaveLength(0)
  })

  it('SuperFrete: manda CEPs e medidas do pacote e devolve valor, prazo e provedor', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] })
    const chamadas = internet({ ...geoOk, superfrete: sedexSuperFrete(35.5, 2) })
    const r = await cotar(c, '30130010', 2)
    expect(r.sedex).toMatchObject({ valor: 35.5, prazo_dias: 2, servico: 'Sedex', provedor: 'superfrete' })
    const pedido = so(chamadas, 'superfrete')[0]
    expect(pedido.url.pathname).toBe('/api/v0/calculator')
    expect(pedido.corpo).toMatchObject({ from: { postal_code: '20040020' }, to: { postal_code: '30130010' }, services: '2' })
    expect(pedido.corpo.products).toEqual([{ quantity: 2, height: 5, width: 10, length: 20, weight: 0.3 }])   // peso em kg
  })

  it('com vários centros escolhe o mais barato; no empate, o de menor prazo', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ), centro('Centro SP', '01001000', SP, { ordem: 2, uf: 'SP' })] })
    internet({ ...geoOk, superfrete: (_u, corpo) => [{ id: 2, name: 'SEDEX', price: '30', delivery_time: corpo.from.postal_code === '01001000' ? 2 : 5 }] })
    const r = await cotar(c, '30130010')
    expect(r.centro).toMatchObject({ nome: 'Centro SP' })   // mesmo preço, prazo menor
    internet({ ...geoOk, superfrete: (_u, corpo) => [{ id: 2, name: 'SEDEX', price: corpo.from.postal_code === '20040020' ? '25' : '30', delivery_time: 9 }] })
    const r2 = await cotar(c, '30130010', 2)
    expect(r2.centro).toMatchObject({ nome: 'Centro RJ' })   // preço menor vence mesmo com prazo maior
    expect(r2.cotacoes).toHaveLength(2)
  })

  it('se um centro falha, usa o outro e registra o erro do que falhou', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ), centro('Centro SP', '01001000', SP, { ordem: 2, uf: 'SP' })] })
    internet({ ...geoOk, superfrete: (_u, corpo) => corpo.from.postal_code === '01001000' ? new Response('erro interno', { status: 500 }) : [{ id: 2, name: 'SEDEX', price: '40', delivery_time: 3 }] })
    const r = await cotar(c, '30130010')
    expect(r.modalidade).toBe('sedex')
    expect(r.centro).toMatchObject({ nome: 'Centro RJ' })
    expect(r.cotacoes.find((x: any) => x.centro === 'Centro SP').erro).toMatch(/SuperFrete 500/)
    expect((await erros(c.t)).map((e) => e.etapa)).toContain('cotacao')
  })

  it('se todos falham, devolve "a combinar" com a lista de erros e o centro mais perto', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] })
    internet({ ...geoOk, superfrete: () => new Response('fora do ar', { status: 503 }) })
    const r = await cotar(c, '30130010')
    expect(r).toMatchObject({ modalidade: 'a_combinar', motivo: 'Falha na cotação do Sedex', sedex: null })
    expect(r.centro).toMatchObject({ nome: 'Centro RJ' })
    expect(r.distancia_km).toBe(kmEsperado(BH, RJ))
    expect(r.cotacoes[0].erro).toMatch(/503/)
  })

  it('transportadora sem Sedex para o trecho conta como falha', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] })
    internet({ ...geoOk, superfrete: () => [{ id: 3, name: 'Jadlog .Package', price: '20', delivery_time: 4 }] })
    expect(await cotar(c, '30130010')).toMatchObject({ modalidade: 'a_combinar', motivo: 'Falha na cotação do Sedex' })
  })

  it('Melhor Envio (provedor alternativo): usa o preço e o prazo personalizados', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] })
    await trocarConfig(c.t, { frete_provedor: 'melhorenvio' }); process.env.MELHOR_ENVIO_TOKEN = 'token-me'
    const chamadas = internet({ ...geoOk, melhorenvio: () => [{ name: 'SEDEX', price: '30', custom_price: '28', delivery_time: 3, custom_delivery_time: 2 }] })
    const r = await cotar(c, '30130010')
    expect(r.sedex).toMatchObject({ valor: 28, prazo_dias: 2, servico: 'Sedex', provedor: 'melhorenvio' })
    expect(so(chamadas, 'melhorenvio')[0].corpo).toMatchObject({ from: { postal_code: '20040020' }, to: { postal_code: '30130010' }, services: '2' })
  })

  it('sem o token da transportadora, o centro falha (e o pedido cai em "a combinar")', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] }); internet(geoOk); delete process.env.SUPERFRETE_TOKEN
    const r = await cotar(c, '30130010')
    expect(r).toMatchObject({ modalidade: 'a_combinar', motivo: 'Falha na cotação do Sedex' })
    expect(r.cotacoes[0].erro).toMatch(/SUPERFRETE_TOKEN/)
  })

  it('produto sem peso ou medidas: "a combinar" com o motivo, sem consultar transportadora', async () => {
    const c = await cenario({ semMedidas: true, centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet({ ...geoOk, superfrete: sedexSuperFrete(30) })
    const r = await cotar(c, '30130010')
    expect(r).toMatchObject({ modalidade: 'a_combinar', motivo: 'Produto sem peso ou medidas cadastradas' })
    expect(so(chamadas, 'superfrete')).toHaveLength(0)
    expect((await erros(c.t)).map((e) => e.etapa)).toContain('produto_sem_medidas')
  })

  it('produto que não existe mais também vira "a combinar"', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] }); internet({ ...geoOk, superfrete: sedexSuperFrete(30) })
    await c.t.run((ctx) => ctx.db.delete(c.produto as never))
    expect(await cotar(c, '30130010')).toMatchObject({ modalidade: 'a_combinar', motivo: 'Produto sem peso ou medidas cadastradas' })
  })

  it('centro sem coordenadas: motoboy não é avaliado para ele, mas o Sedex sai', async () => {
    const c = await cenario({ testePreco: false, centros: [centro('Centro RJ', '20040020', null)] }); internet({ ...geoOk, superfrete: sedexSuperFrete(33) })
    const r = await cotar(c, '20230010')   // destino no Rio, mas o centro não tem coordenadas
    expect(r.modalidade).toBe('sedex')
    expect(r.distancia_km).toBeNull()
    expect((await erros(c.t)).map((e) => e.etapa)).toContain('configuracao')
  })

  it('centro inativo não entra na cotação', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ, { ativo: false })] }); internet(geoOk)
    expect(await cotar(c, '30130010')).toMatchObject({ modalidade: 'a_combinar', motivo: 'Nenhum centro de envio cadastrado' })
  })
})

describe('cotar: modos de falha simulada (painel de teste)', () => {
  it('"todos_centros": nenhuma cotação funciona', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); internet(geoOk)
    await trocarConfig(c.t, { frete_simular_falha: 'todos_centros' })
    expect(await cotar(c, '30130010')).toMatchObject({ modalidade: 'a_combinar', motivo: 'Falha na cotação do Sedex' })
  })
  it('"primeiro_centro": o primeiro falha e o segundo responde', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ), centro('Centro SP', '01001000', SP, { ordem: 2, uf: 'SP' })] }); internet(geoOk)
    await trocarConfig(c.t, { frete_simular_falha: 'primeiro_centro' })
    const r = await cotar(c, '30130010')
    expect(r.modalidade).toBe('sedex')
    expect(r.centro).toMatchObject({ nome: 'Centro SP' })
  })
  it('com falha simulada o cache de cotação não é usado', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); internet(geoOk)
    await trocarConfig(c.t, { frete_simular_falha: 'todos_centros' })
    const a = await cotar(c, '30130010'), b = await cotar(c, '30130010')
    expect(b.cache).toBeUndefined()
    expect(b.quote_id).not.toBe(a.quote_id)
  })
})

describe('cotar: cache da cotação e validade para o pedido', () => {
  it('a mesma cotação repetida volta do cache, sem chamar a transportadora, com o mesmo id', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet({ ...geoOk, superfrete: sedexSuperFrete(30) })
    const a = await cotar(c, '30130010'), b = await cotar(c, '30130010')
    expect(a.cache).toBeUndefined()
    expect(b.cache).toBe(true)
    expect(b.quote_id).toBe(a.quote_id)
    expect(so(chamadas, 'superfrete')).toHaveLength(1)
  })
  it('quantidade diferente é outra cotação', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet({ ...geoOk, superfrete: sedexSuperFrete(30) })
    await cotar(c, '30130010', 1); await cotar(c, '30130010', 2)
    expect(so(chamadas, 'superfrete')).toHaveLength(2)
  })
  it('mudar um centro invalida o cache (a versão entra na chave)', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet({ ...geoOk, superfrete: sedexSuperFrete(30) })
    await cotar(c, '30130010')
    await c.t.run((ctx) => ctx.db.patch(c.centros[0] as never, { updated_at: new Date(Date.now() + 1000).toISOString() }))
    await cotar(c, '30130010')
    expect(so(chamadas, 'superfrete')).toHaveLength(2)
  })
  it('a cotação guardada vale 120 min para o pedido e expira do cache em `cotacao_cache_min`', async () => {
    const c = await cenario({ centros: [centro('Centro RJ', '20040020', RJ)] }); internet({ ...geoOk, superfrete: sedexSuperFrete(30) })
    const r = await cotar(c, '30130010')
    const q = await c.t.run((ctx) => ctx.db.get(r.quote_id as never)) as any
    expect(Date.parse(q.valido_ate) - Date.parse(q.criado_em)).toBe(120 * 60_000)
    expect(Date.parse(q.expira_em) - Date.parse(q.criado_em)).toBe(10 * 60_000)   // padrão: 10 min
    expect(q).toMatchObject({ cep_destino: '30130010' })
  })
})

describe('cotar: localizar o CEP (cadeia de fontes)', () => {
  it('guarda as coordenadas no cache de CEP e não consulta de novo', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] }); const chamadas = internet(geoOk)
    await cotar(c, '30130010', 1); await cotar(c, '30130010', 2)   // quantidades diferentes: não bate no cache da cotação
    expect(so(chamadas, 'viacep')).toHaveLength(1)
    const geo = await c.t.run((ctx) => ctx.db.query('cep_geocache').collect())
    expect(geo).toHaveLength(1)
    expect(geo[0]).toMatchObject({ cep: '30130010', fonte: 'osm' })
  })
  it('cai na BrasilAPI quando o ViaCEP não acha, e guarda com essa fonte', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] })
    internet({ viacep: () => ({ erro: true }), brasilapi: () => ({ location: { coordinates: { latitude: '-19.92', longitude: '-43.93' } } }) })
    const r = await cotar(c, '30130010')
    expect(r.modalidade).toBe('sedex')
    expect((await c.t.run((ctx) => ctx.db.query('cep_geocache').collect()))[0]).toMatchObject({ fonte: 'brasilapi' })
  })
  it('só a cidade (aproximado): usa para cotar, mas NÃO guarda no cache de CEP', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] })
    VIACEP['30000000'] = { localidade: 'Belo Horizonte', uf: 'MG', estado: 'Minas Gerais' }   // sem rua nem bairro
    internet(geoOk)
    const r = await cotar(c, '30000000')
    expect(r.modalidade).toBe('sedex')
    expect(await c.t.run((ctx) => ctx.db.query('cep_geocache').collect())).toHaveLength(0)
  })
  it('geocodificação de outro estado é descartada (a busca por texto não pode ir parar em outro lugar)', async () => {
    const c = await cenario({ testePreco: true, centros: [centro('Centro RJ', '20040020', RJ)] })
    internet({ viacep: (u) => VIACEP[u.pathname.split('/')[2]], photon: () => ({ features: [{ geometry: { coordinates: [-46.6, -23.5] }, properties: { state: 'São Paulo' } }] }) })
    expect(await cotar(c, '30130010')).toMatchObject({ modalidade: 'a_combinar', motivo: 'Não foi possível localizar o CEP' })
  })
})
