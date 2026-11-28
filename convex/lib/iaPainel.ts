/**
 * Área IA, fase 4: o resto do painel pelo chat.
 *   Leitura: metas, caixa do dia, configurações, centros de envio, feriados.
 *   Escrita (só prévia): status/rastreio/desconto/reserva de pedido, metas, configurações básicas, feriados e centros.
 * Toda escrita vira uma ação { tipo: 'mutacao', ref, args } e roda por uma das mutations do painel da lista MUTACOES
 * (nunca outra), com as validações, permissões e o Histórico de sempre.
 */
import { ConvexError } from 'convex/values'
import type { FunctionReference } from 'convex/server'
import { api } from '../_generated/api'
import { TRANSICOES } from '../pedidos'
import { brl, fone, type Pendente } from './ia'
import { ROTULO_STATUS } from './regras'

/** Únicas mutations que a fase 4 pode chamar. */
type Ref = 'pedidos.definirStatus' | 'pedidos.informarRastreio' | 'pedidos.aplicarDesconto' | 'pedidos.estenderReserva' | 'relatorios.salvarMeta'
  | 'relatorios.excluirMeta' | 'admin.salvarConfiguracoes' | 'admin.salvarFechamento' | 'admin.excluirFechamento' | 'admin.salvarCentro'
export const MUTACOES: Record<Ref, FunctionReference<'mutation'>> = {
  'pedidos.definirStatus': api.pedidos.definirStatus,
  'pedidos.informarRastreio': api.pedidos.informarRastreio,
  'pedidos.aplicarDesconto': api.pedidos.aplicarDesconto,
  'pedidos.estenderReserva': api.pedidos.estenderReserva,
  'relatorios.salvarMeta': api.relatorios.salvarMeta,
  'relatorios.excluirMeta': api.relatorios.excluirMeta,
  'admin.salvarConfiguracoes': api.admin.salvarConfiguracoes,
  'admin.salvarFechamento': api.admin.salvarFechamento,
  'admin.excluirFechamento': api.admin.excluirFechamento,
  'admin.salvarCentro': api.admin.salvarCentro,
}

const sem = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const sn = (b: unknown) => (b ? 'sim' : 'não')
const rotulo = (st: string) => ROTULO_STATUS[st] ?? st
const DIA = /^\d{4}-\d{2}-\d{2}$/
const diaBR = (d: string) => d.split('-').reverse().join('/')

/** Configurações que a IA pode mudar (as sensíveis, como provedor de frete, horário e conteúdo, ficam só na tela). */
const CONFIG: Record<string, { rotulo: string; tipo: 'texto' | 'numero' | 'bool'; fmt?: (v: any) => string }> = {
  nome_loja: { rotulo: 'Nome da loja', tipo: 'texto' },
  whatsapp_loja: { rotulo: 'WhatsApp da loja', tipo: 'texto', fmt: (v) => fone(String(v)) },
  mensagem_contato: { rotulo: 'Mensagem de contato', tipo: 'texto' },
  reserva_horas: { rotulo: 'Reserva (horas)', tipo: 'numero' },
  max_parcelas: { rotulo: 'Máximo de parcelas', tipo: 'numero' },
  raio_motoboy_km: { rotulo: 'Raio do motoboy (km)', tipo: 'numero' },
  lembrete_assumir_min: { rotulo: 'Lembrete para assumir (min)', tipo: 'numero' },
  resumo_diario_hora: { rotulo: 'Hora do resumo diário', tipo: 'numero', fmt: (v) => `${v}h` },
  push_fora_horario: { rotulo: 'Avisos fora do horário', tipo: 'bool', fmt: sn },
  pacote_peso_g: { rotulo: 'Pacote padrão: peso (g)', tipo: 'numero' },
  pacote_altura_cm: { rotulo: 'Pacote padrão: altura (cm)', tipo: 'numero' },
  pacote_largura_cm: { rotulo: 'Pacote padrão: largura (cm)', tipo: 'numero' },
  pacote_comprimento_cm: { rotulo: 'Pacote padrão: comprimento (cm)', tipo: 'numero' },
}

const pedidoRef = { pedido: { type: 'STRING', description: 'Código ou id do pedido' } }

export const FERRAMENTAS_PAINEL = [
  { name: 'ver_metas', description: 'Metas de venda com progresso (realizado e %). Por padrão só as do período atual.',
    parameters: { type: 'OBJECT', properties: { todas: { type: 'BOOLEAN', description: 'true = inclui metas passadas e futuras' } } } },
  { name: 'caixa_do_dia', description: 'Caixa de um dia (AAAA-MM-DD): pagamentos confirmados por vendedor e forma.',
    parameters: { type: 'OBJECT', properties: { dia: { type: 'STRING' } }, required: ['dia'] } },
  { name: 'ver_configuracoes', description: 'Configurações da loja que podem ser alteradas pelo chat, com os valores atuais.', parameters: { type: 'OBJECT', properties: {} } },
  { name: 'listar_centros', description: 'Centros de envio (id, nome, ativo, raio do motoboy, Jadlog no painel, responsável).', parameters: { type: 'OBJECT', properties: {} } },
  { name: 'listar_feriados', description: 'Dias em que a loja não abre (feriados/fechamentos).', parameters: { type: 'OBJECT', properties: {} } },
  {
    name: 'mudar_status_pedido',
    description: 'PREPARA (não executa) a mudança de status de um pedido. Mudanças permitidas: recebido→aguardando_pagamento; em_atendimento→aguardando_pagamento; em_entrega/enviado→entregue; quase todos→cancelado (o estoque volta). Para "pago" use confirmar_pagamento.',
    parameters: { type: 'OBJECT', properties: { ...pedidoRef,
      status: { type: 'STRING', enum: ['aguardando_pagamento', 'entregue', 'cancelado'] }, nota: { type: 'STRING', description: 'Motivo (opcional)' } }, required: ['pedido', 'status'] },
  },
  { name: 'informar_rastreio', description: 'PREPARA o código de rastreio de um pedido.',
    parameters: { type: 'OBJECT', properties: { ...pedidoRef, rastreio: { type: 'STRING' } }, required: ['pedido', 'rastreio'] } },
  { name: 'aplicar_desconto', description: 'PREPARA desconto em % sobre os produtos de um pedido ainda não pago (0 remove o desconto).',
    parameters: { type: 'OBJECT', properties: { ...pedidoRef, pct: { type: 'NUMBER' } }, required: ['pedido', 'pct'] } },
  { name: 'estender_reserva', description: 'PREPARA mais horas (úteis) de reserva para um pedido em aberto (0,5 a 48).',
    parameters: { type: 'OBJECT', properties: { ...pedidoRef, horas: { type: 'NUMBER' } }, required: ['pedido', 'horas'] } },
  {
    name: 'salvar_meta',
    description: 'PREPARA a criação (sem meta_id) ou edição (com meta_id) de uma meta de vendas.',
    parameters: { type: 'OBJECT', properties: {
      meta_id: { type: 'STRING' },
      vendedor_id: { type: 'STRING', description: 'Vazio = meta da loja (geral). Ids em listar_equipe.' },
      periodo: { type: 'STRING', enum: ['dia', 'semana', 'mes'] }, metrica: { type: 'STRING', enum: ['faturamento', 'quantidade'] },
      inicio: { type: 'STRING', description: 'AAAA-MM-DD (para mês, o dia 1)' }, valor_meta: { type: 'NUMBER' }, ativo: { type: 'BOOLEAN' },
    } },
  },
  { name: 'desativar_meta', description: 'PREPARA a desativação de uma meta.', parameters: { type: 'OBJECT', properties: { meta_id: { type: 'STRING' } }, required: ['meta_id'] } },
  {
    name: 'alterar_configuracoes',
    description: 'PREPARA a mudança de configurações da loja. Só os campos listados; envie apenas os que mudam.',
    parameters: { type: 'OBJECT', properties: Object.fromEntries(Object.entries(CONFIG).map(([k, c]) =>
      [k, { type: c.tipo === 'texto' ? 'STRING' : c.tipo === 'bool' ? 'BOOLEAN' : 'NUMBER', description: c.rotulo }])) },
  },
  { name: 'salvar_feriado', description: 'PREPARA um dia em que a loja não abre (AAAA-MM-DD), ou muda a descrição de um já cadastrado.',
    parameters: { type: 'OBJECT', properties: { dia: { type: 'STRING' }, descricao: { type: 'STRING' } }, required: ['dia', 'descricao'] } },
  { name: 'remover_feriado', description: 'PREPARA a remoção de um feriado/fechamento.',
    parameters: { type: 'OBJECT', properties: { dia: { type: 'STRING' } }, required: ['dia'] } },
  {
    name: 'editar_centro',
    description: 'PREPARA ajustes num centro de envio existente: ativar/desativar, raio do motoboy, Jadlog no painel, ordem, responsável e substituta (precisam ser ADM).',
    parameters: { type: 'OBJECT', properties: {
      centro_id: { type: 'STRING' }, ativo: { type: 'BOOLEAN' }, raio_motoboy_km: { type: 'NUMBER' }, jadlog_painel: { type: 'BOOLEAN' }, ordem: { type: 'NUMBER' },
      responsavel_id: { type: 'STRING' }, substituta_id: { type: 'STRING' },
    }, required: ['centro_id'] },
  },
]

export const LEITURAS_PAINEL = new Set(['ver_metas', 'caixa_do_dia', 'ver_configuracoes', 'listar_centros', 'listar_feriados'])

export async function lerPainel(ctx: any, nome: string, a: any): Promise<unknown> {
  switch (nome) {
    case 'ver_metas': {
      const ms: any[] = await ctx.runQuery(api.relatorios.progressoMetas, { soAtuais: !a.todas, agora: Date.now() })
      return ms.map((m) => ({ id: m.id, vendedor: m.vendedor, periodo: m.periodo, metrica: m.metrica, inicio: m.inicio, fim: m.fim, meta: m.valor_meta, realizado: m.realizado, pct: m.pct }))
    }
    case 'caixa_do_dia': {
      if (!DIA.test(String(a.dia))) return { erro: 'Data inválida (AAAA-MM-DD)' }
      const linhas: any[] = await ctx.runQuery(api.relatorios.caixa, { dia: a.dia })
      return { linhas: linhas.map((l) => ({ vendedor: l.vendedor, forma: l.forma, pagamentos: l.pagamentos, recebido: l.valor_recebido, frete: l.frete_repasse, confirmado_por: l.confirmado_por })),
        total: Math.round(linhas.reduce((s, l) => s + (l.valor_recebido ?? 0), 0) * 100) / 100 }
    }
    case 'ver_configuracoes': {
      const s: any = await ctx.runQuery(api.loja.configuracoes, {})
      return Object.fromEntries(Object.keys(CONFIG).map((k) => [k, s[k] ?? null]))
    }
    case 'listar_centros': {
      const cs: any[] = await ctx.runQuery(api.admin.centros, {})
      const eq: any[] = await ctx.runQuery(api.equipe.listar, {})
      const nome = (id: string | null) => eq.find((p) => p.id === id)?.nome ?? null
      return cs.map((c) => ({ id: c.id, nome: c.nome, cidade: c.cidade, uf: c.uf, ativo: c.ativo, ordem: c.ordem, raio_motoboy_km: c.raio_motoboy_km,
        jadlog_painel: c.jadlog_painel, responsavel: nome(c.responsavel_id), substituta: nome(c.substituta_id) }))
    }
    case 'listar_feriados': return await ctx.runQuery(api.admin.fechamentos, {})
  }
  return { erro: 'Ferramenta desconhecida' }
}

type Linha = { rotulo: string; antes: string; depois: string }
/** Uma prévia = uma chamada de mutation; as demais linhas só mostram o que muda. */
function propor(pend: Pendente[], titulo: string, linhas: Linha[], ref: Ref, args: unknown, pedido?: { id: string; status: string }) {
  const acao = { tipo: 'mutacao', ref, args, ...(pedido ? { pedido } : {}) }
  pend.push({ titulo, itens: linhas.map((l, i) => ({ ...l, acao: i === 0 ? acao : { tipo: 'nada' } })) })
  return { prévia_criada: true, mudancas: linhas.map((l) => `${l.rotulo}: ${l.antes ? l.antes + ' → ' : ''}${l.depois}`) }
}

async function acharPedido(ctx: any, ref: unknown) {
  const todos: any[] = await ctx.runQuery(api.pedidos.listar, {})
  const r = sem(ref).replace(/^#/, '')
  return todos.find((x) => x.id === ref || sem(x.codigo) === r) ?? null
}

export async function prepararPainel(ctx: any, nome: string, a: any, pend: Pendente[]): Promise<unknown> {
  switch (nome) {
    case 'mudar_status_pedido': {
      const o = await acharPedido(ctx, a.pedido)
      if (!o) return { erro: 'Pedido não encontrado; use buscar_pedidos' }
      if (!(TRANSICOES[o.status] ?? []).includes(a.status)) {
        return { erro: `Não dá para ir de "${rotulo(o.status)}" para "${rotulo(a.status)}". Permitido: ${(TRANSICOES[o.status] ?? []).map(rotulo).join(', ') || 'nenhuma mudança'}` }
      }
      const linhas: Linha[] = [
        { rotulo: 'Pedido', antes: '', depois: `#${o.codigo} · ${o.cliente_nome} · ${brl(o.total)}` },
        { rotulo: 'Situação', antes: rotulo(o.status), depois: rotulo(a.status) },
        ...(a.status === 'cancelado' ? [{ rotulo: 'Estoque volta', antes: '', depois: (o.order_items ?? []).map((i: any) => `${i.qtd}× ${i.nome}`).join(', ') || '—' }] : []),
        ...(o.pago_em && a.status === 'cancelado' ? [{ rotulo: '⚠ Pedido já pago', antes: '', depois: `${brl(o.pago_valor)} sai do caixa e das metas` }] : []),
        ...(a.nota ? [{ rotulo: 'Motivo', antes: '', depois: String(a.nota).slice(0, 200) }] : []),
      ]
      return propor(pend, `${a.status === 'cancelado' ? 'Cancelar' : 'Mudar situação do'} pedido #${o.codigo}`, linhas, 'pedidos.definirStatus',
        { id: o.id, status: a.status, nota: a.nota ? String(a.nota).slice(0, 500) : null }, { id: o.id, status: o.status })
    }
    case 'informar_rastreio': {
      const o = await acharPedido(ctx, a.pedido)
      if (!o) return { erro: 'Pedido não encontrado' }
      const r = String(a.rastreio ?? '').trim().toUpperCase()
      if (!r) return { erro: 'Informe o código de rastreio' }
      return propor(pend, `Rastreio do pedido #${o.codigo}`, [
        { rotulo: 'Pedido', antes: '', depois: `#${o.codigo} · ${o.cliente_nome}` }, { rotulo: 'Rastreio', antes: o.rastreio ?? '—', depois: r },
      ], 'pedidos.informarRastreio', { id: o.id, rastreio: r })
    }
    case 'aplicar_desconto': {
      const o = await acharPedido(ctx, a.pedido)
      if (!o) return { erro: 'Pedido não encontrado' }
      const pct = Number(a.pct)
      if (!(pct >= 0 && pct <= 100)) return { erro: 'Percentual entre 0 e 100' }
      if (!['recebido', 'aguardando_pagamento'].includes(o.status)) return { erro: `Desconto só antes do pagamento (pedido está "${rotulo(o.status)}")` }
      const novo = Math.round((Math.round(o.subtotal * (1 - pct / 100) * 100) / 100 + (o.frete_sedex_valor ?? 0)) * 100) / 100
      return propor(pend, `Desconto no pedido #${o.codigo}`, [
        { rotulo: 'Pedido', antes: '', depois: `#${o.codigo} · ${o.cliente_nome}` },
        { rotulo: 'Desconto', antes: `${o.desconto_pct ?? 0}%`, depois: `${pct}%` },
        { rotulo: 'Total', antes: brl(o.total), depois: brl(novo) },
      ], 'pedidos.aplicarDesconto', { id: o.id, pct }, { id: o.id, status: o.status })
    }
    case 'estender_reserva': {
      const o = await acharPedido(ctx, a.pedido)
      if (!o) return { erro: 'Pedido não encontrado' }
      const h = Number(a.horas)
      if (!(h >= 0.5 && h <= 48)) return { erro: 'Informe entre 0,5 e 48 horas' }
      if (!['recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento'].includes(o.status)) return { erro: 'Só dá para estender reserva de pedido em aberto' }
      return propor(pend, `Estender reserva do pedido #${o.codigo}`, [
        { rotulo: 'Pedido', antes: '', depois: `#${o.codigo} · ${o.cliente_nome}` },
        { rotulo: 'Reserva até', antes: o.reservado_ate ? new Date(o.reservado_ate).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—', depois: `+${h} h úteis` },
      ], 'pedidos.estenderReserva', { id: o.id, horas: h }, { id: o.id, status: o.status })
    }
    case 'salvar_meta': {
      const metas: any[] = await ctx.runQuery(api.relatorios.progressoMetas, { soAtuais: false, agora: Date.now() })
      const atual = a.meta_id ? metas.find((m) => m.id === a.meta_id) : null
      if (a.meta_id && !atual) return { erro: 'Meta não encontrada; use ver_metas com todas=true' }
      const eq: any[] = await ctx.runQuery(api.equipe.listar, {})
      const vend = a.vendedor_id !== undefined ? (a.vendedor_id || null) : (atual?.seller_id ?? null)
      if (vend && !eq.some((p) => p.id === vend)) return { erro: 'Vendedor não encontrado; use listar_equipe' }
      const m = {
        seller_id: vend, periodo: a.periodo ?? atual?.periodo, metrica: a.metrica ?? atual?.metrica, inicio: a.inicio ?? atual?.inicio,
        valor_meta: a.valor_meta != null ? Number(a.valor_meta) : atual?.valor_meta, ativo: a.ativo ?? atual?.ativo ?? true,
      }
      if (!['dia', 'semana', 'mes'].includes(m.periodo) || !['faturamento', 'quantidade'].includes(m.metrica)) return { erro: 'Informe período (dia/semana/mes) e métrica (faturamento/quantidade)' }
      if (!DIA.test(String(m.inicio)) || !(m.valor_meta > 0)) return { erro: 'Informe o início (AAAA-MM-DD) e o valor da meta' }
      const quem = (id: string | null) => (id ? eq.find((p) => p.id === id)?.nome ?? '?' : 'Loja (geral)')
      const valor = (x: any) => (x.metrica === 'faturamento' ? brl(x.valor_meta) : `${x.valor_meta} itens`)
      const per: Record<string, string> = { dia: 'dia', semana: 'semana', mes: 'mês' }
      const linhas: Linha[] = [
        { rotulo: 'Quem', antes: atual ? quem(atual.seller_id) : '', depois: quem(m.seller_id) },
        { rotulo: 'Período', antes: atual ? `${per[atual.periodo]} desde ${diaBR(atual.inicio)}` : '', depois: `${per[m.periodo]} desde ${diaBR(m.inicio)}` },
        { rotulo: 'Meta', antes: atual ? valor(atual) : '', depois: valor(m) },
        ...(atual && atual.ativo !== m.ativo ? [{ rotulo: 'Ativa', antes: sn(atual.ativo), depois: sn(m.ativo) }] : []),
      ].filter((l) => !atual || l.antes !== l.depois)
      if (!linhas.length) return { erro: 'Nada mudaria' }
      return propor(pend, atual ? 'Editar meta' : 'Nova meta', linhas, 'relatorios.salvarMeta', { ...(atual ? { id: atual.id } : {}), ...m })
    }
    case 'desativar_meta': {
      const metas: any[] = await ctx.runQuery(api.relatorios.progressoMetas, { soAtuais: false, agora: Date.now() })
      const m = metas.find((x) => x.id === a.meta_id)
      if (!m) return { erro: 'Meta não encontrada' }
      return propor(pend, 'Desativar meta', [{ rotulo: `${m.vendedor} · ${m.metrica === 'faturamento' ? brl(m.valor_meta) : m.valor_meta + ' itens'}`, antes: 'ativa', depois: 'desativada' }],
        'relatorios.excluirMeta', { id: m.id })
    }
    case 'alterar_configuracoes': {
      const s: any = await ctx.runQuery(api.loja.configuracoes, {})
      const mud: Record<string, unknown> = {}
      const linhas: Linha[] = []
      for (const [k, c] of Object.entries(CONFIG)) {
        if (a[k] === undefined || a[k] === null) continue
        let val: unknown = a[k]
        if (c.tipo === 'numero') { val = Number(val); if (!Number.isFinite(val as number) || (val as number) < 0) return { erro: `Valor inválido em ${c.rotulo}` } }
        if (c.tipo === 'texto') { val = String(val).trim(); if (!val) return { erro: `${c.rotulo} não pode ficar vazio` } }
        if (k === 'whatsapp_loja') { val = String(val).replace(/\D/g, ''); if ((val as string).length < 10) return { erro: 'WhatsApp inválido' } }
        if (k === 'max_parcelas' && !((val as number) >= 1 && (val as number) <= 24 && Number.isInteger(val))) return { erro: 'Parcelas: número inteiro de 1 a 24' }
        if (k === 'resumo_diario_hora' && !((val as number) >= 0 && (val as number) <= 23)) return { erro: 'Hora entre 0 e 23' }
        if (val === s[k]) continue
        const f = c.fmt ?? ((x: unknown) => String(x ?? '—'))
        mud[k] = val
        linhas.push({ rotulo: c.rotulo, antes: s[k] == null ? '—' : f(s[k]), depois: f(val) })
      }
      if (!linhas.length) return { erro: 'Nada mudaria (ou o campo não pode ser mudado pelo chat)' }
      return propor(pend, 'Alterar configurações', linhas, 'admin.salvarConfiguracoes', { config: mud })
    }
    case 'salvar_feriado': {
      if (!DIA.test(String(a.dia))) return { erro: 'Data inválida (AAAA-MM-DD)' }
      const desc = String(a.descricao ?? '').trim().slice(0, 100)
      if (!desc) return { erro: 'Informe a descrição' }
      const fs: any[] = await ctx.runQuery(api.admin.fechamentos, {})
      const atual = fs.find((f) => f.dia === a.dia)
      return propor(pend, atual ? 'Editar feriado' : 'Novo feriado', [{ rotulo: diaBR(a.dia), antes: atual?.descricao ?? '', depois: `${desc} (loja fechada)` }],
        'admin.salvarFechamento', { dia: a.dia, descricao: desc })
    }
    case 'remover_feriado': {
      const fs: any[] = await ctx.runQuery(api.admin.fechamentos, {})
      const atual = fs.find((f) => f.dia === a.dia)
      if (!atual) return { erro: 'Esse dia não está cadastrado como feriado' }
      return propor(pend, 'Remover feriado', [{ rotulo: diaBR(a.dia), antes: atual.descricao, depois: 'loja abre normalmente' }], 'admin.excluirFechamento', { dia: a.dia })
    }
    case 'editar_centro': {
      const cs: any[] = await ctx.runQuery(api.admin.centros, {})
      const c = cs.find((x) => x.id === a.centro_id)
      if (!c) return { erro: 'Centro não encontrado; use listar_centros' }
      const eq: any[] = await ctx.runQuery(api.equipe.listar, {})
      const nome = (id: string | null) => (id ? eq.find((p) => p.id === id)?.nome ?? '?' : '—')
      const mud: Record<string, unknown> = {}
      const linhas: Linha[] = []
      const campo = (k: string, r: string, f: (v: any) => string) => {
        if (a[k] === undefined || a[k] === (c[k] ?? null)) return
        mud[k] = a[k]; linhas.push({ rotulo: r, antes: f(c[k] ?? null), depois: f(a[k]) })
      }
      for (const k of ['responsavel_id', 'substituta_id']) {
        if (a[k] && eq.find((p) => p.id === a[k])?.role !== 'admin') return { erro: 'Responsável e substituta precisam ser ADM (listar_equipe)' }
      }
      if (a.raio_motoboy_km !== undefined && !(Number(a.raio_motoboy_km) >= 0 && Number(a.raio_motoboy_km) <= 200)) return { erro: 'Raio entre 0 e 200 km' }
      campo('ativo', 'Ativo', sn); campo('raio_motoboy_km', 'Raio do motoboy', (v) => `${v} km`); campo('jadlog_painel', 'Jadlog no painel', sn)
      campo('ordem', 'Ordem', String); campo('responsavel_id', 'Responsável', nome); campo('substituta_id', 'Substituta', nome)
      if (!linhas.length) return { erro: 'Nada mudaria' }
      return propor(pend, `Centro de envio "${c.nome}"`, linhas, 'admin.salvarCentro', { centro: { id: c.id, ...mud } })
    }
  }
  return { erro: 'Ferramenta desconhecida' }
}

export const ESCRITAS_PAINEL = new Set(FERRAMENTAS_PAINEL.map((f) => f.name).filter((n) => !LEITURAS_PAINEL.has(n)))

/** Confirmação: confere que o pedido não mudou desde a prévia e chama a mutation da lista. */
export async function executarPainel(ctx: any, a: { ref: string; args: any; pedido?: { id: string; status: string } }) {
  const ref = MUTACOES[a.ref as Ref]
  if (!ref) throw new ConvexError('Ação desconhecida')
  if (a.pedido) {
    const o: any = await ctx.runQuery(api.pedidos.obter, { id: a.pedido.id })
    if (o.status !== a.pedido.status) throw new ConvexError(`O pedido mudou desde a prévia (agora: ${rotulo(o.status)})`)
  }
  await ctx.runMutation(ref, a.args)
}
