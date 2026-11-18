import type { SupabaseClient } from '@supabase/supabase-js'
import type { ArremateDetalhe, ArremateDinamica, ArremateFolha, ArremateItem, ArremateLeitura, ArremateLinha, ArrematePadrao, ArremateVenda, DashboardAcoes } from '../types'
import { prepareImage } from '../image'

/** Vendas de Arremate: só ADM. Nada vira venda antes de `confirmarFolha`. */
export interface ArrematesApi {
  /** Resumo do período para o dashboard */
  resumo(from: string, to: string): Promise<DashboardAcoes>
  listPadroes(): Promise<ArrematePadrao[]>
  listDinamicas(): Promise<ArremateDinamica[]>
  getDinamica(id: string): Promise<ArremateDetalhe>
  saveDinamica(d: Partial<ArremateDinamica> & { nome: string; data: string }): Promise<string>
  deleteDinamica(id: string): Promise<void>
  saveItem(i: Partial<ArremateItem> & { dinamica_id: string; nome: string; preco: number; qtd_disponivel: number }): Promise<void>
  deleteItem(id: string): Promise<void>
  /** Guarda a foto original e cria a folha (status "enviada"). Recusa a mesma foto duas vezes. */
  enviarFoto(dinamicaId: string, file: File): Promise<ArremateFolha>
  /** Folha sem foto, para digitar as linhas. */
  criarFolhaManual(dinamicaId: string): Promise<ArremateFolha>
  /** Lê a foto com o modelo de visão e devolve o rascunho (não salva vendas). */
  lerFolha(folha: ArremateFolha, file: File): Promise<ArremateLeitura>
  urlFoto(path: string): Promise<string | null>
  confirmarFolha(folhaId: string, linhas: ArremateLinha[]): Promise<{ linhas: number; total: number }>
  descartarFolha(folha: ArremateFolha): Promise<void>
  excluirVenda(id: string): Promise<void>
}

const n2 = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100

async function sha256(file: Blob) {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}
const toBase64 = (blob: Blob) => new Promise<string>((ok, err) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => err(new Error('Não consegui preparar a imagem.'))
  r.readAsDataURL(blob)
})
const ehHeic = (f: File) => /heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)

export function makeArrematesApi(sb: SupabaseClient, friendly: (m: string) => string): ArrematesApi {
  const must = <T,>(r: { data: T | null; error: any }): T => { if (r.error) throw new Error(friendly(r.error.message)); return r.data as T }
  const normItem = (i: any): ArremateItem => ({ ...i, preco: n2(i.preco), apelidos: i.apelidos ?? [] })
  const normVenda = (v: any): ArremateVenda => ({ ...v, preco_unit: n2(v.preco_unit), valor: n2(v.valor) })

  return {
    async resumo(from, to) {
      const r = must(await sb.rpc('dashboard_acoes', { p_from: from, p_to: to })) as any
      const num = (o: any, ...k: string[]) => { const c = { ...o }; for (const x of k) c[x] = Number(c[x] ?? 0); return c }
      return {
        ...num(r, 'total', 'itens', 'linhas', 'clientes', 'dinamicas'),
        por_dia: (r.por_dia ?? []).map((x: any) => num(x, 'total')),
        por_produto: (r.por_produto ?? []).map((x: any) => num(x, 'un', 'total')),
        por_grupo: (r.por_grupo ?? []).map((x: any) => num(x, 'total', 'itens', 'clientes')),
        top_clientes: (r.top_clientes ?? []).map((x: any) => num(x, 'total', 'itens')),
        por_dinamica: (r.por_dinamica ?? []).map((x: any) => num(x, 'total', 'itens')),
      }
    },
    async listPadroes() {
      return must(await sb.from('arremate_padroes').select('id,nome,descricao,ativo,ordem').eq('ativo', true).order('ordem')) as ArrematePadrao[]
    },
    async listDinamicas() {
      // o servidor devolve no máximo 1000 linhas por consulta: busca em páginas para os totais não ficarem menores que o real
      const vendas: any[] = []
      for (let de = 0; ; de += 1000) {
        const pag = must(await sb.from('arremate_vendas').select('dinamica_id,valor').order('id').range(de, de + 999)) as any[]
        vendas.push(...pag)
        if (pag.length < 1000) break
      }
      const ds = await sb.from('arremate_dinamicas').select('*').order('data', { ascending: false }).order('created_at', { ascending: false })
      return (must(ds) as any[]).map((d) => {
        const minhas = vendas.filter((v) => v.dinamica_id === d.id)
        return { ...d, linhas: minhas.length, total: n2(minhas.reduce((s, v) => s + Number(v.valor), 0)) }
      })
    },
    async getDinamica(id) {
      const [d, i, f, v] = await Promise.all([
        sb.from('arremate_dinamicas').select('*').eq('id', id).single(),
        sb.from('arremate_itens').select('*').eq('dinamica_id', id).order('ordem').order('created_at'),
        sb.from('arremate_folhas').select('*').eq('dinamica_id', id).order('created_at', { ascending: false }),
        sb.from('arremate_vendas').select('*').eq('dinamica_id', id).order('created_at'),
      ])
      return { dinamica: must(d) as any, itens: (must(i) as any[]).map(normItem), folhas: must(f) as any, vendas: (must(v) as any[]).map(normVenda) }
    },
    async saveDinamica(d) {
      const row = { nome: d.nome.trim(), data: d.data, status: d.status ?? 'aberta', ...(d.padrao_id !== undefined ? { padrao_id: d.padrao_id } : {}) }
      if (d.id) { must(await sb.from('arremate_dinamicas').update(row).eq('id', d.id)); return d.id }
      const { data: u } = await sb.auth.getUser()
      return (must(await sb.from('arremate_dinamicas').insert({ ...row, criado_por: u.user?.id }).select('id').single()) as any).id
    },
    async deleteDinamica(id) {
      const { error } = await sb.from('arremate_dinamicas').delete().eq('id', id)
      if (error) throw new Error(/foreign key|violates/i.test(error.message) ? 'Esta dinâmica tem vendas confirmadas. Exclua as vendas antes.' : friendly(error.message))
    },
    async saveItem(i) {
      const row = { dinamica_id: i.dinamica_id, product_id: i.product_id ?? null, nome: i.nome.trim(), apelidos: (i.apelidos ?? []).map((a) => a.trim()).filter(Boolean),
        qtd_disponivel: Math.max(0, Math.floor(i.qtd_disponivel)), preco: n2(i.preco), ordem: i.ordem ?? 0 }
      if (i.id) must(await sb.from('arremate_itens').update(row).eq('id', i.id))
      else must(await sb.from('arremate_itens').insert(row))
    },
    async deleteItem(id) {
      const { error } = await sb.from('arremate_itens').delete().eq('id', id)
      if (error) throw new Error(/foreign key|violates/i.test(error.message) ? 'Este item já tem vendas confirmadas e não pode ser excluído.' : friendly(error.message))
    },
    async enviarFoto(dinamicaId, file) {
      const hash = await sha256(file)
      const { data: existe } = await sb.from('arremate_folhas').select('id,dinamica_id').eq('foto_hash', hash).maybeSingle()
      if (existe) throw new Error('Esta foto já foi enviada antes. A mesma folha não pode ser registrada duas vezes.')
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${dinamicaId}/${hash}.${ext}`
      const tipo = file.type || (ehHeic(file) ? 'image/heic' : 'image/jpeg')
      const up = await sb.storage.from('arremates').upload(path, file, { contentType: tipo, upsert: false })
      if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(friendly(up.error.message))
      const { data: u } = await sb.auth.getUser()
      const { data, error } = await sb.from('arremate_folhas')
        .insert({ dinamica_id: dinamicaId, origem: 'foto', foto_path: path, foto_tipo: tipo, foto_hash: hash, criado_por: u.user?.id }).select('*').single()
      if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'Esta foto já foi enviada antes.' : friendly(error.message))
      return data as any
    },
    async criarFolhaManual(dinamicaId) {
      const { data: u } = await sb.auth.getUser()
      return must(await sb.from('arremate_folhas').insert({ dinamica_id: dinamicaId, origem: 'manual', status: 'lida', criado_por: u.user?.id }).select('*').single()) as any
    },
    async lerFolha(folha, file) {
      // o modelo lê JPEG/PNG/WebP: o celular converte (HEIC do iPhone vira JPEG aqui); a foto original já está guardada
      const img = await prepareImage(file, 2000, 0.9)
      if (!/^image\/(jpeg|png|webp)$/.test(img.type)) throw new Error('Este navegador não abre fotos HEIC. Envie a foto em JPG/PNG ou digite as linhas.')
      const { data, error } = await sb.functions.invoke('arremate-ler', { body: { folha_id: folha.id, media_type: img.type, imagem_base64: await toBase64(img) } })
      if (error) {
        let msg = 'Não consegui ler a folha. Digite as linhas.'
        try { msg = (await (error as any).context.json()).mensagem ?? msg } catch { /* noop */ }
        throw new Error(msg)
      }
      return data as ArremateLeitura
    },
    async urlFoto(path) {
      const { data } = await sb.storage.from('arremates').createSignedUrl(path, 600)
      return data?.signedUrl ?? null
    },
    async confirmarFolha(folhaId, linhas) {
      const payload = linhas.filter((l) => !l.ignorar).map((l) => ({
        ref: l.ref, item_id: l.livre ? null : l.item_id, cliente: l.cliente, qtd: l.qtd, grupo: l.grupo ?? '', obs: l.obs ?? '',
        valor: l.livre ? l.valor ?? null : null, produto_lido: l.livre ? l.produto_lido ?? '' : '',
      }))
      const r = must(await sb.rpc('arremate_confirmar', { p_folha: folhaId, p_linhas: payload })) as any
      return { linhas: Number(r.linhas), total: n2(r.total) }
    },
    async descartarFolha(folha) {
      if (folha.status === 'confirmada') throw new Error('Folha confirmada não pode ser descartada.')
      if (folha.foto_path) await sb.storage.from('arremates').remove([folha.foto_path])
      must(await sb.from('arremate_folhas').delete().eq('id', folha.id))
    },
    async excluirVenda(id) { must(await sb.rpc('arremate_excluir_venda', { p_venda: id })) },
  }
}

/** Modo demonstração: tudo em memória; a "leitura" da foto é simulada a partir dos itens cadastrados. */
export function makeArrematesDemo(): ArrematesApi {
  const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36)
  const ds: ArremateDinamica[] = [], its: ArremateItem[] = [], fs: ArremateFolha[] = [], vs: ArremateVenda[] = []
  const hashes = new Set<string>()
  const agora = () => new Date().toISOString()
  return {
    async resumo(from, to) {
      const v = vs.filter((x) => x.data >= from && x.data <= to)
      const soma = (a: ArremateVenda[]) => n2(a.reduce((s, x) => s + x.valor, 0))
      const by = <K extends string>(f: (x: ArremateVenda) => K) => { const m = new Map<K, ArremateVenda[]>(); for (const x of v) m.set(f(x), [...(m.get(f(x)) ?? []), x]); return [...m.entries()] }
      return {
        total: soma(v), itens: v.reduce((s, x) => s + x.qtd, 0), linhas: v.length,
        clientes: new Set(v.map((x) => x.cliente.toLowerCase())).size, dinamicas: new Set(v.map((x) => x.dinamica_id)).size,
        por_dia: by((x) => x.data).map(([dia, a]) => ({ dia, total: soma(a) })).sort((a, b) => a.dia.localeCompare(b.dia)),
        por_produto: by((x) => x.produto_nome).map(([produto, a]) => ({ produto, un: a.reduce((s, x) => s + x.qtd, 0), total: soma(a) })).sort((a, b) => b.total - a.total),
        por_grupo: by((x) => x.grupo || 'Sem lista').map(([grupo, a]) => ({ grupo, total: soma(a), itens: a.reduce((s, x) => s + x.qtd, 0), clientes: new Set(a.map((x) => x.cliente.toLowerCase())).size })).sort((a, b) => b.total - a.total),
        top_clientes: by((x) => x.cliente.toLowerCase()).map(([, a]) => ({ cliente: a[0].cliente, total: soma(a), itens: a.reduce((s, x) => s + x.qtd, 0) })).sort((a, b) => b.total - a.total).slice(0, 8),
        por_dinamica: by((x) => x.dinamica_id).map(([id, a]) => { const d = ds.find((y) => y.id === id)!; return { nome: d.nome, data: d.data, total: soma(a), itens: a.reduce((s, x) => s + x.qtd, 0) } }),
      }
    },
    listPadroes: async () => [
      { id: 'p1', nome: 'Padrão 1', descricao: 'Uma cliente por linha: "Nome - 1 ampola Produto + 1 Produto ✓"', ativo: true, ordem: 1 },
      { id: 'p2', nome: 'Padrão 2', descricao: 'Caderno em colunas com cabeçalho (ex.: RS | SP): "Nome 1 TZ - 2 TG"', ativo: true, ordem: 2 },
    ],
    async listDinamicas() {
      return ds.map((d) => { const m = vs.filter((v) => v.dinamica_id === d.id); return { ...d, linhas: m.length, total: n2(m.reduce((s, v) => s + v.valor, 0)) } })
        .sort((a, b) => b.data.localeCompare(a.data))
    },
    async getDinamica(id) {
      const d = ds.find((x) => x.id === id); if (!d) throw new Error('Dinâmica não encontrada')
      return { dinamica: { ...d }, itens: its.filter((i) => i.dinamica_id === id), folhas: fs.filter((f) => f.dinamica_id === id).reverse(), vendas: vs.filter((v) => v.dinamica_id === id) }
    },
    async saveDinamica(d) {
      if (d.id) { Object.assign(ds.find((x) => x.id === d.id)!, { nome: d.nome, data: d.data, status: d.status ?? 'aberta' }); return d.id }
      const id = uid(); ds.push({ id, nome: d.nome.trim(), data: d.data, status: 'aberta', created_at: agora() }); return id
    },
    async deleteDinamica(id) {
      if (vs.some((v) => v.dinamica_id === id)) throw new Error('Esta dinâmica tem vendas confirmadas. Exclua as vendas antes.')
      ds.splice(ds.findIndex((d) => d.id === id), 1)
    },
    async saveItem(i) {
      const row = { dinamica_id: i.dinamica_id, product_id: i.product_id ?? null, nome: i.nome.trim(), apelidos: (i.apelidos ?? []).map((a) => a.trim()).filter(Boolean), qtd_disponivel: i.qtd_disponivel, preco: n2(i.preco), ordem: i.ordem ?? 0 }
      if (i.id) Object.assign(its.find((x) => x.id === i.id)!, row); else its.push({ id: uid(), ...row })
    },
    async deleteItem(id) {
      if (vs.some((v) => v.item_id === id)) throw new Error('Este item já tem vendas confirmadas e não pode ser excluído.')
      its.splice(its.findIndex((i) => i.id === id), 1)
    },
    async enviarFoto(dinamicaId, file) {
      const h = await sha256(file)
      if (hashes.has(h)) throw new Error('Esta foto já foi enviada antes. A mesma folha não pode ser registrada duas vezes.')
      hashes.add(h)
      const f: ArremateFolha = { id: uid(), dinamica_id: dinamicaId, origem: 'foto', foto_path: null, status: 'enviada', leitura: null, erro: null, created_at: agora(), confirmada_em: null }
      fs.push(f); return f
    },
    async criarFolhaManual(dinamicaId) {
      const f: ArremateFolha = { id: uid(), dinamica_id: dinamicaId, origem: 'manual', foto_path: null, status: 'lida', leitura: null, erro: null, created_at: agora(), confirmada_em: null }
      fs.push(f); return f
    },
    async lerFolha(folha) {
      await new Promise((r) => setTimeout(r, 700))
      const meus = its.filter((i) => i.dinamica_id === folha.dinamica_id)
      const nomes = ['Maria Souza', 'João Pedro', 'Ana Lima', 'Carla']
      const linhas: ArremateLinha[] = meus.slice(0, 3).map((it, k) => ({ ref: `L${k + 1}`, cliente: nomes[k], produto_lido: it.apelidos[0] ?? it.nome, qtd: k === 1 ? 2 : 1, item_id: it.id, confianca: k === 2 ? 'baixa' : 'alta', grupo: k < 2 ? 'RS' : 'SP', obs: k === 2 ? 'sedex' : '' }))
      linhas.push({ ref: `L${linhas.length + 1}`, cliente: nomes[3], produto_lido: 'TZ Gold', qtd: 1, item_id: null, confianca: 'baixa', marcada: false })
      linhas.push({ ref: `L${linhas.length + 1}`, cliente: 'Thalia', produto_lido: meus[0]?.nome ?? 'Produto', qtd: 1, item_id: meus[0]?.id ?? null, confianca: 'media', marcada: false, riscada: true, ignorar: true })
      const r = { legivel: true, observacao: 'Leitura simulada (modo demonstração).', linhas }
      Object.assign(fs.find((f) => f.id === folha.id)!, { status: 'lida', leitura: r }); return r
    },
    urlFoto: async () => null,
    async confirmarFolha(folhaId, linhas) {
      const f = fs.find((x) => x.id === folhaId)!; if (f.status === 'confirmada') throw new Error('Esta folha já foi confirmada.')
      const d = ds.find((x) => x.id === f.dinamica_id)!
      let total = 0, n = 0
      for (const l of linhas.filter((x) => !x.ignorar)) {
        if (vs.some((v) => v.id === `${f.id}:${l.ref}`)) throw new Error('Esta linha já foi salva antes (duplicidade).')
        const base = { id: `${f.id}:${l.ref}`, dinamica_id: d.id, folha_id: f.id, cliente: l.cliente.trim(), qtd: l.qtd, data: d.data, grupo: l.grupo || null, obs: l.obs || null, created_at: agora() }
        let valor: number
        if (l.livre) {
          valor = n2(l.valor ?? 0); if (!(valor > 0)) throw new Error(`Informe o valor da linha de ${l.cliente} (sem produto)`)
          vs.push({ ...base, item_id: null, produto_nome: l.produto_lido?.trim() || 'Sem produto', preco_unit: n2(valor / l.qtd), valor })
        } else {
          const it = its.find((i) => i.id === l.item_id && i.dinamica_id === d.id); if (!it) throw new Error(`Produto não escolhido na linha de ${l.cliente}`)
          valor = n2(it.preco * l.qtd)
          vs.push({ ...base, item_id: it.id, produto_nome: it.nome, preco_unit: it.preco, valor })
        }
        total += valor; n++
      }
      Object.assign(f, { status: 'confirmada', confirmada_em: agora() })
      return { linhas: n, total: n2(total) }
    },
    async descartarFolha(folha) { fs.splice(fs.findIndex((f) => f.id === folha.id), 1) },
    async excluirVenda(id) { vs.splice(vs.findIndex((v) => v.id === id), 1) },
  }
}
