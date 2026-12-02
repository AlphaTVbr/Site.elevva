import { brPhone } from '../format'
import { cent } from '../../../convex/lib/regras'
import {
  MAX_POR_TELEFONE, PRECO_PADRAO, precoValido, premiosValidos, RESERVA_SEGUNDOS, TOTAL_PADRAO, totalValido,
} from '../../../convex/lib/rifinhaRegras'
import type { PixConfig } from '../../features/rifinha/pix'

/** Rifinha (quantidade de números escolhida pelo ADM, padrão 40). Anti duplicidade garantida no banco: cada número tem no máximo um dono. */
export interface RifinhaNumero { numero: number; nome: string; telefone: string; pago: boolean; created_at: string; /** fim do prazo de 5 min (nulo = pago ou sem prazo) */ expira_em?: string | null }
/** Reserva que passou de 5 minutos sem pagamento confirmado (o ADM pode reativar). */
export interface RifinhaExpirada { id: number; numero: number; nome: string; telefone: string; reservado_em: string; expirou_em: string }
type RifinhaEstado = 'pago' | 'reservado' | 'expirado' | 'livre' | 'outro'
type RifinhaErro = 'nome_invalido' | 'telefone_invalido' | 'numero_invalido' | 'numero_ocupado' | 'limite_por_telefone' | 'desconhecido'
type RifinhaResultado =
  | { ok: true; numeros: number[]; pix: PixConfig | null; /** segundos que faltam para a reserva vencer */ segundos?: number }
  | { ok: false; erro: RifinhaErro; ocupados?: number[]; restantes?: number }

export interface RifinhaApi {
  /** Público: quantos números a rifinha tem agora (o ADM escolhe de 5 a 200). */
  total(): Promise<number>
  /** Público: preço de cada número em reais (o ADM muda no painel). */
  preco(): Promise<number>
  /** ADM: muda o preço por número (de R$ 1 a R$ 1.000). Não mexe nos números já pagos. */
  precoSalvar(preco: number): Promise<{ ok: true; preco: number } | { ok: false; erro: string }>
  /** ADM: muda a quantidade. Nunca abaixo do maior número já reservado. */
  totalSalvar(total: number): Promise<{ ok: true; total: number } | { ok: false; erro: 'fora_do_limite' | 'abaixo_do_reservado' | string; maior?: number }>
  /** Público: só os números ocupados (nunca nomes ou telefones). */
  ocupados(): Promise<number[]>
  /** Público: reserva vários números de uma vez (tudo ou nada). */
  reservar(numeros: number[], nome: string, telefone: string): Promise<RifinhaResultado>
  /** Público: situação dos PRÓPRIOS números (pelo telefone). null = o servidor ainda não oferece isso. */
  status(telefone: string, numeros: number[]): Promise<{ numero: number; estado: RifinhaEstado; segundos: number | null }[] | null>
  /** ADM: lista completa. */
  listar(): Promise<RifinhaNumero[]>
  /** ADM: reservas expiradas nas últimas 24 h. */
  expiradas(): Promise<RifinhaExpirada[]>
  /** ADM: devolve uma reserva expirada (marcada como paga). erro = 'numero_ocupado' | 'nao_encontrada'. */
  reativar(id: number, pago?: boolean): Promise<{ ok: true } | { ok: false; erro: string }>
  marcarPago(numero: number, pago: boolean): Promise<void>
  /** ADM: o número volta a ficar livre. */
  liberar(numero: number): Promise<void>
  /** ADM: zera a rifinha. Devolve quantos números estavam reservados. */
  limpar(): Promise<number>
  /** ADM: chave Pix usada na cobrança (null se ainda não configurada). */
  configObter(): Promise<PixConfig | null>
  configSalvar(c: PixConfig): Promise<void>
  /** Público: prêmios editados pelo ADM (null = ainda não editados, usar os padrão). */
  premios(): Promise<string[] | null>
  /** ADM: salva de 1 a 5 prêmios. */
  premiosSalvar(premios: string[]): Promise<void>
}

/** Modo demonstração: mesmas regras, guardado só neste navegador. */
export function makeRifinhaDemo(): RifinhaApi {
  const KEY = 'elevva-demo-rifinha'
  const bruto = (): RifinhaNumero[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }
  const lerExp = (): RifinhaExpirada[] => { try { return JSON.parse(localStorage.getItem(KEY + '-expiradas') ?? '[]') } catch { return [] } }
  const gravarExp = (l: RifinhaExpirada[]) => { try { localStorage.setItem(KEY + '-expiradas', JSON.stringify(l)) } catch { /* noop */ } }
  /** Reservas não pagas passam para "expiradas" quando o prazo acaba (igual ao banco). */
  const ler = (): RifinhaNumero[] => {
    const l = bruto(), agora = Date.now()
    const vivas = l.filter((p) => p.pago || !p.expira_em || Date.parse(p.expira_em) > agora)
    if (vivas.length !== l.length) {
      const mortas = l.filter((p) => !vivas.includes(p))
      const ex = lerExp(); let id = ex.reduce((m, e) => Math.max(m, e.id), 0)
      // duas abas podem ver a mesma reserva vencida ao mesmo tempo: o mesmo número/reserva não entra duas vezes
      const novas = mortas.filter((p) => !ex.some((e) => e.numero === p.numero && e.reservado_em === p.created_at))
      gravarExp([...novas.map((p) => ({ id: ++id, numero: p.numero, nome: p.nome, telefone: p.telefone, reservado_em: p.created_at, expirou_em: new Date().toISOString() })), ...ex].filter((e) => Date.now() - Date.parse(e.expirou_em) < 3 * 86400_000))
      try { localStorage.setItem(KEY, JSON.stringify(vivas)) } catch { /* noop */ }
    }
    return vivas
  }
  const gravar = (l: RifinhaNumero[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)) } catch { /* noop */ } }
  const lerTotal = (): number => { try { const n = Number(localStorage.getItem(KEY + '-total')); return totalValido(n) ? n : TOTAL_PADRAO } catch { return TOTAL_PADRAO } }
  const lerConfig = (): PixConfig | null => { try { return JSON.parse(localStorage.getItem(KEY + '-pix') ?? 'null') } catch { return null } }
  return {
    async total() { return lerTotal() },
    async preco() { try { const n = Number(localStorage.getItem(KEY + '-preco')); return precoValido(n) ? n : PRECO_PADRAO } catch { return PRECO_PADRAO } },
    async precoSalvar(preco) {
      const p = cent(preco)
      if (!precoValido(p)) return { ok: false, erro: 'fora_do_limite' }
      try { localStorage.setItem(KEY + '-preco', String(p)) } catch { /* noop */ }
      return { ok: true, preco: p }
    },
    async totalSalvar(total) {
      if (!totalValido(total)) return { ok: false, erro: 'fora_do_limite' }
      const maior = ler().reduce((m, p) => Math.max(m, p.numero), 0)
      if (total < maior) return { ok: false, erro: 'abaixo_do_reservado', maior }
      try { localStorage.setItem(KEY + '-total', String(total)) } catch { /* noop */ }
      return { ok: true, total }
    },
    async ocupados() { return ler().map((p) => p.numero).sort((a, b) => a - b) },
    async reservar(numeros, nome, telefone) {
      const n = nome.trim().replace(/\s+/g, ' ')
      const tel = brPhone(telefone)
      if (n.length < 2 || n.length > 100) return { ok: false, erro: 'nome_invalido' }
      if (tel.length < 10 || tel.length > 11) return { ok: false, erro: 'telefone_invalido' }
      const nums = [...new Set(numeros)].sort((a, b) => a - b)
      if (!nums.length || nums.length > MAX_POR_TELEFONE || nums.some((x) => !Number.isInteger(x)) || nums[0] < 1 || nums[nums.length - 1] > lerTotal()) return { ok: false, erro: 'numero_invalido' }
      const lista = ler()
      // reservar de novo números que já são deste telefone vale como sucesso (internet caiu e a pessoa tocou de novo)
      const novos = nums.filter((x) => !lista.some((p) => p.numero === x && p.telefone === tel))
      const ja = lista.filter((p) => p.telefone === tel).length
      if (ja + novos.length > MAX_POR_TELEFONE) return { ok: false, erro: 'limite_por_telefone', restantes: Math.max(MAX_POR_TELEFONE - ja, 0) }
      const ocup = novos.filter((x) => lista.some((p) => p.numero === x))
      if (ocup.length) return { ok: false, erro: 'numero_ocupado', ocupados: ocup }
      const agora = new Date().toISOString()
      const fim = new Date(Date.now() + RESERVA_SEGUNDOS * 1000).toISOString()
      const todos = [...lista, ...novos.map((x) => ({ numero: x, nome: n, telefone: tel, pago: false, created_at: agora, expira_em: fim }))]
      gravar(todos)
      const minhas = todos.filter((p) => nums.includes(p.numero) && p.telefone === tel && !p.pago && p.expira_em)
      const seg = minhas.length ? Math.max(0, Math.ceil((Math.min(...minhas.map((p) => Date.parse(p.expira_em!))) - Date.now()) / 1000)) : undefined
      return { ok: true, numeros: nums, pix: lerConfig(), segundos: seg }
    },
    async status(telefone, numeros) {
      const tel = brPhone(telefone), l = ler(), ex = lerExp()
      return [...new Set(numeros)].filter((x) => x >= 1 && x <= lerTotal()).slice(0, MAX_POR_TELEFONE).sort((a, b) => a - b).map((numero) => {
        const r = l.find((p) => p.numero === numero)
        if (!r) return { numero, estado: (ex.some((e) => e.numero === numero && e.telefone === tel) ? 'expirado' : 'livre') as RifinhaEstado, segundos: null }
        if (r.telefone !== tel) return { numero, estado: 'outro' as RifinhaEstado, segundos: null }
        if (r.pago) return { numero, estado: 'pago' as RifinhaEstado, segundos: null }
        return { numero, estado: 'reservado' as RifinhaEstado, segundos: r.expira_em ? Math.max(0, Math.ceil((Date.parse(r.expira_em) - Date.now()) / 1000)) : null }
      })
    },
    async listar() { return ler().sort((a, b) => a.numero - b.numero) },
    async expiradas() { ler(); return lerExp().filter((e) => Date.now() - Date.parse(e.expirou_em) < 86400_000).sort((a, b) => Date.parse(b.expirou_em) - Date.parse(a.expirou_em)) },
    async reativar(id, pago = true) {
      const ex = lerExp(), e = ex.find((x) => x.id === id)
      if (!e) return { ok: false, erro: 'nao_encontrada' }
      const l = ler()
      if (l.some((p) => p.numero === e.numero)) return { ok: false, erro: 'numero_ocupado' }
      gravar([...l, { numero: e.numero, nome: e.nome, telefone: e.telefone, pago, created_at: e.reservado_em, expira_em: pago ? null : new Date(Date.now() + RESERVA_SEGUNDOS * 1000).toISOString() }])
      gravarExp(ex.filter((x) => x.id !== id))
      return { ok: true }
    },
    async marcarPago(numero, pago) { gravar(ler().map((p) => (p.numero === numero ? { ...p, pago, expira_em: null } : p))) },
    async liberar(numero) { gravar(ler().filter((p) => p.numero !== numero)) },
    async limpar() { const n = ler().length; gravar([]); gravarExp([]); return n },
    async configObter() { return lerConfig() },
    async configSalvar(c) {
      const atual = lerConfig()   // sem informar o contato (undefined), mantém o atual, como no banco
      const novo = { ...c, contato_nome: c.contato_nome === undefined ? atual?.contato_nome ?? null : c.contato_nome, contato_whatsapp: c.contato_whatsapp === undefined ? atual?.contato_whatsapp ?? null : c.contato_whatsapp }
      try { localStorage.setItem(KEY + '-pix', JSON.stringify(novo)) } catch { /* noop */ }
    },
    async premios() { try { return JSON.parse(localStorage.getItem(KEY + '-premios') ?? 'null') } catch { return null } },
    async premiosSalvar(premios) {
      const limpos = premios.map((t) => t.trim())
      if (!premiosValidos(limpos)) throw new Error('Prêmios inválidos')
      try { localStorage.setItem(KEY + '-premios', JSON.stringify(limpos)) } catch { /* noop */ }
    },
  }
}
