/**
 * Regras de negócio puras (sem banco), traduzidas das funções SQL da v1:
 * telefone, carrinho, preço, dinheiro, fuso de São Paulo, horário comercial e distância. O ciclo do pedido fica em ./pedido.
 */
export const digitos = (t: unknown) => String(t ?? '').replace(/\D/g, '')
/** Texto para comparar: sem acento, minúsculo e sem espaços nas pontas. */
export const semAcento = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Telefone brasileiro só com dígitos, sem o 55 do país e sem o 0 da operadora. */
export function brPhone(p: unknown) {
  const d = digitos(p)
  if (/^55\d{10,11}$/.test(d)) return d.slice(2)
  if (/^0\d{10,11}$/.test(d)) return d.slice(1)
  return d
}

/** Telefone aceito num pedido (depois de tirar o 55 e o 0). */
export const telefoneValido = (t: unknown) => { const d = brPhone(t); return d.length >= 10 && d.length <= 13 }

/** Chave do carrinho para comparar com a cotação: "produto:qtd" ordenado por produto. */
export const chaveCarrinho = (itens: { product_id: string; qtd: number }[]) =>
  [...itens].sort((a, b) => (a.product_id < b.product_id ? -1 : a.product_id > b.product_id ? 1 : 0))
    .map((i) => `${i.product_id}:${i.qtd}`).join(',')

/** Arredonda para centavos. */
export const cent = (n: number) => Math.round(n * 100) / 100

export type OpcaoOferta = { qtd: number; preco_total: number }
/** O que define o preço de um produto (do banco ou da tela). */
export type Precificavel = { preco_venda: number; qtd_atacado?: number | null; preco_atacado?: number | null; oferta_progressiva?: OpcaoOferta[] | null }

/** Preço por unidade: a partir de `qtd_atacado` unidades vale o `preco_atacado`. */
export function precoUnitario(p: Precificavel, qtd: number) {
  return p.qtd_atacado != null && p.preco_atacado != null && qtd >= p.qtd_atacado ? p.preco_atacado : p.preco_venda
}

/** Opções da oferta progressiva do produto, em ordem de quantidade (null = sem oferta). */
export function opcoesOferta(p: Pick<Precificavel, 'oferta_progressiva'>): OpcaoOferta[] | null {
  const o = p.oferta_progressiva
  return o && o.length ? [...o].sort((a, b) => a.qtd - b.qtd) : null
}
/** Opção da oferta para essa quantidade, se existir. */
export const opcaoOferta = (p: Pick<Precificavel, 'oferta_progressiva'>, qtd: number) => opcoesOferta(p)?.find((o) => o.qtd === qtd) ?? null
/** A quantidade pode ser comprada? Com oferta, só as quantidades das opções. */
export const qtdValida = (p: Pick<Precificavel, 'oferta_progressiva'>, qtd: number) => !opcoesOferta(p) || !!opcaoOferta(p, qtd)

export type PrecoLinha = { preco_unit: number; preco_total: number; oferta: string | null }

/**
 * Preço de uma linha do pedido, sempre a partir do banco (o navegador só diz a quantidade).
 * Com oferta progressiva, a quantidade TEM que ser uma das opções e o total é o do pacote.
 * Devolve null quando a quantidade não existe na oferta.
 */
export function precoDaLinha(p: Precificavel, qtd: number): PrecoLinha | null {
  if (opcoesOferta(p)) {
    const op = opcaoOferta(p, qtd)
    return op ? { preco_unit: cent(op.preco_total / qtd), preco_total: cent(op.preco_total), oferta: 'progressiva' } : null
  }
  const unit = precoUnitario(p, qtd)
  return { preco_unit: unit, preco_total: cent(unit * qtd), oferta: null }
}
/** Total de uma linha do carrinho (quantidade fora da oferta, que o pedido recusa: preço unitário × quantidade). */
export const valorDaLinha = (p: Precificavel, qtd: number) => precoDaLinha(p, qtd)?.preco_total ?? cent(precoUnitario(p, qtd) * qtd)
/** Total de uma linha já gravada no pedido. */
export const totalLinha = (i: { preco_unit: number; qtd: number; preco_total?: number | null }) => i.preco_total ?? cent(i.preco_unit * i.qtd)

/** R$ 1.234,50 */
export function brl(v: number | null | undefined) {
  const n = Math.round((v ?? 0) * 100) / 100
  const [i, d] = Math.abs(n).toFixed(2).split('.')
  return (n < 0 ? '-' : '') + 'R$ ' + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d
}

/** Equipe: vendedores ao mesmo tempo e tamanho mínimo de senha nova (quem já tem senha de 8 ou 9 continua entrando). */
export const LIMITE_VENDEDORES = 4
export const MIN_SENHA = 10

/** Endereço amigável de produto ou categoria a partir do nome ("Sérum Vitamina C" → "serum-vitamina-c"). */
export const slugDe = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'produto'

/** Ícones de categoria que o site sabe desenhar (src/components/ProductVisual.tsx tem um desenho para cada um). */
export const ICONES_CATEGORIA = ['pill', 'droplet', 'sparkles', 'dumbbell', 'leaf', 'heart', 'flower', 'flask', 'gem', 'package', 'headphones',
  'watch', 'battery-charging', 'lamp', 'gamepad-2', 'smartphone', 'camera'] as const
export type IconeCategoria = (typeof ICONES_CATEGORIA)[number]

/** Campos do produto que o painel grava (o PK Assistente só mexe num subconjunto deles). */
export const CAMPOS_PRODUTO = ['category_id', 'nome', 'slug', 'descricao', 'preco_venda', 'estoque', 'ativo', 'destaque', 'ordem', 'cor',
  'peso_g', 'altura_cm', 'largura_cm', 'comprimento_cm', 'estoque_minimo', 'qtd_atacado', 'preco_atacado', 'apresentacao',
  'oferta_progressiva'] as const
export type CampoProduto = (typeof CAMPOS_PRODUTO)[number]

/** Estoque no mínimo avisado ao ADM (o push de estoque baixo dispara quando chega nele). */
export const estoqueBaixo = (p: { estoque: number; estoque_minimo?: number | null }) => p.estoque <= (p.estoque_minimo ?? 0)

export const primeiroNome = (n: string) => n.trim().split(/\s+/)[0] ?? ''

// ───────────── fuso e horário comercial (America/Sao_Paulo) ─────────────
// O Brasil não tem horário de verão desde 2019: São Paulo é sempre UTC−3.
const FUSO_MS = 3 * 3600_000
const DIA_MS = 86400_000

/** Dia (AAAA-MM-DD) em São Paulo de um instante. */
export const diaSP = (ms: number) => new Date(ms - FUSO_MS).toISOString().slice(0, 10)
/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
export const dataBR = (dia: string) => dia.split('-').reverse().join('/')
export const somarDias = (dia: string, n: number) => new Date(Date.parse(dia + 'T12:00:00Z') + n * DIA_MS).toISOString().slice(0, 10)
/** Instante (ms) de um dia + hora de São Paulo. */
export const instanteSP = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm.length === 5 ? hhmm + ':00' : hhmm}-03:00`)
/** Dia da semana ISO (1 = segunda … 7 = domingo) de um dia AAAA-MM-DD. */
export const diaSemanaIso = (dia: string) => ((new Date(dia + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1
/** HH:MM em São Paulo. */
export const horaSP = (ms: number) => new Date(ms - FUSO_MS).toISOString().slice(11, 16)

export type Expediente = { horario: Record<string, { abre?: string; fecha?: string }> | null | undefined; fechados: Set<string> }

/** Abertura e fechamento do dia (null = fechado: sem horário, feriado/fechamento cadastrado ou horário inválido). */
export function janela(e: Expediente, dia: string): { abre: number; fecha: number } | null {
  if (e.fechados.has(dia)) return null
  const h = e.horario?.[String(diaSemanaIso(dia))]
  if (!h?.abre || !h?.fecha) return null
  const abre = instanteSP(dia, h.abre), fecha = instanteSP(dia, h.fecha)
  return fecha > abre ? { abre, fecha } : null
}

export function abertoEm(e: Expediente, ms: number) {
  const w = janela(e, diaSP(ms))
  return !!w && ms >= w.abre && ms < w.fecha
}

/** Próximo instante em que a loja está aberta (o próprio `ms` se já estiver). */
export function proximaAbertura(e: Expediente, ms: number) {
  const d = diaSP(ms)
  for (let i = 0; i <= 60; i++) {
    const w = janela(e, somarDias(d, i))
    if (w && ms < w.fecha) return Math.max(ms, w.abre)
  }
  return ms
}

/** Soma minutos de horário comercial (a reserva de 4 h só corre com a loja aberta). */
export function somarMinutosUteis(e: Expediente, ms: number, minutos: number) {
  if (minutos <= 0) return ms
  const d = diaSP(ms)
  let resta = minutos
  for (let i = 0; i <= 120; i++) {
    const w = janela(e, somarDias(d, i))
    if (!w) continue
    const ini = Math.max(ms, w.abre)
    if (ini >= w.fecha) continue
    const livre = (w.fecha - ini) / 60_000
    if (resta <= livre) return ini + resta * 60_000
    resta -= livre
  }
  return ms + minutos * 60_000
}

/** Minutos de horário comercial entre dois instantes (uma casa decimal). */
export function minutosUteisEntre(e: Expediente, a: number, b: number) {
  if (!(b > a)) return 0
  let total = 0
  const fim = diaSP(b)
  let d = diaSP(a)
  for (let i = 0; i < 400 && d <= fim; i++, d = somarDias(d, 1)) {
    const w = janela(e, d)
    if (w) total += Math.max(0, (Math.min(b, w.fecha) - Math.max(a, w.abre)) / 60_000)
  }
  return Math.round(total * 10) / 10
}

export const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}
