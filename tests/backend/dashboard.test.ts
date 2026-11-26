import { describe, expect, it } from 'vitest'
import { api, internal } from '../../convex/_generated/api'
import { diaSP } from '../../convex/lib/regras'
import { LIMITE_PEDIDOS_RELATORIO } from '../../convex/lib/vendas'
import { JANELA_DASHBOARD_DIAS, LIMITE_PEDIDOS_DASHBOARD } from '../../convex/pedidos'
import { equipe, novoBanco, pedidoPublico, semear } from './base'

type Banco = ReturnType<typeof novoBanco>
const DIA = 86400_000
const hoje = () => diaSP(Date.now())
const iso = (deslocMs: number) => new Date(Date.now() + deslocMs).toISOString()

/** Cria um pedido real (com itens) e devolve o id. */
async function pedido(t: Banco, produto: never, telefone: string, ip: string) {
  const r = await t.mutation(internal.loja.criarPedido, { pedido: pedidoPublico(produto, {}, { telefone }) as never, ip })
  return r.id as never
}
/** Insere `n` cópias de um pedido modelo (sem itens), com código único e campos ajustados por `ajuste(i)`. Rápido: para volume. */
async function clonar(t: Banco, modelo: never, n: number, ajuste: (i: number) => Record<string, unknown>) {
  await t.run(async (ctx) => {
    const { _id, _creationTime, ...base } = (await ctx.db.get(modelo))!
    void _id; void _creationTime
    for (let i = 0; i < n; i++) await ctx.db.insert('orders', { ...base, codigo: `V${i}`.padStart(7, '0'), ...ajuste(i) } as never)
  })
}

describe('dashboard: pedidos por situação usa uma janela, não a tabela inteira', () => {
  it('conta só os pedidos dos últimos 90 dias e informa a janela', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    const recente = await pedido(t, produto, '21999990001', '203.0.113.1')
    const antigo = await pedido(t, produto, '21999990002', '203.0.113.2')
    await t.run((ctx) => ctx.db.patch(recente, { status: 'pago', created_at: iso(-10 * DIA) }))
    await t.run((ctx) => ctx.db.patch(antigo, { status: 'pago', created_at: iso(-200 * DIA) }))
    const d = await adm.como.query(api.pedidos.dashboard, {}) as { por_status: Record<string, number>; por_status_dias: number; por_status_parcial: boolean }
    expect(d.por_status.pago).toBe(1)   // o de 200 dias fica de fora
    expect(d.por_status_dias).toBe(JANELA_DASHBOARD_DIAS)
    expect(d.por_status_parcial).toBe(false)
  })

  it('"pedidos hoje" e "frete a definir" saem da mesma leitura e continuam corretos', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    await pedido(t, produto, '21999990001', '203.0.113.1')   // criado hoje, ativo
    const antigoPendente = await pedido(t, produto, '21999990002', '203.0.113.2')
    const recentePendente = await pedido(t, produto, '21999990003', '203.0.113.3')
    const cancelado = await pedido(t, produto, '21999990004', '203.0.113.4')
    await t.run(async (ctx) => {
      await ctx.db.patch(antigoPendente, { frete_pendente: true, created_at: iso(-300 * DIA) })
      await ctx.db.patch(recentePendente, { frete_pendente: true, created_at: iso(-5 * DIA) })
      await ctx.db.patch(cancelado, { frete_pendente: true, status: 'cancelado' })   // cancelado não conta como "a definir"
    })
    const d = await adm.como.query(api.pedidos.dashboard, {}) as { pedidos_hoje: number; frete_pendentes: number }
    expect(d.pedidos_hoje).toBe(1)    // só o criado hoje e não cancelado
    // sem cotação de frete todo pedido nasce "a definir": entram o de hoje e o de 5 dias; ficam de fora o de 300 dias e o cancelado
    expect(d.frete_pendentes).toBe(2)
  })

  it('com mais pedidos recentes que o teto, não quebra: devolve resultado marcado como parcial', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    const modelo = await pedido(t, produto, '21999990001', '203.0.113.1')
    await clonar(t, modelo, LIMITE_PEDIDOS_DASHBOARD + 5, () => ({ created_at: iso(-DIA) }))
    const d = await adm.como.query(api.pedidos.dashboard, {}) as { por_status_parcial: boolean; por_status: Record<string, number> }
    expect(d.por_status_parcial).toBe(true)
    const total = Object.values(d.por_status).reduce((a, b) => a + b, 0)
    expect(total).toBe(LIMITE_PEDIDOS_DASHBOARD)
  }, 60_000)

  it('só o ADM vê o dashboard', async () => {
    const t = novoBanco(); const vendedor = await equipe(t, 'vendedor')
    await expect(vendedor.como.query(api.pedidos.dashboard, {})).rejects.toThrow(/Sem permissão/)
  })
})

describe('dashboard de atendimento', () => {
  it('"sem responsável" e "sem rastreio" vêm do status, sem ler a tabela inteira', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    await pedido(t, produto, '21999990001', '203.0.113.1')   // aguardando atendimento (site)
    const b = await pedido(t, produto, '21999990002', '203.0.113.2')
    const c = await pedido(t, produto, '21999990003', '203.0.113.3')
    const d = await pedido(t, produto, '21999990004', '203.0.113.4')
    await t.run(async (ctx) => {
      await ctx.db.patch(b, { status: 'enviado' })                              // enviado sem rastreio: conta
      await ctx.db.patch(c, { status: 'enviado', rastreio: 'AB123456789BR' })   // enviado com rastreio: não conta
      await ctx.db.patch(d, { status: 'entregue' })
    })
    const r = await adm.como.query(api.pedidos.dashboardAtendimento, { de: hoje(), ate: hoje() }) as { sem_responsavel: number; sem_rastreio: number }
    expect(r.sem_responsavel).toBe(1)
    expect(r.sem_rastreio).toBe(1)
  })

  it('período com pedidos demais é recusado com mensagem clara (não estoura o limite do Convex)', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    const modelo = await pedido(t, produto, '21999990001', '203.0.113.1')
    await clonar(t, modelo, LIMITE_PEDIDOS_DASHBOARD + 5, () => ({}))
    await expect(adm.como.query(api.pedidos.dashboardAtendimento, { de: hoje(), ate: hoje() })).rejects.toThrow(/Período grande demais/)
  }, 60_000)
})

describe('relatórios: tetos de leitura', () => {
  it('um relatório pequeno funciona', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50, preco: 100 }); const adm = await equipe(t, 'admin')
    const id = await pedido(t, produto, '21999990001', '203.0.113.1')
    await t.run((ctx) => ctx.db.patch(id, { status: 'pago', pago_em: iso(0), pago_valor: 100, pago_produtos: 100 }))
    const r = await adm.como.query(api.relatorios.resumo, { de: hoje(), ate: hoje() }) as { pedidos: number; faturamento: number }
    expect(r.pedidos).toBe(1)
    expect(r.faturamento).toBe(100)
  })

  it('período com mais pedidos pagos que o teto é recusado com mensagem clara, em vez de estourar ou mostrar número errado', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    const modelo = await pedido(t, produto, '21999990001', '203.0.113.1')
    await clonar(t, modelo, LIMITE_PEDIDOS_RELATORIO + 1, () => ({ status: 'pago', pago_em: iso(0), pago_valor: 10 }))
    await expect(adm.como.query(api.relatorios.resumo, { de: hoje(), ate: hoje() })).rejects.toThrow(/Período grande demais/)
  }, 60_000)

  it('o caixa de um dia funciona', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 }); const adm = await equipe(t, 'admin')
    const id = await pedido(t, produto, '21999990001', '203.0.113.1')
    await t.run((ctx) => ctx.db.patch(id, { status: 'pago', pago_em: iso(0), pago_valor: 100, pago_produtos: 100, pago_forma: 'pix' }))
    const linhas = await adm.como.query(api.relatorios.caixa, { dia: hoje() }) as { pagamentos: number; valor_recebido: number }[]
    expect(linhas.reduce((s, l) => s + l.pagamentos, 0)).toBe(1)
    expect(linhas.reduce((s, l) => s + l.valor_recebido, 0)).toBe(100)
  })
})

describe('metas: uma meta que não dá para calcular não impede as outras', () => {
  it('verificarMetasAgendada não falha mesmo com um período grande demais', async () => {
    const t = novoBanco(); const { produto } = await semear(t, { estoque: 50 })
    const modelo = await pedido(t, produto, '21999990001', '203.0.113.1')
    await clonar(t, modelo, LIMITE_PEDIDOS_RELATORIO + 1, () => ({ status: 'pago', pago_em: iso(0), pago_valor: 10 }))
    await t.run((ctx) => ctx.db.insert('sales_goals', { periodo: 'dia', inicio: hoje(), metrica: 'receita', valor_meta: 1, ativo: true, seller_id: null, created_at: iso(0) }))
    await expect(t.mutation(internal.pedidos.verificarMetasAgendada, {})).resolves.not.toThrow()
  }, 60_000)
})
