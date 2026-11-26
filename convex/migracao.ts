/**
 * Migração da v1 (Supabase) → Convex. TEMPORÁRIO: apagar depois da virada (junto com a tabela migracao_bruto e a rota).
 *
 * 1) O banco do Supabase envia cada tabela (pg_net) para POST /migracao/receber, protegido por senha (hash em MIGRACAO_HASH).
 *    As linhas ficam cruas em `migracao_bruto`.
 * 2) `importarTudo` converte tabela por tabela, na ordem das dependências, ligando os ids antigos (legado_id) aos novos.
 * 3) `conferir` compara as contagens recebidas com as importadas.
 * Pode rodar de novo: cada tabela é esvaziada antes de importar (só para uso antes da virada).
 */
import { ConvexError, v } from 'convex/values'
import { internalAction, internalMutation, internalQuery, type MutationCtx } from './_generated/server'
import { internal } from './_generated/api'
import type { Id, TableNames } from './_generated/dataModel'
import { criarConta } from './equipe'

type Linha = Record<string, any>
const iso = (x: unknown) => (x == null || x === '' ? null : new Date(String(x)).toISOString())
const isoReq = (x: unknown) => iso(x) ?? new Date().toISOString()
const num = (x: unknown) => (x == null || x === '' ? null : Number(x))
const txt = (x: unknown) => (x == null ? null : String(x))
const dia = (x: unknown) => (x == null ? null : String(x).slice(0, 10))

// ───────────── recebimento ─────────────

export const receber = internalMutation({
  args: { tabela: v.string(), linhas: v.any() },
  handler: async (ctx, a) => {
    for (const r of await ctx.db.query('migracao_bruto').withIndex('por_tabela', (q) => q.eq('tabela', a.tabela)).collect()) await ctx.db.delete(r._id)
    await ctx.db.insert('migracao_bruto', { tabela: a.tabela, linhas: a.linhas ?? [], recebido_em: new Date().toISOString() })
    return Array.isArray(a.linhas) ? a.linhas.length : 0
  },
})

async function bruto(ctx: MutationCtx, tabela: string): Promise<Linha[]> {
  return ((await ctx.db.query('migracao_bruto').withIndex('por_tabela', (q) => q.eq('tabela', tabela)).first())?.linhas ?? []) as Linha[]
}

// ───────────── mapa de ids antigos → novos ─────────────

type ComLegado = 'profiles' | 'categories' | 'products' | 'customers' | 'orders' | 'shipping_centers' | 'arremate_padroes' | 'arremate_dinamicas' | 'arremate_itens' | 'arremate_folhas'
function mapa(ctx: MutationCtx) {
  const cache = new Map<string, string | null>()
  return async <T extends ComLegado>(tabela: T, legado: unknown): Promise<Id<T> | null> => {
    if (legado == null || legado === '') return null
    const k = `${tabela}:${legado}`
    if (!cache.has(k)) {
      const d = await ctx.db.query(tabela as ComLegado).withIndex('por_legado' as any, (q: any) => q.eq('legado_id', String(legado))).first()
      cache.set(k, d?._id ?? null)
    }
    return cache.get(k) as Id<T> | null
  }
}

async function esvaziar(ctx: MutationCtx, tabela: TableNames) {
  for (const d of await ctx.db.query(tabela).collect()) await ctx.db.delete(d._id)
}

// ───────────── conversão por tabela ─────────────

const ORDEM = ['profiles', 'categories', 'shipping_centers', 'settings', 'products', 'product_costs', 'product_images', 'customers', 'orders',
  'order_items', 'order_status_history', 'order_links', 'stock_movements', 'sales_goals', 'business_closures', 'audit_log', 'notifications_outbox',
  'push_subscriptions', 'cep_geocache', 'shipping_errors', 'rifinha', 'rifinha_numeros', 'rifinha_expiradas', 'sorteio_participantes',
  'arremate_padroes', 'arremate_dinamicas', 'arremate_itens', 'arremate_folhas', 'arremate_vendas'] as const

function senhaAleatoria() {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(12))).map((b) => letras[b % letras.length]).join('') + '#7'
}

export const importarTabela = internalMutation({
  args: { tabela: v.string() },
  handler: async (ctx, a): Promise<{ tabela: string; recebidas: number; importadas: number; extra?: unknown }> => {
    const id = mapa(ctx)
    const t = a.tabela
    let linhas: Linha[] = []
    let n = 0
    const extra: Record<string, string> = {}

    switch (t) {
      case 'profiles': {
        linhas = await bruto(ctx, 'profiles')
        for (const p of linhas) {
          if (await id('profiles', p.id)) { n++; continue }   // já importado (contas não são apagadas ao repetir)
          const senha = senhaAleatoria()
          const pid = await criarConta(ctx, { email: p.email ?? `sem-email-${p.id}@elevva.local`, senha, nome: p.nome, whatsapp: p.whatsapp ?? null,
            role: p.role === 'admin' ? 'admin' : 'vendedor', legado_id: p.id })
          await ctx.db.patch(pid, { ativo: !!p.ativo && !p.removido_em, removido_em: iso(p.removido_em), vende: !!p.vende, ausente: !!p.ausente,
            ausente_desde: iso(p.ausente_desde), avatar_url: p.avatar_url ?? null, created_at: isoReq(p.created_at) })
          extra[p.email ?? p.nome] = senha
          n++
        }
        break
      }
      case 'categories': {
        await esvaziar(ctx, 'categories'); linhas = await bruto(ctx, t)
        for (const c of linhas) { await ctx.db.insert('categories', { nome: c.nome, slug: c.slug, icone: c.icone ?? 'tag', ordem: num(c.ordem) ?? 0, ativo: !!c.ativo, created_at: isoReq(c.created_at), legado_id: c.id }); n++ }
        break
      }
      case 'shipping_centers': {
        await esvaziar(ctx, 'shipping_centers'); linhas = await bruto(ctx, t)
        for (const c of linhas) {
          await ctx.db.insert('shipping_centers', { nome: c.nome, cep: String(c.cep ?? ''), logradouro: txt(c.logradouro), numero: txt(c.numero), complemento: txt(c.complemento),
            bairro: txt(c.bairro), cidade: txt(c.cidade), uf: txt(c.uf), lat: num(c.lat), lng: num(c.lng), geocodificado_em: iso(c.geocodificado_em), geocode_fonte: txt(c.geocode_fonte),
            ativo: !!c.ativo, ordem: num(c.ordem) ?? 0, responsavel_id: await id('profiles', c.responsavel_id), substituta_id: await id('profiles', c.substituta_id),
            raio_motoboy_km: num(c.raio_motoboy_km) ?? 40, jadlog_painel: !!c.jadlog_painel, created_at: isoReq(c.created_at), updated_at: isoReq(c.updated_at), legado_id: c.id })
          n++
        }
        break
      }
      case 'settings': {
        await esvaziar(ctx, 'settings'); linhas = await bruto(ctx, t)
        const s = linhas[0]
        if (s) {
          await ctx.db.insert('settings', { nome_loja: s.nome_loja ?? 'Elevva Pharma Shop', whatsapp_loja: s.whatsapp_loja ?? '', origem_cep: s.origem_cep ?? '',
            origem_cidade: s.origem_cidade ?? '', origem_uf: s.origem_uf ?? '', origem_lat: num(s.origem_lat), origem_lng: num(s.origem_lng),
            raio_motoboy_km: num(s.raio_motoboy_km) ?? 40, reserva_horas: num(s.reserva_horas) ?? 4, max_parcelas: num(s.max_parcelas) ?? 12, conteudo: s.conteudo ?? {},
            resumo_diario_hora: num(s.resumo_diario_hora) ?? 21, resumo_enviado_em: dia(s.resumo_enviado_em), fator_rota: num(s.fator_rota) ?? 1.3,
            cotacao_cache_min: num(s.cotacao_cache_min) ?? 10, frete_provedor: s.frete_provedor ?? 'superfrete', frete_simular_falha: s.frete_simular_falha ?? 'nenhuma',
            frete_preco_teste: !!s.frete_preco_teste, horario_comercial: s.horario_comercial ?? null, centro_padrao_id: await id('shipping_centers', s.centro_padrao_id),
            push_fora_horario: s.push_fora_horario !== false, mensagem_contato: s.mensagem_contato ?? '', lembrete_assumir_min: num(s.lembrete_assumir_min) ?? 15,
            pacote_peso_g: num(s.pacote_peso_g) ?? 300, pacote_altura_cm: num(s.pacote_altura_cm) ?? 9, pacote_largura_cm: num(s.pacote_largura_cm) ?? 8,
            pacote_comprimento_cm: num(s.pacote_comprimento_cm) ?? 13, updated_at: isoReq(s.updated_at) })
          n = 1
        }
        break
      }
      case 'products': {
        await esvaziar(ctx, 'products'); linhas = await bruto(ctx, t)
        for (const p of linhas) {
          await ctx.db.insert('products', { category_id: await id('categories', p.category_id), nome: p.nome, slug: p.slug, descricao: p.descricao ?? '',
            preco_venda: Number(p.preco_venda), estoque: Number(p.estoque ?? 0), ativo: !!p.ativo, destaque: !!p.destaque, ordem: num(p.ordem) ?? 0, cor: p.cor ?? '#7c3aed',
            peso_g: num(p.peso_g), altura_cm: num(p.altura_cm), largura_cm: num(p.largura_cm), comprimento_cm: num(p.comprimento_cm), estoque_minimo: num(p.estoque_minimo) ?? 0,
            qtd_atacado: num(p.qtd_atacado), preco_atacado: num(p.preco_atacado), apresentacao: txt(p.apresentacao),
            created_at: isoReq(p.created_at), updated_at: isoReq(p.updated_at), legado_id: p.id })
          n++
        }
        break
      }
      case 'product_costs': {
        await esvaziar(ctx, 'product_costs'); linhas = await bruto(ctx, t)
        for (const c of linhas) { const pid = await id('products', c.product_id); if (pid) { await ctx.db.insert('product_costs', { product_id: pid, custo: Number(c.custo), updated_at: isoReq(c.updated_at) }); n++ } }
        break
      }
      case 'product_images': {
        await esvaziar(ctx, 'product_images'); linhas = await bruto(ctx, t)
        // a URL continua a do Supabase até as fotos serem copiadas para o storage do Convex (migracao:copiarFotos)
        for (const f of linhas) { const pid = await id('products', f.product_id); if (pid) { await ctx.db.insert('product_images', { product_id: pid, url: f.url, storage_path: txt(f.storage_path), ordem: num(f.ordem) ?? 0, legado_id: f.id }); n++ } }
        break
      }
      case 'customers': {
        await esvaziar(ctx, 'customers'); linhas = await bruto(ctx, t)
        for (const c of linhas) {
          await ctx.db.insert('customers', { telefone: String(c.telefone), nome: c.nome, documento: txt(c.documento), cep: txt(c.cep), logradouro: txt(c.logradouro), numero: txt(c.numero),
            complemento: txt(c.complemento), bairro: txt(c.bairro), cidade: txt(c.cidade), uf: txt(c.uf), referencia: txt(c.referencia),
            created_at: isoReq(c.created_at), updated_at: isoReq(c.updated_at), legado_id: c.id })
          n++
        }
        break
      }
      case 'orders': {
        await esvaziar(ctx, 'orders'); linhas = await bruto(ctx, t)
        for (const o of linhas) {
          await ctx.db.insert('orders', {
            codigo: o.codigo, customer_id: await id('customers', o.customer_id), cliente_nome: o.cliente_nome, cliente_telefone: String(o.cliente_telefone), cliente_documento: txt(o.cliente_documento),
            endereco: o.endereco ?? null, seller_id: await id('profiles', o.seller_id), canal: o.canal, link_token: txt(o.link_token), status: o.status, forma_pagamento: o.forma_pagamento,
            parcelas: num(o.parcelas) ?? 1, subtotal: Number(o.subtotal), desconto_pct: Number(o.desconto_pct ?? 0), desconto_por: await id('profiles', o.desconto_por), desconto_em: iso(o.desconto_em),
            total: Number(o.total), entrega: o.entrega, distancia_km: num(o.distancia_km), frete_sedex_valor: num(o.frete_sedex_valor), frete_sedex_servico: txt(o.frete_sedex_servico),
            frete_sedex_prazo_dias: num(o.frete_sedex_prazo_dias), frete_provedor: txt(o.frete_provedor), frete_combinado_valor: num(o.frete_combinado_valor), frete_combinado_meio: txt(o.frete_combinado_meio),
            frete_cotacao_id: null, frete_cotacao: o.frete_cotacao ?? null, frete_pendente: !!o.frete_pendente, frete_pendente_motivo: txt(o.frete_pendente_motivo),
            frete_centro_valor: num(o.frete_centro_valor), frete_diferenca: num(o.frete_diferenca), envio_centro_id: await id('shipping_centers', o.envio_centro_id), envio_centro_nome: txt(o.envio_centro_nome),
            reservado_ate: iso(o.reservado_ate), aviso_expiracao_em: iso(o.aviso_expiracao_em), pago_valor: num(o.pago_valor), pago_forma: o.pago_forma ?? null, pago_por: await id('profiles', o.pago_por),
            pago_em: iso(o.pago_em), pago_produtos: num(o.pago_produtos), pago_frete: num(o.pago_frete), responsavel_id: await id('profiles', o.responsavel_id), atribuicao_motivo: txt(o.atribuicao_motivo),
            atribuido_em: iso(o.atribuido_em), atribuido_por: await id('profiles', o.atribuido_por), assumido_em: iso(o.assumido_em), lembrete_assumir_em: iso(o.lembrete_assumir_em),
            primeiro_contato_em: iso(o.primeiro_contato_em), primeiro_contato_por: await id('profiles', o.primeiro_contato_por), rastreio: txt(o.rastreio), envio_liberado_em: iso(o.envio_liberado_em),
            envio_liberado_por: await id('profiles', o.envio_liberado_por), etiqueta_id: txt(o.etiqueta_id), etiqueta_status: txt(o.etiqueta_status), etiqueta_servico: txt(o.etiqueta_servico),
            etiqueta_valor: num(o.etiqueta_valor), etiqueta_gerada_em: iso(o.etiqueta_gerada_em), etiqueta_gerada_por: await id('profiles', o.etiqueta_gerada_por), etiqueta_erro: txt(o.etiqueta_erro),
            observacao: txt(o.observacao), created_at: isoReq(o.created_at), updated_at: isoReq(o.updated_at), legado_id: o.id,
          })
          n++
        }
        break
      }
      case 'order_items': {
        await esvaziar(ctx, 'order_items'); linhas = await bruto(ctx, t)
        for (const i of linhas) {
          const oid = await id('orders', i.order_id)
          if (oid) { await ctx.db.insert('order_items', { order_id: oid, product_id: await id('products', i.product_id), nome: i.nome, qtd: Number(i.qtd), preco_unit: Number(i.preco_unit), custo_unit: num(i.custo_unit) }); n++ }
        }
        break
      }
      case 'order_status_history': {
        await esvaziar(ctx, 'order_status_history'); linhas = await bruto(ctx, t)
        for (const h of linhas) {
          const oid = await id('orders', h.order_id)
          if (oid) { await ctx.db.insert('order_status_history', { order_id: oid, de: h.de ?? null, para: h.para, user_id: await id('profiles', h.user_id), nota: txt(h.nota), created_at: isoReq(h.created_at) }); n++ }
        }
        break
      }
      case 'order_links': {
        await esvaziar(ctx, 'order_links'); linhas = await bruto(ctx, t)
        for (const l of linhas) {
          const sid = await id('profiles', l.seller_id)
          if (!sid) continue
          const itens = Array.isArray(l.itens_prefill) ? await Promise.all(l.itens_prefill.map(async (x: Linha) => ({ product_id: String((await id('products', x.product_id)) ?? x.product_id), qtd: Number(x.qtd) }))) : null
          await ctx.db.insert('order_links', { token: l.token, seller_id: sid, itens_prefill: itens, forma_pagamento_prefill: l.forma_pagamento_prefill ?? null, parcelas_prefill: num(l.parcelas_prefill),
            expira_em: isoReq(l.expira_em), usado_em: iso(l.usado_em), order_id: await id('orders', l.order_id), created_at: isoReq(l.created_at) })
          n++
        }
        break
      }
      case 'stock_movements': {
        await esvaziar(ctx, 'stock_movements'); linhas = await bruto(ctx, t)
        for (const s of linhas) {
          const pid = await id('products', s.product_id)
          if (pid) { await ctx.db.insert('stock_movements', { product_id: pid, delta: Number(s.delta), motivo: s.motivo, custo_unitario: num(s.custo_unitario), order_id: await id('orders', s.order_id),
            user_id: await id('profiles', s.user_id), center_id: await id('shipping_centers', s.center_id), created_at: isoReq(s.created_at) }); n++ }
        }
        break
      }
      case 'sales_goals': {
        await esvaziar(ctx, 'sales_goals'); linhas = await bruto(ctx, t)
        for (const g of linhas) { await ctx.db.insert('sales_goals', { seller_id: await id('profiles', g.seller_id), periodo: g.periodo, metrica: g.metrica ?? 'faturamento', inicio: dia(g.inicio)!,
          valor_meta: Number(g.valor_meta), ativo: g.ativo !== false, notificada_em: iso(g.notificada_em), created_at: isoReq(g.created_at) }); n++ }
        break
      }
      case 'business_closures': {
        await esvaziar(ctx, 'business_closures'); linhas = await bruto(ctx, t)
        for (const f of linhas) { await ctx.db.insert('business_closures', { dia: dia(f.dia)!, descricao: f.descricao ?? '', created_at: isoReq(f.created_at) }); n++ }
        break
      }
      case 'audit_log': {
        await esvaziar(ctx, 'audit_log'); linhas = await bruto(ctx, t)
        for (const x of linhas) { await ctx.db.insert('audit_log', { ator_id: await id('profiles', x.ator_id), ator_nome: txt(x.ator_nome), acao: x.acao, entidade: x.entidade, entidade_id: txt(x.entidade_id),
          antes: x.antes ?? null, depois: x.depois ?? null, created_at: isoReq(x.created_at) }); n++ }
        break
      }
      case 'notifications_outbox': {
        await esvaziar(ctx, 'notifications_outbox'); linhas = await bruto(ctx, t)
        // avisos antigos entram como já tratados (não disparam de novo no celular)
        for (const x of linhas) { await ctx.db.insert('notifications_outbox', { tipo: x.tipo, titulo: x.titulo, corpo: x.corpo, url: txt(x.url), payload: x.payload ?? null,
          destinatario_id: await id('profiles', x.destinatario_id), excluir_id: await id('profiles', x.excluir_id), urgente: !!x.urgente, enviar_apos: iso(x.enviar_apos),
          enviado_em: iso(x.enviado_em) ?? isoReq(x.created_at), erro: x.enviado_em ? txt(x.erro) : 'não enviado na v1 (migrado)', created_at: isoReq(x.created_at) }); n++ }
        break
      }
      case 'push_subscriptions': {
        await esvaziar(ctx, 'push_subscriptions'); linhas = await bruto(ctx, t)
        for (const s of linhas) { const uid = await id('profiles', s.user_id); if (uid) { await ctx.db.insert('push_subscriptions', { user_id: uid, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth,
          user_agent: txt(s.user_agent), created_at: isoReq(s.created_at) }); n++ } }
        break
      }
      case 'cep_geocache': {
        await esvaziar(ctx, 'cep_geocache'); linhas = await bruto(ctx, t)
        for (const g of linhas) { await ctx.db.insert('cep_geocache', { cep: String(g.cep), lat: Number(g.lat), lng: Number(g.lng), fonte: g.fonte ?? 'v1', created_at: isoReq(g.created_at) }); n++ }
        break
      }
      case 'shipping_errors': {
        await esvaziar(ctx, 'shipping_errors'); linhas = await bruto(ctx, t)
        for (const e of linhas) { await ctx.db.insert('shipping_errors', { etapa: e.etapa, cep: txt(e.cep), centro_id: await id('shipping_centers', e.centro_id), provedor: txt(e.provedor),
          mensagem: e.mensagem ?? '', detalhe: e.detalhe ?? null, order_id: await id('orders', e.order_id), created_at: isoReq(e.created_at) }); n++ }
        break
      }
      case 'rifinha': {
        await esvaziar(ctx, 'rifinha_config')
        const c = (await bruto(ctx, 'rifinha_config'))[0] ?? {}, p = (await bruto(ctx, 'rifinha_premios'))[0], r = (await bruto(ctx, 'rifinha_regras'))[0]
        linhas = [c]
        await ctx.db.insert('rifinha_config', { total: num(r?.total) ?? 40, premios: Array.isArray(p?.premios) && p.premios.length ? p.premios.map(String) : null,
          pix_tipo: txt(c.pix_tipo), pix_chave: txt(c.pix_chave), pix_recebedor: txt(c.pix_recebedor), pix_cidade: txt(c.pix_cidade), pix_banco: txt(c.pix_banco),
          contato_nome: txt(c.contato_nome), contato_whatsapp: txt(c.contato_whatsapp), updated_at: isoReq(c.updated_at) })
        n = 1
        break
      }
      case 'rifinha_numeros': {
        await esvaziar(ctx, 'rifinha_numeros'); linhas = await bruto(ctx, t)
        for (const x of linhas) { await ctx.db.insert('rifinha_numeros', { numero: Number(x.numero), nome: x.nome, telefone: String(x.telefone), pago: !!x.pago, created_at: isoReq(x.created_at), expira_em: iso(x.expira_em) }); n++ }
        break
      }
      case 'rifinha_expiradas': {
        await esvaziar(ctx, 'rifinha_expiradas'); linhas = await bruto(ctx, t)
        for (const x of linhas) { await ctx.db.insert('rifinha_expiradas', { numero: Number(x.numero), nome: x.nome, telefone: String(x.telefone), reservado_em: isoReq(x.reservado_em), expirou_em: isoReq(x.expirou_em) }); n++ }
        break
      }
      case 'sorteio_participantes': {
        await esvaziar(ctx, 'sorteio_participantes'); linhas = await bruto(ctx, t)
        for (const x of linhas) { await ctx.db.insert('sorteio_participantes', { nome: x.nome, telefone: String(x.telefone), created_at: isoReq(x.created_at) }); n++ }
        break
      }
      case 'arremate_padroes': {
        await esvaziar(ctx, 'arremate_padroes'); linhas = await bruto(ctx, t)
        for (const x of linhas) { await ctx.db.insert('arremate_padroes', { nome: x.nome, descricao: x.descricao ?? '', instrucoes: x.instrucoes ?? '', ativo: x.ativo !== false, ordem: num(x.ordem) ?? 0, created_at: isoReq(x.created_at), legado_id: x.id }); n++ }
        break
      }
      case 'arremate_dinamicas': {
        await esvaziar(ctx, 'arremate_dinamicas'); linhas = await bruto(ctx, t)
        for (const x of linhas) { await ctx.db.insert('arremate_dinamicas', { data: dia(x.data)!, nome: x.nome, status: x.status ?? 'aberta', criado_por: await id('profiles', x.criado_por),
          padrao_id: await id('arremate_padroes', x.padrao_id), created_at: isoReq(x.created_at), legado_id: x.id }); n++ }
        break
      }
      case 'arremate_itens': {
        await esvaziar(ctx, 'arremate_itens'); linhas = await bruto(ctx, t)
        for (const x of linhas) { const did = await id('arremate_dinamicas', x.dinamica_id); if (did) { await ctx.db.insert('arremate_itens', { dinamica_id: did, product_id: await id('products', x.product_id),
          nome: x.nome, apelidos: x.apelidos ?? [], qtd_disponivel: Number(x.qtd_disponivel ?? 0), preco: Number(x.preco), ordem: num(x.ordem) ?? 0, created_at: isoReq(x.created_at), legado_id: x.id }); n++ } }
        break
      }
      case 'arremate_folhas': {
        await esvaziar(ctx, 'arremate_folhas'); linhas = await bruto(ctx, t)
        // (sem folhas na v1 no momento da migração; a foto da folha ficaria no storage antigo)
        for (const x of linhas) { const did = await id('arremate_dinamicas', x.dinamica_id); if (did) { await ctx.db.insert('arremate_folhas', { dinamica_id: did, origem: x.origem, foto_path: txt(x.foto_path),
          foto_tipo: txt(x.foto_tipo), foto_hash: txt(x.foto_hash), status: x.status, leitura: x.leitura ?? null, erro: txt(x.erro), modelo: txt(x.modelo), confirmada_em: iso(x.confirmada_em),
          confirmada_por: await id('profiles', x.confirmada_por), criado_por: await id('profiles', x.criado_por), created_at: isoReq(x.created_at), legado_id: x.id }); n++ } }
        break
      }
      case 'arremate_vendas': {
        await esvaziar(ctx, 'arremate_vendas'); linhas = await bruto(ctx, t)
        for (const x of linhas) { const did = await id('arremate_dinamicas', x.dinamica_id); if (did) { await ctx.db.insert('arremate_vendas', { dinamica_id: did, folha_id: await id('arremate_folhas', x.folha_id),
          item_id: await id('arremate_itens', x.item_id), product_id: await id('products', x.product_id), produto_nome: x.produto_nome ?? '', cliente: x.cliente, qtd: Number(x.qtd),
          preco_unit: Number(x.preco_unit), valor: Number(x.valor), linha_ref: x.linha_ref ?? '', data: dia(x.data)!, grupo: txt(x.grupo), obs: txt(x.obs),
          criado_por: await id('profiles', x.criado_por), created_at: isoReq(x.created_at) }); n++ } }
        break
      }
      default:
        throw new ConvexError('Tabela desconhecida: ' + t)
    }
    return { tabela: t, recebidas: linhas.length, importadas: n, ...(Object.keys(extra).length ? { extra } : {}) }
  },
})

/** Importa tudo na ordem das dependências e devolve o relatório (senhas novas da equipe em `senhas`). */
export const importarTudo = internalAction({
  args: {},
  handler: async (ctx): Promise<{ relatorio: { tabela: string; recebidas: number; importadas: number }[]; senhas: Record<string, string> }> => {
    const relatorio = []
    let senhas: Record<string, string> = {}
    for (const t of ORDEM) {
      const r: { tabela: string; recebidas: number; importadas: number; extra?: unknown } = await ctx.runMutation(internal.migracao.importarTabela, { tabela: t })
      if (r.extra) senhas = r.extra as Record<string, string>
      relatorio.push({ tabela: r.tabela, recebidas: r.recebidas, importadas: r.importadas })
    }
    return { relatorio, senhas }
  },
})

export const recebidas = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('migracao_bruto').collect()).map((r) => ({ tabela: r.tabela, linhas: Array.isArray(r.linhas) ? r.linhas.length : 0, em: r.recebido_em })),
})

// ───────────── fotos (quando o storage do Supabase voltar) ─────────────

export const fotosPendentes = internalQuery({
  args: {},
  handler: async (ctx) => {
    const fotos = (await ctx.db.query('product_images').collect()).filter((f) => !f.storage_id).map((f) => ({ id: f._id as string, url: f.url, tipo: 'produto' as const }))
    const perfis = (await ctx.db.query('profiles').collect()).filter((p) => p.avatar_url && !p.avatar_storage).map((p) => ({ id: p._id as string, url: p.avatar_url!, tipo: 'perfil' as const }))
    return [...fotos, ...perfis]
  },
})
export const gravarFoto = internalMutation({
  args: { id: v.string(), tipo: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, a) => {
    const url = (await ctx.storage.getUrl(a.storageId))!
    if (a.tipo === 'produto') {
      const fid = ctx.db.normalizeId('product_images', a.id)
      if (fid) await ctx.db.patch(fid, { url, storage_id: a.storageId })
    } else {
      const pid = ctx.db.normalizeId('profiles', a.id)
      if (pid) await ctx.db.patch(pid, { avatar_url: url, avatar_storage: a.storageId })
    }
  },
})

/**
 * Imagens do storage da v1 que não estão em uso (fotos trocadas/apagadas no painel e um banner antigo).
 * São copiadas também, como cópia de segurança: ficam no storage do Convex e a lista fica em migracao_bruto ("fotos_extras").
 */
const SB = 'https://zhbjwllazdfnxwotaafz.supabase.co/storage/v1/object/public/product-images/'
const EXTRAS = [
  '57121d2e-a134-4b1e-90ef-d6d96349455f/1794852517741.jpeg', '57121d2e-a134-4b1e-90ef-d6d96349455f/1794852574985.jpeg',
  '60058bb4-dce1-4091-a6be-1fd1b30f283e/1794684374422.jpg', '964391a7-c0d1-475a-8bbc-a967fb7496d6/1794894754724.jpg',
  'bc084e73-99a0-49e1-8e39-480d36842107/1794688823624.jpg', 'ced79291-80cc-487f-91d2-24c0f86b075a/1794848036114.jpg',
  'site/1794628370366.jpeg',
].map((p) => SB + p)

/** URLs que falharam de vez (404/410: o arquivo não existe mais) — não são tentadas de novo. */
export const falhasDefinitivas = internalQuery({
  args: {},
  handler: async (ctx) => (((await ctx.db.query('migracao_bruto').withIndex('por_tabela', (q) => q.eq('tabela', 'fotos_falhas')).first())?.linhas ?? []) as string[]),
})
export const registrarFalhaDefinitiva = internalMutation({
  args: { url: v.string() },
  handler: async (ctx, a) => {
    const d = await ctx.db.query('migracao_bruto').withIndex('por_tabela', (q) => q.eq('tabela', 'fotos_falhas')).first()
    const linhas = [...new Set([...((d?.linhas ?? []) as string[]), a.url])]
    if (d) await ctx.db.patch(d._id, { linhas, recebido_em: new Date().toISOString() })
    else await ctx.db.insert('migracao_bruto', { tabela: 'fotos_falhas', linhas, recebido_em: new Date().toISOString() })
  },
})

export const extrasCopiados = internalQuery({
  args: {},
  handler: async (ctx) => {
    const d = await ctx.db.query('migracao_bruto').withIndex('por_tabela', (q) => q.eq('tabela', 'fotos_extras')).first()
    return ((d?.linhas ?? []) as { url: string; storageId: string }[])
  },
})
export const gravarExtra = internalMutation({
  args: { url: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, a) => {
    const d = await ctx.db.query('migracao_bruto').withIndex('por_tabela', (q) => q.eq('tabela', 'fotos_extras')).first()
    const linhas = [...((d?.linhas ?? []) as { url: string; storageId: string; arquivo?: string | null }[]).filter((x) => x.url !== a.url),
      { url: a.url, storageId: a.storageId, arquivo: await ctx.storage.getUrl(a.storageId) }]
    if (d) await ctx.db.patch(d._id, { linhas, recebido_em: new Date().toISOString() })
    else await ctx.db.insert('migracao_bruto', { tabela: 'fotos_extras', linhas, recebido_em: new Date().toISOString() })
  },
})

/**
 * Baixa cada imagem da URL antiga (Supabase) e guarda no storage do Convex: fotos de produtos e de perfil (voltam para o
 * lugar) e as imagens antigas sem uso (cópia de segurança). Roda sozinha de hora em hora (crons.ts) até copiar tudo;
 * enquanto o Supabase estiver bloqueado, só registra a falha e tenta de novo na hora seguinte.
 */
export const copiarFotos = internalAction({
  args: {},
  handler: async (ctx): Promise<{ copiadas: number; faltam: number; falhas: string[] }> => {
    const desistir: string[] = await ctx.runQuery(internal.migracao.falhasDefinitivas, {})
    const pend: { id: string; url: string; tipo: 'produto' | 'perfil' }[] = (await ctx.runQuery(internal.migracao.fotosPendentes, {}) as { id: string; url: string; tipo: 'produto' | 'perfil' }[])
      .filter((f) => !desistir.includes(f.url))
    const feitos: { url: string }[] = await ctx.runQuery(internal.migracao.extrasCopiados, {})
    const extras = EXTRAS.filter((u) => !feitos.some((x) => x.url === u) && !desistir.includes(u))
    if (!pend.length && !extras.length) return { copiadas: 0, faltam: 0, falhas: [] }
    let copiadas = 0
    const falhas: string[] = []
    const baixar = async (url: string) => {
      const r = await fetch(url)
      if (r.status === 404 || r.status === 410) await ctx.runMutation(internal.migracao.registrarFalhaDefinitiva, { url })
      if (!r.ok) throw new ConvexError(String(r.status))
      return await ctx.storage.store(await r.blob())
    }
    for (const f of pend) {
      try {
        await ctx.runMutation(internal.migracao.gravarFoto, { id: f.id, tipo: f.tipo, storageId: await baixar(f.url) })
        copiadas++
      } catch (e) {
        falhas.push(`${f.tipo} ${f.url.slice(-40)}: ${(e as Error).message}`)
        if ((e as Error).message === '402') break   // Supabase ainda bloqueado: tenta de novo na próxima hora
      }
    }
    if (!falhas.some((f) => f.endsWith(': 402'))) {
      for (const u of extras) {
        try { await ctx.runMutation(internal.migracao.gravarExtra, { url: u, storageId: await baixar(u) }); copiadas++ }
        catch (e) { falhas.push(`extra ${u.slice(-40)}: ${(e as Error).message}`) }
      }
    }
    const faltam = (pend.length + extras.length) - copiadas
    return { copiadas, faltam, falhas }
  },
})
