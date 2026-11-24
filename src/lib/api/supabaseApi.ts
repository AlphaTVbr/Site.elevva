import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Api } from './types'
import { prepareImage } from '../image'
import { makeArrematesApi } from './arremates'
import { makeSorteioApi } from './sorteio'
import { makeRifinhaApi } from './rifinha'
import type { Category, Order, Product, Profile, Settings } from '../types'

const PRODUCT_COLS =
  'id,category_id,nome,slug,descricao,apresentacao,preco_venda,qtd_atacado,preco_atacado,estoque,estoque_minimo,ativo,destaque,ordem,cor,peso_g,altura_cm,largura_cm,comprimento_cm,images:product_images(id,url,storage_path,ordem)'

function must<T>(r: { data: T | null; error: any }): T {
  if (r.error) throw new Error(friendly(r.error.message))
  return r.data as T
}
/** Traduz mensagens técnicas (Supabase/Auth/rede) para português. */
const PT: [RegExp, string][] = [
  [/Invalid login credentials/i, 'E-mail ou senha inválidos'],
  [/Email not confirmed/i, 'E-mail ainda não confirmado'],
  [/already (been )?registered|already exists/i, 'Este e-mail já está cadastrado'],
  [/User is banned|banned/i, 'Usuário desativado. Fale com o ADM'],
  [/Password should be at least (\d+)/i, 'A senha precisa ter pelo menos $1 caracteres'],
  [/weak password|Password is too weak/i, 'Senha muito fraca. Use letras, números e símbolos'],
  [/Unable to validate email address|invalid format/i, 'E-mail inválido'],
  [/rate limit|too many requests/i, 'Muitas tentativas. Aguarde um minuto e tente de novo'],
  [/JWT expired|session.*(expired|missing)|Auth session missing/i, 'Sua sessão expirou. Entre novamente'],
  [/Failed to fetch|NetworkError|Load failed/i, 'Sem conexão com o servidor. Verifique a internet'],
  [/permission denied|row-level security/i, 'Sem permissão para esta ação'],
  [/payload too large|exceeded the maximum allowed size/i, 'Arquivo muito grande (máx. 5 MB)'],
  [/mime type .* not supported|invalid mime/i, 'Formato de imagem não aceito. Use JPG, PNG ou WebP'],
  [/duplicate key value.*slug/i, 'Já existe um item com esse nome'],
  [/violates foreign key constraint/i, 'Não é possível excluir: este item está em uso'],
]
function friendly(msg: string) {
  // serviço do banco suspenso (limite do plano / cobrança): o cliente não precisa ver o texto técnico em inglês
  if (/restricted due to|exceed_\w*quota|upgrade their plan|spend cap/i.test(msg)) return 'O site está em manutenção rápida. Tente de novo em alguns minutos.'
  if (msg.includes('ESTOQUE_INSUFICIENTE')) return msg.replace('ESTOQUE_INSUFICIENTE:', 'Estoque insuficiente:')
  for (const [re, pt] of PT) {
    const m = msg.match(re)
    if (m) return pt.replace('$1', m[1] ?? '')
  }
  return msg
}
const num = (v: any) => (v === null || v === undefined ? v : Number(v))

function normProduct(p: any): Product {
  return {
    ...p,
    preco_venda: Number(p.preco_venda),
    preco_atacado: num(p.preco_atacado),
    images: (p.images ?? []).sort((a: any, b: any) => a.ordem - b.ordem),
  }
}
function normOrder(o: any): Order {
  return {
    ...o,
    subtotal: Number(o.subtotal), total: Number(o.total), desconto_pct: Number(o.desconto_pct),
    pago_valor: num(o.pago_valor), frete_sedex_valor: num(o.frete_sedex_valor),
    frete_combinado_valor: num(o.frete_combinado_valor), distancia_km: num(o.distancia_km),
    pago_produtos: num(o.pago_produtos), pago_frete: num(o.pago_frete),
    frete_centro_valor: num(o.frete_centro_valor), frete_diferenca: num(o.frete_diferenca),
    order_items: (o.order_items ?? []).map((i: any) => ({ ...i, preco_unit: Number(i.preco_unit), custo_unit: num(i.custo_unit) })),
    order_status_history: (o.order_status_history ?? []).sort((a: any, b: any) => a.created_at.localeCompare(b.created_at)),
  }
}

export function createSupabaseApi(url: string, key: string): Api {
  const sb: SupabaseClient = createClient(url, key)

  async function fn(name: string, body: Record<string, unknown>) {
    const { data, error } = await sb.functions.invoke(name, { body })
    if (error) {
      let msg = error.message
      try { msg = (await (error as any).context.json()).error ?? msg } catch { /* noop */ }
      throw new Error(friendly(msg))
    }
    if (data?.error) throw new Error(friendly(data.error))
    return data
  }

  return {
    mode: 'supabase',
    arremates: makeArrematesApi(sb, friendly),
    sorteio: makeSorteioApi(sb, friendly),
    rifinha: makeRifinhaApi(sb, friendly),

    async getSettings() {
      // visitante só lê as colunas públicas (origem/frete/rotinas internas ficam só para a equipe)
      const logado = !!(await sb.auth.getSession()).data.session
      const cols = logado ? '*' : 'id,nome_loja,whatsapp_loja,horario_comercial,max_parcelas,reserva_horas,raio_motoboy_km,conteudo,mensagem_contato,updated_at'
      const s = must(await sb.from('settings').select(cols).eq('id', 1).single()) as any
      return { ...s, raio_motoboy_km: Number(s.raio_motoboy_km), reserva_horas: Number(s.reserva_horas), fator_rota: Number(s.fator_rota ?? 1.3) } as Settings
    },
    async listCategories(includeInactive) {
      let q = sb.from('categories').select('*').order('ordem')
      if (!includeInactive) q = q.eq('ativo', true)
      return must(await q) as Category[]
    },
    async listProducts(includeInactive) {
      let q = sb.from('products').select(PRODUCT_COLS).order('ordem')
      if (!includeInactive) q = q.eq('ativo', true)
      const rows = (must(await q) as any[]).map(normProduct)
      if (includeInactive) {
        const { data: costs } = await sb.from('product_costs').select('product_id,custo')
        for (const c of costs ?? []) {
          const p = rows.find((r) => r.id === c.product_id)
          if (p) p.custo = Number(c.custo)
        }
      }
      return rows
    },
    async listReservations() {
      return (must(await sb.rpc('catalog_reservations')) as any[]).map((r) => ({ ...r, qtd: Number(r.qtd) }))
    },
    async listPublicSellers() {
      return must(await sb.rpc('public_sellers')) as any
    },
    async lookupCustomer(telefone) {
      return must(await sb.rpc('lookup_customer', { p_telefone: telefone })) as any
    },
    async getOrderLink(token) {
      return must(await sb.rpc('get_order_link', { p_token: token })) as any
    },
    async createOrder(input) {
      return must(await sb.rpc('create_order', { p: input })) as any
    },
    async quoteShipping(cep, items) {
      const fallback = (motivo: string) => ({ quote_id: null, modalidade: 'a_combinar' as const, motivo, centro: null, distancia_km: null, sedex: null })
      try {
        const { data, error } = await sb.functions.invoke('shipping-quote', { body: { cep, items } })
        if (error) {
          let body: any = null
          try { body = await (error as any).context.json() } catch { /* noop */ }
          if (body?.erro === 'cep_invalido') return { ...fallback(body.mensagem), modalidade: 'invalido', mensagem: body.mensagem }
          return fallback('Falha ao consultar o frete')
        }
        return { ...data, distancia_km: num(data?.distancia_km), sedex: data?.sedex ? { ...data.sedex, valor: Number(data.sedex.valor), prazo_dias: Number(data.sedex.prazo_dias) } : null }
      } catch {
        return fallback('Falha ao consultar o frete')
      }
    },
    async etiqueta(acao: any, orderId: string, extra?: any) {
      const { data, error } = await sb.functions.invoke('etiqueta', { body: { action: acao, order_id: orderId, ...(extra ?? {}) } })
      if (error) {
        let body: any = null
        try { body = await (error as any).context.json() } catch { /* noop */ }
        throw new Error(body?.mensagem ?? 'Não foi possível falar com o SuperFrete agora. Tente de novo.')
      }
      return data as any
    },
    async quoteShippingOptions(cep, items, opts) {
      const vazio = (erro: string) => ({ quote_id: null, opcoes: [], motoboy: null, erros: [{ centro: 'todos', erro }] })
      try {
        const { data, error } = await sb.functions.invoke('shipping-quote', { body: { action: 'options', cep, items, ...(opts ?? {}) } })
        if (error) {
          let body: any = null
          try { body = await (error as any).context.json() } catch { /* noop */ }
          if (body?.erro === 'cep_invalido') return { ...vazio(body.mensagem), invalido: body.mensagem }
          return vazio(body?.mensagem ?? 'Falha ao consultar o frete')
        }
        return {
          quote_id: data.quote_id ?? null,
          opcoes: (data.opcoes ?? []).map((o: any) => ({ ...o, valor: Number(o.valor), prazo_dias: Number(o.prazo_dias), distancia_km: num(o.distancia_km) })),
          motoboy: data.motoboy ? { ...data.motoboy, distancia_km: Number(data.motoboy.distancia_km) } : null,
          erros: data.erros ?? [],
        }
      } catch {
        return vazio('Falha ao consultar o frete')
      }
    },

    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password })
      if (error) throw new Error(friendly(error.message))
    },
    async signOut() { await sb.auth.signOut() },
    async currentProfile() {
      const { data } = await sb.auth.getSession()
      if (!data.session) return null
      const { data: p } = await sb.from('profiles').select('*').eq('id', data.session.user.id).maybeSingle()
      if (!p || !p.ativo || p.removido_em) return null
      return p as Profile
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange(() => cb())
      return () => data.subscription.unsubscribe()
    },

    async listOrders() {
      const rows = must(await sb.from('orders')
        .select('*, order_items(*), order_status_history(*)')
        .order('created_at', { ascending: false }).limit(500)) as any[]
      return rows.map(normOrder)
    },
    async getOrder(id) {
      const row = must(await sb.from('orders').select('*, order_items(*), order_status_history(*)').eq('id', id).single()) as any
      return normOrder(row)
    },
    async registrarPedidoPainel(input, valor, forma, freteCombinado, freteMeio) {
      const r = must(await sb.rpc('registrar_pedido_painel', {
        p: input, p_valor: valor, p_forma: forma, p_frete_combinado: freteCombinado ?? null, p_frete_meio: freteMeio ?? null,
      })) as any
      return { ...r, total: Number(r.total), subtotal: Number(r.subtotal) }
    },
    async registrarMensagemRastreio(id) { must(await sb.rpc('registrar_mensagem_rastreio', { p_order: id })) },
    async setOrderStatus(id, status, nota) { must(await sb.rpc('set_order_status', { p_order: id, p_status: status, p_nota: nota ?? null })) },
    async confirmPayment(id, valor, forma) { must(await sb.rpc('confirm_payment', { p_order: id, p_valor: valor, p_forma: forma })) },
    async extendReservation(id, horas) { must(await sb.rpc('extend_reservation', { p_order: id, p_horas: horas })) },
    async setShippingRecord(id, valor, meio) { must(await sb.rpc('set_shipping_record', { p_order: id, p_valor: valor, p_meio: meio })) },
    async resolveShippingPending(id) { must(await sb.rpc('resolve_shipping_pending', { p_order: id })) },
    async assumeOrder(id) { must(await sb.rpc('assume_order', { p_order: id })) },
    async chooseCenter(id, centerId) {
      const r = must(await sb.rpc('choose_center', { p_order: id, p_center: centerId })) as any
      return { custo: num(r?.custo) ?? null, diferenca: num(r?.diferenca) ?? null }
    },
    async releaseShipment(id, rastreio) { must(await sb.rpc('release_shipment', { p_order: id, p_rastreio: rastreio })) },
    async setTracking(id, rastreio) { must(await sb.rpc('set_tracking', { p_order: id, p_rastreio: rastreio })) },
    async registerFirstContact(id) { must(await sb.rpc('register_first_contact', { p_order: id })) },
    async reassignOrder(id, userId, centerId, motivo) {
      must(await sb.rpc('reassign_order', { p_order: id, p_user: userId, p_center: centerId, p_motivo: motivo }))
    },
    async setAbsent(userId, ausente) { must(await sb.rpc('set_absent', { p_user: userId, p_ausente: ausente })) },
    async setMyAvatar(foto) {
      const { data } = await sb.auth.getUser()
      const uid = data.user?.id
      if (!uid) throw new Error('Sessão expirada. Entre de novo.')
      const bucket = sb.storage.from('avatars')
      const { data: antigas } = await bucket.list(uid)
      let url: string | null = null
      if (foto) {
        const path = `${uid}/${Date.now()}.jpg`
        must(await bucket.upload(path, foto, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }))
        url = bucket.getPublicUrl(path).data.publicUrl
      }
      must(await sb.rpc('set_avatar', { p_url: url }))
      if (antigas?.length) await bucket.remove(antigas.map((f) => `${uid}/${f.name}`))
      return url
    },
    async businessStatus() {
      const [a, b] = await Promise.all([sb.rpc('biz_is_open', {}), sb.rpc('biz_next_open', {})])
      return { aberto: !!a.data, proxima_abertura: (b.data as string) ?? new Date().toISOString() }
    },
    async createOrderLink(itens, forma, parcelas) {
      return must(await sb.rpc('create_order_link', { p_itens: itens, p_forma: forma, p_parcelas: parcelas })) as string
    },
    async listOrderLinks() {
      return must(await sb.from('order_links').select('*').order('created_at', { ascending: false }).limit(50)) as any
    },
    async listStaff() {
      return must(await sb.from('profiles').select('*').order('nome')) as Profile[]
    },
    subscribeOrders(cb) {
      const ch = sb.channel('orders-' + Math.random().toString(36).slice(2))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => cb())
        .subscribe()
      return () => { sb.removeChannel(ch) }
    },

    async applyDiscount(id, pct) { must(await sb.rpc('apply_discount', { p_order: id, p_pct: pct })) },
    async dashboard() {
      const d = must(await sb.rpc('dashboard_stats')) as any
      return { ...d, vendido_hoje: Number(d.vendido_hoje), recebido_hoje: Number(d.recebido_hoje), frete_hoje: Number(d.frete_hoje ?? 0),
        arremate_hoje: Number(d.arremate_hoje ?? 0), arremate_linhas_hoje: Number(d.arremate_linhas_hoje ?? 0), arremate_dinamicas_hoje: Number(d.arremate_dinamicas_hoje ?? 0) }
    },
    async saveProduct(p) {
      const { custo, images, id, ...rest } = p as any
      let pid = id as string | undefined
      if (pid) must(await sb.from('products').update(rest).eq('id', pid))
      else pid = (must(await sb.from('products').insert(rest).select('id').single()) as any).id
      if (custo !== undefined) must(await sb.from('product_costs').upsert({ product_id: pid, custo }))
      return pid!
    },
    async deleteProduct(id) {
      const { error } = await sb.from('products').delete().eq('id', id)
      if (error) must(await sb.from('products').update({ ativo: false }).eq('id', id)) // tem vendas: só desativa
    },
    async uploadProductImage(productId, original) {
      const file = await prepareImage(original)
      const ext = file.name.split('.').pop() || 'jpg'
      const path = `${productId}/${Date.now()}.${ext}`
      must(await sb.storage.from('product-images').upload(path, file, { cacheControl: '31536000', upsert: false }))
      const url = sb.storage.from('product-images').getPublicUrl(path).data.publicUrl
      const { count } = await sb.from('product_images').select('id', { count: 'exact', head: true }).eq('product_id', productId)
      must(await sb.from('product_images').insert({ product_id: productId, url, storage_path: path, ordem: count ?? 0 }))
    },
    async deleteProductImage(_productId, imageId) {
      const img = must(await sb.from('product_images').select('storage_path').eq('id', imageId).single()) as any
      if (img?.storage_path) await sb.storage.from('product-images').remove([img.storage_path])
      must(await sb.from('product_images').delete().eq('id', imageId))
    },
    async setProductOrder(items) {
      const res = await Promise.all(items.map((i) => sb.from('products').update({ ordem: i.ordem }).eq('id', i.id)))
      const erro = res.find((r) => r.error)
      if (erro) must(erro)
    },
    async saveCategory(c) {
      if (c.id) must(await sb.from('categories').update(c).eq('id', c.id))
      else must(await sb.from('categories').insert(c))
    },
    async deleteCategory(id) { must(await sb.from('categories').delete().eq('id', id)) },
    async createSeller(s) { await fn('admin-users', { action: 'create', ...s }) },
    async updateSeller(id, nome, whatsapp) { await fn('admin-users', { action: 'update', id, nome, whatsapp }) },
    async setSellerActive(id, ativo) { await fn('admin-users', { action: 'set_active', id, ativo }) },
    async removeSeller(id) { await fn('admin-users', { action: 'remove', id }) },
    async resetSellerPassword(id, password) { await fn('admin-users', { action: 'reset_password', id, password }) },
    async listAudit() {
      return must(await sb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(300)) as any
    },
    async saveSettings(s) { must(await sb.from('settings').update({ ...s, updated_at: new Date().toISOString() }).eq('id', 1)) },
    async listCenters() {
      return must(await sb.from('shipping_centers').select('*').order('ordem').order('nome')) as any
    },
    async saveCenter(c, recalcular) {
      const { id, geocodificado_em, geocode_fonte, ...rest } = c as any
      const row = { ...rest, cep: String(rest.cep ?? '').replace(/\D/g, ''), updated_at: new Date().toISOString() }
      let cid = id as string | undefined
      if (cid) must(await sb.from('shipping_centers').update(row).eq('id', cid))
      else cid = (must(await sb.from('shipping_centers').insert(row).select('id').single()) as any).id
      if (!recalcular) return { id: cid! }
      const { error } = await sb.functions.invoke('shipping-quote', { body: { action: 'geocode_center', center_id: cid } })
      if (error) {
        let msg = 'Não consegui calcular as coordenadas. Informe latitude e longitude manualmente.'
        try { msg = (await (error as any).context.json()).mensagem ?? msg } catch { /* noop */ }
        return { id: cid!, aviso: msg }
      }
      return { id: cid! }
    },
    async deleteCenter(id) {
      const { error } = await sb.from('shipping_centers').delete().eq('id', id)
      if (error) must(await sb.from('shipping_centers').update({ ativo: false }).eq('id', id)) // já tem pedidos: só desativa
    },
    async listShippingErrors() {
      return must(await sb.from('shipping_errors').select('*').order('created_at', { ascending: false }).limit(300)) as any
    },
    async clearShippingErrors() { must(await sb.from('shipping_errors').delete().gt('id', 0)) },
    async listClosures() { return must(await sb.from('business_closures').select('dia,descricao').order('dia')) as any },
    async saveClosure(c) { must(await sb.from('business_closures').upsert(c)) },
    async deleteClosure(dia) { must(await sb.from('business_closures').delete().eq('dia', dia)) },
    async setSellerFlag(userId, vende) { must(await sb.rpc('set_vende', { p_user: userId, p_vende: vende })) },
    async dashboardService(from, to) {
      const r = must(await sb.rpc('dashboard_service', { p_from: from, p_to: to })) as any
      return {
        ...r,
        por_centro: (r.por_centro ?? []).map((x: any) => ({ ...x, pedidos: Number(x.pedidos) })),
        por_modalidade: (r.por_modalidade ?? []).map((x: any) => ({ ...x, pedidos: Number(x.pedidos) })),
        primeiro_contato: (r.primeiro_contato ?? []).map((x: any) => ({ ...x, pedidos: Number(x.pedidos), media_min: num(x.media_min), sem_contato: Number(x.sem_contato) })),
        sem_responsavel: Number(r.sem_responsavel ?? 0), sem_rastreio: Number(r.sem_rastreio ?? 0), diferenca_frete: Number(r.diferenca_frete ?? 0),
      }
    },
    async reportSummary(from, to, sellerId) {
      const r = must(await sb.rpc('report_summary', { p_from: from, p_to: to, p_seller: sellerId ?? null })) as any
      return {
        pedidos: Number(r.pedidos), itens: Number(r.itens), faturamento: Number(r.faturamento),
        custo: num(r.custo), lucro: num(r.lucro),
        serie: (r.serie ?? []).map((s: any) => ({ dia: s.dia, faturamento: Number(s.faturamento), lucro: num(s.lucro) })),
      }
    },
    async reportProducts(from, to, sellerId) {
      const rows = must(await sb.rpc('report_products', { p_from: from, p_to: to, p_seller: sellerId ?? null })) as any[]
      return rows.map((r) => ({ ...r, qtd: Number(r.qtd), faturamento: Number(r.faturamento), custo: num(r.custo), lucro: num(r.lucro) }))
    },
    async reportSellers(from, to) {
      const rows = must(await sb.rpc('report_sellers', { p_from: from, p_to: to })) as any[]
      return rows.map((r) => ({
        ...r, pedidos: Number(r.pedidos), itens: Number(r.itens), faturamento: Number(r.faturamento), lucro: num(r.lucro),
        pedidos_site: Number(r.pedidos_site ?? 0), faturamento_site: Number(r.faturamento_site ?? 0),
        pedidos_outros: Number(r.pedidos_outros ?? 0), faturamento_outros: Number(r.faturamento_outros ?? 0),
      }))
    },
    async reportCash(day) {
      const rows = must(await sb.rpc('report_cash', { p_day: day })) as any[]
      return rows.map((r) => ({ ...r, pagamentos: Number(r.pagamentos), valor_recebido: Number(r.valor_recebido), frete_repasse: Number(r.frete_repasse ?? 0) }))
    },
    async goalsProgress(onlyCurrent = true) {
      const rows = must(await sb.rpc('goals_progress', { p_only_current: onlyCurrent })) as any[]
      return rows.map((r) => ({ ...r, valor_meta: Number(r.valor_meta), realizado: Number(r.realizado), pct: Number(r.pct ?? 0) }))
    },
    async saveGoal(g) {
      const { id, ...rest } = g
      if (id) must(await sb.from('sales_goals').update({ ...rest, notificada_em: null }).eq('id', id))
      else must(await sb.from('sales_goals').insert(rest))
    },
    async deleteGoal(id) { must(await sb.from('sales_goals').update({ ativo: false }).eq('id', id)) },
    async uploadSiteImage(original) {
      const file = await prepareImage(original, 2000)
      const ext = file.name.split('.').pop() || 'jpg'
      const path = `site/${Date.now()}.${ext}`
      must(await sb.storage.from('product-images').upload(path, file, { cacheControl: '31536000', upsert: false }))
      return sb.storage.from('product-images').getPublicUrl(path).data.publicUrl
    },
    async savePushSubscription(sub) {
      const { data } = await sb.auth.getUser()
      must(await sb.from('push_subscriptions').upsert({
        user_id: data.user!.id, endpoint: sub.endpoint, p256dh: sub.keys!.p256dh, auth: sub.keys!.auth,
        user_agent: navigator.userAgent,
      }, { onConflict: 'endpoint' }))
      // cada reinstalação do app cria uma assinatura nova: apaga as antigas deste aparelho (evita notificação repetida)
      await sb.from('push_subscriptions').delete()
        .eq('user_id', data.user!.id).eq('user_agent', navigator.userAgent).neq('endpoint', sub.endpoint!)
    },
  }
}
