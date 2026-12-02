/** Ajudas comuns dos testes do backend: banco em memória (convex-test), dados de exemplo e usuários da equipe. */
import { convexTest } from 'convex-test'
import schema from '../../convex/schema'
import { CONFIG_PADRAO } from '../../convex/lib/configuracoes'

const modules = import.meta.glob('../../convex/**/*.*s')
export const novoBanco = () => convexTest(schema, modules)   // o getAuthUserId é simulado em tests/backend/setup.ts
export type Banco = ReturnType<typeof novoBanco>

const agoraIso = () => new Date().toISOString()

/** Configurações + 1 categoria + 1 produto. Devolve os ids. */
export async function semear(t: Banco, o: { estoque?: number; preco?: number; atacado?: { qtd: number; preco: number } } = {}) {
  return await t.run(async (ctx) => {
    const t0 = agoraIso()
    await ctx.db.insert('settings', { ...CONFIG_PADRAO, whatsapp_loja: '21900000000', frete_preco_teste: true, updated_at: t0 })
    const cat = await ctx.db.insert('categories', { nome: 'Cat', slug: 'cat', icone: 'sparkles', ordem: 1, ativo: true, created_at: t0 })
    const produto = await ctx.db.insert('products', {
      category_id: cat, nome: 'Produto Teste', slug: 'produto-teste', descricao: '', preco_venda: o.preco ?? 100, estoque: o.estoque ?? 10,
      ativo: true, destaque: false, ordem: 1, cor: '#000000', estoque_minimo: 0,
      ...(o.atacado ? { qtd_atacado: o.atacado.qtd, preco_atacado: o.atacado.preco } : {}),
      created_at: t0, updated_at: t0,
    })
    return { cat, produto }
  })
}

/** Cria um membro da equipe (com usuário de login) e devolve um cliente de teste "logado" como ele. */
export async function equipe(t: Banco, role: 'admin' | 'vendedor', nome = role === 'admin' ? 'Ana ADM' : 'Bruno Vendedor') {
  const { userId, perfil } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { criado_em: agoraIso() })
    const perfil = await ctx.db.insert('profiles', { user_id: userId, nome, role, ativo: true, vende: role === 'vendedor', ausente: false, created_at: agoraIso() })
    return { userId, perfil }
  })
  return { perfil, como: t.withIdentity({ subject: `${userId}|sessao-de-teste` }) }
}

/** Pedido de visitante (canal público) com 1 produto. */
export const pedidoPublico = (produto: string, extra: Record<string, unknown> = {}, cliente: Record<string, unknown> = {}) => ({
  items: [{ product_id: produto, qtd: 1 }],
  cliente: { nome: 'Maria da Silva', telefone: '21999990001', cep: '20040020', logradouro: 'Rua A', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ', numero: '10', ...cliente },
  forma_pagamento: 'pix' as const,
  canal: 'site',
  ...extra,
})
