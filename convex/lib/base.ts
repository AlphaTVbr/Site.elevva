import type { MutationCtx, QueryCtx } from '../_generated/server'
import { internal } from '../_generated/api'
import type { Doc, Id } from '../_generated/dataModel'
import type { Expediente } from './regras'

type Ctx = QueryCtx | MutationCtx

/** Valores iniciais das configurações (os mesmos da v1). A cópia dos dados substitui pelos reais. */
export const CONFIG_PADRAO: Omit<Doc<'settings'>, '_id' | '_creationTime'> = {
  nome_loja: 'Elevva Pharma Shop', whatsapp_loja: '', origem_cep: '', origem_cidade: '', origem_uf: '',
  origem_lat: null, origem_lng: null, raio_motoboy_km: 40, reserva_horas: 4, max_parcelas: 12, conteudo: {},
  resumo_diario_hora: 21, resumo_enviado_em: null, fator_rota: 1.3, cotacao_cache_min: 10, frete_provedor: 'superfrete',
  frete_simular_falha: 'nenhuma', frete_preco_teste: false,
  horario_comercial: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), { abre: '07:00', fecha: '21:00' }])),
  centro_padrao_id: null, push_fora_horario: true, mensagem_contato: '', lembrete_assumir_min: 15,
  pacote_peso_g: 300, pacote_altura_cm: 9, pacote_largura_cm: 8, pacote_comprimento_cm: 13, updated_at: new Date(0).toISOString(),
}

/** Configurações da loja (documento único). Sem documento ainda → valores padrão. */
export async function config(ctx: Ctx): Promise<Doc<'settings'>> {
  const s = await ctx.db.query('settings').first()
  return s ?? ({ _id: '' as Id<'settings'>, _creationTime: 0, ...CONFIG_PADRAO } as Doc<'settings'>)
}

export async function expediente(ctx: Ctx, s?: Doc<'settings'>): Promise<Expediente> {
  const cfg = s ?? (await config(ctx))
  const fechados = new Set((await ctx.db.query('business_closures').collect()).map((f) => f.dia))
  return { horario: cfg.horario_comercial, fechados }
}

/** Limite anti-abuso por janela de tempo. Devolve false quando passou do limite. */
export async function dentroDoLimite(ctx: MutationCtx, chave: string, limite: number, janelaSeg: number) {
  const janela = Math.floor(Date.now() / 1000 / janelaSeg) * janelaSeg
  const r = await ctx.db.query('rate_limits').withIndex('por_chave', (q) => q.eq('chave', chave).eq('janela', janela)).first()
  const n = (r?.n ?? 0) + 1
  if (r) await ctx.db.patch(r._id, { n })
  else await ctx.db.insert('rate_limits', { chave, janela, n })
  return n <= limite
}

/** Coloca um aviso (push) na fila. O envio é feito pelo agendador (convex/avisos.ts). */
export async function avisar(ctx: MutationCtx, a: {
  tipo: string; titulo: string; corpo: string; url?: string | null; payload?: unknown; urgente?: boolean
  destinatario_id?: Id<'profiles'> | null; excluir_id?: Id<'profiles'> | null; enviar_apos?: string | null
}) {
  await ctx.db.insert('notifications_outbox', {
    tipo: a.tipo, titulo: a.titulo, corpo: a.corpo, url: a.url ?? null, payload: a.payload ?? null, urgente: a.urgente ?? false,
    destinatario_id: a.destinatario_id ?? null, excluir_id: a.excluir_id ?? null, enviar_apos: a.enviar_apos ?? null,
    enviado_em: null, erro: null, created_at: new Date().toISOString(),
  })
  // envia logo (ou no horário marcado); o agendador de 1 minuto é só a reserva
  const espera = a.enviar_apos ? Math.max(0, Date.parse(a.enviar_apos) - Date.now()) : 0
  await ctx.scheduler.runAfter(espera, internal.avisos.enviar, {})
}

/**
 * Muda o estoque de um produto, registra o movimento e avisa quando cruza o mínimo (gatilho low_stock_alert da v1).
 * Todo ajuste de estoque passa por aqui.
 */
export async function moverEstoque(ctx: MutationCtx, p: Doc<'products'>, delta: number, m: {
  motivo: string; custo_unitario?: number | null; order_id?: Id<'orders'> | null; user_id?: Id<'profiles'> | null
}) {
  if (!delta) return
  const novo = p.estoque + delta
  await ctx.db.patch(p._id, { estoque: novo })
  await ctx.db.insert('stock_movements', {
    product_id: p._id, delta, motivo: m.motivo, custo_unitario: m.custo_unitario ?? null, order_id: m.order_id ?? null,
    user_id: m.user_id ?? null, center_id: null, created_at: new Date().toISOString(),
  })
  if (p.ativo && novo <= p.estoque_minimo && p.estoque > p.estoque_minimo) {
    await avisar(ctx, { tipo: 'estoque_baixo', titulo: `📦 Estoque baixo: ${p.nome}`, corpo: `Restam ${novo} (mínimo ${p.estoque_minimo})`,
      url: '/painel/produtos', payload: { product_id: p._id } })
  }
}

/** Devolve ao estoque os itens de um pedido (cancelamento / reserva expirada). */
export async function devolverEstoque(ctx: MutationCtx, orderId: Id<'orders'>, userId: Id<'profiles'> | null) {
  const itens = await ctx.db.query('order_items').withIndex('por_pedido', (q) => q.eq('order_id', orderId)).collect()
  for (const it of itens) {
    if (!it.product_id) continue
    const p = await ctx.db.get(it.product_id)
    if (p) await moverEstoque(ctx, p, it.qtd, { motivo: 'liberacao', order_id: orderId, user_id: userId })
  }
}
