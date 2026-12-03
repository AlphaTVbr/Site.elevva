/**
 * Só desenvolvimento: dados de exemplo para testar no Convex local. Interno (não pode ser chamado pelo site).
 * `npx convex run dev:semear`
 */
import { v } from 'convex/values'
import { internalMutation } from './_generated/server'

/** Teste: zera os contadores de limite anti-abuso (as baterias usam o mesmo IP e estouram os limites). */
export const limparLimites = internalMutation({
  args: {},
  handler: async (ctx) => {
    const todos = await ctx.db.query('rate_limits').collect()
    for (const r of todos) await ctx.db.delete(r._id)
    return todos.length
  },
})

/** Teste: faz um pedido parecer antigo (criado há `minutos`) e com a reserva vencendo em `venceEmMin` (negativo = já venceu). */
export const envelhecerPedido = internalMutation({
  args: { codigo: v.string(), minutos: v.number(), venceEmMin: v.number() },
  handler: async (ctx, a) => {
    const o = await ctx.db.query('orders').withIndex('por_codigo', (q) => q.eq('codigo', a.codigo)).first()
    if (!o) return 'não achei'
    await ctx.db.patch(o._id, { created_at: new Date(Date.now() - a.minutos * 60_000).toISOString(),
      reservado_ate: new Date(Date.now() + a.venceEmMin * 60_000).toISOString() })
    return 'ok'
  },
})
import { agora } from './lib/acesso'
import { CONFIG_PADRAO } from './lib/configuracoes'

export const semear = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await ctx.db.query('products').first()) return 'já tem dados'
    const t = agora()
    if (!(await ctx.db.query('settings').first())) {
      await ctx.db.insert('settings', { ...CONFIG_PADRAO, whatsapp_loja: '21900000000', frete_preco_teste: true, updated_at: t })
    }
    const cat = await ctx.db.insert('categories', { nome: 'Skincare', slug: 'skincare', icone: 'sparkles', ordem: 1, ativo: true, created_at: t })
    const base = { category_id: cat, descricao: 'Produto de exemplo', destaque: false, cor: '#7c3aed', estoque_minimo: 1,
      peso_g: 200, altura_cm: 5, largura_cm: 5, comprimento_cm: 10, qtd_atacado: null, preco_atacado: null, apresentacao: null,
      ativo: true, created_at: t, updated_at: t }
    const p1 = await ctx.db.insert('products', { ...base, nome: 'Retinol Night Cream', slug: 'retinol-night-cream', preco_venda: 189.9, estoque: 1, ordem: 1 })
    const p2 = await ctx.db.insert('products', { ...base, nome: 'Sérum Vitamina C', slug: 'serum-vitamina-c', preco_venda: 99.9, estoque: 20, ordem: 2,
      qtd_atacado: 3, preco_atacado: 89.9 })
    await ctx.db.insert('product_costs', { product_id: p1, custo: 80, updated_at: t })
    await ctx.db.insert('product_costs', { product_id: p2, custo: 40, updated_at: t })
    await ctx.db.insert('shipping_centers', { nome: 'Centro SP', cep: '01310100', logradouro: 'Av. Paulista', numero: '1000', complemento: null,
      bairro: 'Bela Vista', cidade: 'São Paulo', uf: 'SP', lat: -23.5614, lng: -46.6559, geocodificado_em: t, geocode_fonte: 'manual',
      ativo: true, ordem: 1, responsavel_id: null, substituta_id: null, raio_motoboy_km: 40, jadlog_painel: true, created_at: t, updated_at: t })
    // coordenadas já conhecidas (o teste não depende da internet)
    await ctx.db.insert('cep_geocache', { cep: '01001000', lat: -23.5503, lng: -46.6340, fonte: 'teste', created_at: t })
    await ctx.db.insert('cep_geocache', { cep: '69900000', lat: -9.9747, lng: -67.8076, fonte: 'teste', created_at: t })
    return 'ok'
  },
})
