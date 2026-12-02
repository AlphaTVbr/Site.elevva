import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Medal, Package, X } from 'lucide-react'
import { api } from '../../lib/api'
import { brl, brPhone, maskPhone, phoneOk, waPhone } from '../../lib/format'
import { Button, Input, cx } from '../../components/ui'
import { usePagina } from '../sorteio/usePagina'
import { PagamentoPix } from './PagamentoPix'
import type { PixConfig } from './pix'
import { PREMIOS_PADRAO, RIFINHA, pad2 } from './config'
import { RESERVA_SEGUNDOS } from '../../../convex/lib/rifinhaRegras'

type Pronto = { numeros: number[]; nome: string; zap: string | null; pix: PixConfig | null; jaPaguei?: boolean; telefone?: string; /** quando a reserva vence (ms) */ expiraEm: number; /** venceu sem pagamento: os números voltaram para a lista */ expirou?: boolean; /** a equipe confirmou o pagamento de todos os números */ confirmado?: boolean; /** números desta tela que a equipe já marcou como pagos (não entram no valor) */ pagos?: number[]; /** a pessoa dispensou o aviso do topo, mas a reserva continua sendo acompanhada */ dispensado?: boolean }
const CHAVE_PAGAMENTO = 'elevva-rifinha-pagamento'
const VALIDADE_PAGAMENTO = 12 * 3600 * 1000
/** A pessoa sai para o app do banco e o navegador do celular pode recarregar a página: a tela de pagamento volta sozinha. */
function lerPagamento(): Pronto | null {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE_PAGAMENTO) ?? 'null')
    if (!v || Date.now() - v.quando > VALIDADE_PAGAMENTO || !Array.isArray(v.numeros) || !v.numeros.length) return null
    return { numeros: v.numeros, nome: v.nome, zap: v.zap ?? null, pix: v.pix ?? null, jaPaguei: !!v.jaPaguei, telefone: v.telefone, expiraEm: typeof v.expiraEm === 'number' ? v.expiraEm : (typeof v.inicio === 'number' ? v.inicio : v.quando) + RESERVA_SEGUNDOS * 1000, expirou: !!v.expirou, confirmado: !!v.confirmado, pagos: Array.isArray(v.pagos) ? v.pagos : [], dispensado: !!v.dispensado }
  } catch { return null }
}
function guardarPagamento(p: Pronto | null) {
  try { if (p) localStorage.setItem(CHAVE_PAGAMENTO, JSON.stringify({ ...p, quando: Date.now() })); else localStorage.removeItem(CHAVE_PAGAMENTO) } catch { /* noop */ }
}

const COR_MEDALHA = ['text-[#ffd977]', 'text-slate-200', 'text-amber-600', 'text-violet-300', 'text-violet-300']
const lista = (ns: number[]) => ns.map(pad2).join(', ')
/** Números que ainda faltam pagar nesta tela (os já confirmados pela equipe não entram no valor). */
const aPagar = (p: Pronto) => (p.confirmado ? [] : p.numeros.filter((n) => !(p.pagos ?? []).includes(n)))
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function mensagemErro(r: { erro: string; ocupados?: number[]; restantes?: number }) {
  switch (r.erro) {
    case 'nome_invalido': return 'Informe seu nome (pelo menos 2 letras).'
    case 'telefone_invalido': return 'Telefone inválido. Use DDD + número, ex.: (21) 91234-5678.'
    case 'numero_ocupado': {
      const o = r.ocupados ?? []
      return o.length === 1
        ? `O número ${pad2(o[0])} acabou de ser reservado por outra pessoa. Escolha outro.`
        : `Os números ${lista(o)} acabaram de ser reservados por outras pessoas. Escolha outros.`
    }
    case 'limite_por_telefone':
      return r.restantes
        ? `Cada telefone pode reservar até ${RIFINHA.maxPorPessoa} números. Você ainda pode reservar ${r.restantes}.`
        : `Este telefone já reservou o máximo de ${RIFINHA.maxPorPessoa} números.`
    case 'numero_invalido': return `Escolha de 1 a ${RIFINHA.maxPorPessoa} números.`
    default: return 'Não foi possível concluir agora. Tente novamente em instantes.'
  }
}

/** Página pública da Rifinha: escolha os números, informe nome e telefone. Número reservado some para os outros. */
export function RifinhaPage() {
  usePagina('Rifinha | Elevva Pharma Shop')
  const [ocupados, setOcupados] = useState<number[]>([])
  const [carregou, setCarregou] = useState(false)       // só vira true quando os números chegaram de verdade
  const [semConexao, setSemConexao] = useState(false)
  const [escolhidos, setEscolhidos] = useState<number[]>([])
  const [premios, setPremios] = useState<string[]>(PREMIOS_PADRAO)
  const [preco, setPreco] = useState<number>(RIFINHA.preco)   // vem do servidor: o ADM pode mudar
  const [qtdNumeros, setQtdNumeros] = useState<number>(RIFINHA.total)   // quantidade de números (o ADM escolhe no painel)
  const [nome, setNome] = useState('')
  const [tel, setTel] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [pronto, setPronto] = useState<Pronto | null>(lerPagamento)
  const [verPagamento, setVerPagamento] = useState(!pronto?.dispensado)   // false = a pessoa tocou em "Voltar": a reserva continua guardada e aparece um aviso no topo
  const trava = useRef(false)
  const reservouEm = useRef(0)   // quando a última reserva foi feita: consulta de ocupados iniciada ANTES dela não pode apagar a tela do Pix

  const atualizar = useCallback(async () => {
    const inicio = Date.now()
    try {
      const o = await api.rifinha.ocupados()
      setOcupados(o)
      setEscolhidos((e) => e.filter((n) => !o.includes(n))) // número que alguém levou sai da seleção
      setCarregou(true); setSemConexao(false)
      // números que a equipe liberou depois saem da tela de pagamento guardada
      setPronto((pr) => {
        if (!pr || pr.expirou || inicio < reservouEm.current) return pr   // resposta velha: não conhece a reserva nova
        const ainda = pr.numeros.filter((n) => o.includes(n))
        if (ainda.length === pr.numeros.length) return pr
        // sumiram todos porque o prazo de 5 min acabou: mostra "Reserva expirada" (e não some a tela sem explicar)
        const novo = ainda.length ? { ...pr, numeros: ainda } : Date.now() >= pr.expiraEm - 10_000 && !pr.dispensado ? { ...pr, expirou: true } : null
        guardarPagamento(novo)
        return novo
      })
    } catch { setSemConexao(true) } // mantém o que já está na tela, mas avisa
  }, [])
  /** Pergunta ao servidor a situação dos MEUS números: acerta o relógio pelo horário dele e percebe quando a reserva venceu. */
  const prontoRef = useRef<Pronto | null>(null)
  prontoRef.current = pronto
  const conferirReserva = useCallback(async () => {
    const pr = prontoRef.current
    if (!pr || pr.expirou || !pr.telefone) return
    const inicio = Date.now()
    try {
      const st = await api.rifinha.status(pr.telefone, pr.numeros)
      if (!st || inicio < reservouEm.current) return
      setPronto((atual) => {
        if (!atual || atual.expirou || atual.telefone !== pr.telefone) return atual
        const minhas = st.filter((x) => x.estado === 'pago' || x.estado === 'reservado')
        const segs = st.filter((x) => x.estado === 'reservado' && x.segundos != null).map((x) => x.segundos as number)
        const confirmado = minhas.length > 0 && minhas.every((x) => x.estado === 'pago')
        const numeros = minhas.map((x) => x.numero)
        const pagos = st.filter((x) => x.estado === 'pago').map((x) => x.numero)
        const expiraEm = segs.length ? Date.now() + Math.min(...segs) * 1000 : atual.expiraEm
        // nada mudou de verdade (o relógio só varia por frações de segundo): não regrava, para não disparar nova consulta em cadeia
        if (numeros.length && numeros.join(',') === atual.numeros.join(',') && confirmado === !!atual.confirmado && Math.abs(expiraEm - atual.expiraEm) < 3000 && pagos.join(',') === (atual.pagos ?? []).join(',')) return atual
        const novo: Pronto = { ...atual, confirmado, numeros, pagos, expiraEm }
        if (!novo.numeros.length) {
          // venceu: se o prazo acabou, mostra "Reserva expirada"; se foi a equipe que liberou, a tela só some
          const venceu = st.some((x) => x.estado === 'expirado') || Date.now() >= atual.expiraEm - 10_000
          const fim = venceu && !atual.dispensado ? { ...atual, expirou: true } : null
          guardarPagamento(fim); return fim
        }
        guardarPagamento(novo); return novo
      })
    } catch { /* sem conexão: o relógio local segue */ }
  }, [])
  useEffect(() => {
    if (!pronto || pronto.expirou || !pronto.telefone) return
    conferirReserva()
    const t = setInterval(conferirReserva, 10_000)
    return () => clearInterval(t)
  }, [pronto?.telefone, pronto?.expirou, pronto?.numeros.join(','), conferirReserva])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.rifinha.premios().then((p) => { if (p?.length) setPremios(p) }).catch(() => { /* mantém os padrão */ }) }, [])
  useEffect(() => { api.rifinha.total().then(setQtdNumeros).catch(() => { /* mantém o padrão */ }) }, [])
  useEffect(() => { api.rifinha.preco().then(setPreco).catch(() => { /* mantém o padrão */ }) }, [])
  useEffect(() => {
    atualizar()
    const t = setInterval(atualizar, 15_000)
    const vis = () => { if (document.visibilityState === 'visible') atualizar() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [atualizar])

  function alternar(n: number) {
    setErro(null)
    setEscolhidos((e) => {
      if (e.includes(n)) return e.filter((x) => x !== n)
      if (e.length >= RIFINHA.maxPorPessoa) { setErro(`Você pode escolher até ${RIFINHA.maxPorPessoa} números por vez.`); return e }
      return [...e, n].sort((a, b) => a - b)
    })
  }

  async function enviar(ev: React.FormEvent) {
    ev.preventDefault()
    if (trava.current) return
    setErro(null)
    const nm = nome.trim().replace(/\s+/g, ' ')
    if (!escolhidos.length) return setErro('Escolha pelo menos um número.')
    if (nm.length < 2) return setErro(mensagemErro({ erro: 'nome_invalido' }))
    if (!phoneOk(tel)) return setErro(mensagemErro({ erro: 'telefone_invalido' }))
    trava.current = true
    setEnviando(true)
    try {
      const r = await api.rifinha.reservar(escolhidos, nm, brPhone(tel))
      if (r.ok) {
        // o WhatsApp da loja só é buscado se não houver um contato definido para o comprovante
        let zap: string | null = null
        if (!r.pix?.contato_whatsapp) { try { zap = waPhone((await api.getSettings()).whatsapp_loja) || null } catch { /* sem botão de WhatsApp */ } }
        // mais números com o MESMO telefone entram no mesmo pagamento; telefone diferente começa um pagamento novo
        const tel11 = brPhone(tel)
        const junta = !!pronto && !pronto.expirou && pronto.telefone === tel11   // reserva vencida não entra na conta nova: os números dela voltaram para a lista
        const venceEm = Date.now() + (r.segundos ?? RESERVA_SEGUNDOS) * 1000
        // da tela anterior, só entram os números AINDA NÃO PAGOS: os que a equipe já confirmou não são cobrados de novo.
        // Pergunta ao servidor na hora (a tela pode não saber de um pagamento confirmado há poucos segundos).
        let pendentes: number[] = [], vencePendentes = Infinity
        if (junta) {
          const st = await api.rifinha.status(tel11, pronto!.numeros).catch(() => null)
          if (st) {
            const res = st.filter((x) => x.estado === 'reservado')
            pendentes = res.map((x) => x.numero)
            const segs = res.filter((x) => x.segundos != null).map((x) => x.segundos as number)
            if (segs.length) vencePendentes = Date.now() + Math.min(...segs) * 1000
          } else {
            pendentes = aPagar(pronto!)   // sem conexão: usa o que a tela já sabe
            if (pendentes.length) vencePendentes = pronto!.expiraEm
          }
        }
        const numeros = [...new Set([...pendentes, ...r.numeros])].sort((a, b) => a - b)
        // o relógio conta até o vencimento do servidor; com números pendentes juntos, vale o que vence primeiro
        const novo: Pronto = { numeros, nome: nm, zap, pix: r.pix, telefone: tel11, expiraEm: Math.min(vencePendentes, venceEm), pagos: [], dispensado: false }
        reservouEm.current = Date.now()
        guardarPagamento(novo); setPronto(novo); setVerPagamento(true)
        setEscolhidos([])
      } else {
        setErro(mensagemErro(r))
      }
      await atualizar()
    } catch (e) {
      setErro(e instanceof Error ? e.message : mensagemErro({ erro: 'desconhecido' }))
    } finally {
      trava.current = false
      setEnviando(false)
    }
  }

  const total = escolhidos.length * preco
  // aviso do topo: cobra só o que falta pagar; com tudo pago (ou vencido), mostra os números sem valor
  const devendo = pronto && !pronto.expirou ? aPagar(pronto) : []
  const nsAviso = pronto ? (devendo.length ? devendo : pronto.numeros) : []
  // barra fixa "Continuar": no celular o formulário fica abaixo da grade e quem escolhe lá em cima não vê o próximo passo.
  // Some quando o formulário já está (quase) na tela.
  const formRef = useRef<HTMLFormElement>(null)
  const [formVisivel, setFormVisivel] = useState(false)
  useEffect(() => {
    const el = formRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setFormVisivel(e.isIntersecting), { rootMargin: '0px 0px 140px 0px' })
    io.observe(el)
    return () => io.disconnect()
  })
  const irParaFormulario = () => {
    const f = formRef.current; if (!f) return
    f.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
    const campo = [...f.querySelectorAll('input')].find((i) => !i.value) ?? f.querySelector('input')
    campo?.focus({ preventScroll: true })
  }
  const livres = Math.max(0, qtdNumeros - ocupados.filter((n) => n <= qtdNumeros).length)
  const pct = Math.min(100, Math.round((ocupados.filter((n) => n <= qtdNumeros).length / qtdNumeros) * 100))

  return (
    <main className="mx-auto min-h-dvh w-full max-w-md px-4 py-10">
      <header className="text-center">
        <img src="/pwa-512x512.png" alt="Elevva Pharma Shop" width={96} height={96} className="gold-ring mx-auto size-24 rounded-full" />
        <h1 className="mt-6 font-display text-4xl font-bold tracking-wide text-gold">Rifinha</h1>
        <p className="mt-2 text-lg text-white/90">{brl(preco)} por número</p>
      </header>

      <section aria-label="Prêmios" className="glass relative mt-7 rounded-3xl p-5">
        <ul className="flex flex-col gap-3">
          {premios.map((texto, i) => (
            <li key={i} className="flex items-start gap-3">
              <Medal className={cx('mt-0.5 size-6 shrink-0', COR_MEDALHA[i] ?? COR_MEDALHA[4])} aria-hidden="true" />
              <p className="text-[15px] leading-snug text-white/90"><strong className="font-semibold text-white">{i + 1}º prêmio:</strong> {cap(texto)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 flex items-center gap-2 border-t border-white/10 pt-3 text-sm text-white/55"><Package className="size-4 shrink-0" aria-hidden="true" /> {RIFINHA.frete}</p>
      </section>

      {pronto && verPagamento ? (
        <PagamentoPix preco={preco} numeros={pronto.numeros} nome={pronto.nome} pix={pronto.pix} zap={pronto.zap} expiraEm={pronto.expiraEm} expirou={!!pronto.expirou} confirmado={!!pronto.confirmado} pagos={pronto.pagos ?? []} onFim={conferirReserva}
          onNovo={() => { guardarPagamento(null); setPronto(null); setVerPagamento(true) }} jaPaguei={!!pronto.jaPaguei}
          onJaPaguei={() => { const novo = { ...pronto, jaPaguei: true }; guardarPagamento(novo); setPronto(novo) }}
          onVerPix={() => { const novo = { ...pronto, jaPaguei: false }; guardarPagamento(novo); setPronto(novo) }}
          onVoltar={() => setVerPagamento(false)} />
      ) : (
        <>
          {pronto && !pronto.dispensado && (
            <div role="region" aria-label="Reserva aguardando pagamento"
              className="sticky top-3 z-30 mt-6 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#3a2a10]/95 to-[#2a1250]/95 px-4 py-3 shadow-lg ring-1 ring-[#f5cd6b]/60 backdrop-blur">
              <div className="min-w-0 flex-1 leading-snug">
                <div className={cx('text-sm font-semibold', pronto.expirou ? 'text-rose-200' : 'text-[#ffd977]')}>{pronto.expirou ? 'Reserva expirada' : devendo.length ? 'Aguardando pagamento' : 'Pagamento confirmado'}</div>
                <div className="truncate text-xs text-white/85">{nsAviso.length === 1 ? 'Número' : 'Números'} {lista(nsAviso)}{devendo.length > 0 && ` (${brl(devendo.length * preco)})`}</div>
              </div>
              <Button size="sm" onClick={() => setVerPagamento(true)}>{pronto.expirou ? 'Ver' : 'Ver pagamento'}</Button>
              <button type="button" aria-label="Dispensar este aviso" title="Dispensar o aviso (a reserva vale até o fim dos 5 minutos)"
                onClick={() => { const novo = pronto.expirou ? null : { ...pronto, dispensado: true }; guardarPagamento(novo); setPronto(novo) }}
                className="grid size-8 shrink-0 place-items-center rounded-full text-white/60 ring-1 ring-white/15 hover:bg-white/10 hover:text-white"><X className="size-4" /></button>
            </div>
          )}
          <section aria-label="Números" className="mt-6">
            <div className="mb-2 flex items-baseline justify-between text-sm">
              <h2 className="font-display text-lg text-white">Escolha seus números</h2>
              <span className="text-white/55" aria-live="polite">{carregou ? `${livres} livres de ${qtdNumeros}${semConexao ? ' (desatualizado)' : ''}` : semConexao ? 'Sem conexão' : 'Carregando…'}</span>
            </div>
            {semConexao && (
              <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-100 ring-1 ring-amber-400/40">
                <span>{carregou ? 'Sem conexão. Os números abaixo podem estar desatualizados.' : 'Não foi possível carregar os números. Verifique a internet.'}</span>
                <button type="button" onClick={atualizar} className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium hover:bg-white/15">Tentar de novo</button>
              </div>
            )}
            <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              <div className="h-full rounded-full bg-gradient-to-r from-[#f5cd6b] to-violet-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="grid grid-cols-5 gap-2 sm:grid-cols-8 sm:max-w-none">
              {Array.from({ length: qtdNumeros }, (_, i) => i + 1).map((n) => {
                const ocupado = ocupados.includes(n)
                const sel = escolhidos.includes(n)
                return (
                  <button key={n} type="button" disabled={ocupado || enviando || !carregou} onClick={() => alternar(n)} aria-pressed={sel}
                    aria-label={`Número ${pad2(n)}, ${ocupado ? 'ocupado' : sel ? 'escolhido' : 'disponível'}`}
                    className={cx('h-12 rounded-xl text-lg font-semibold tabular-nums transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f5cd6b]',
                      ocupado ? 'cursor-not-allowed bg-white/[.02] text-white/25 line-through ring-1 ring-white/5'
                        : sel ? 'bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] font-bold text-[#1f0f24] ring-2 ring-[#ffd977]'
                        : 'bg-white/5 text-white ring-1 ring-[#f5cd6b]/30 hover:ring-[#f5cd6b]')}>
                    {pad2(n)}
                  </button>
                )
              })}
            </div>
            <p className="mt-3 text-xs text-white/60">Números riscados já foram reservados.</p>
          </section>

          {escolhidos.length > 0 && !formVisivel && !enviando && (
            <div role="region" aria-label="Números escolhidos" className="fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(12px,env(safe-area-inset-bottom))]">
              <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-gradient-to-r from-[#3a2a10]/95 to-[#2a1250]/95 px-4 py-3 shadow-[0_-10px_40px_-10px_rgba(0,0,0,.8)] ring-1 ring-[#f5cd6b]/60 backdrop-blur">
                <div className="min-w-0 flex-1 leading-snug">
                  <div className="truncate text-sm font-semibold tabular-nums text-[#ffd977]">{escolhidos.length} {escolhidos.length === 1 ? 'número' : 'números'} · {brl(total)}</div>
                  <div className="truncate text-xs text-white/75">{lista(escolhidos)}</div>
                </div>
                <Button size="sm" onClick={irParaFormulario}>Continuar <ChevronDown className="size-4" aria-hidden="true" /></Button>
              </div>
            </div>
          )}

          <form ref={formRef} onSubmit={enviar} noValidate className="glass relative mt-6 flex flex-col gap-4 rounded-3xl p-6">
            <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
            <div aria-live="polite" className="text-center">
              {escolhidos.length ? (
                <>
                  <div className="text-sm text-white/60">Você escolheu</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums text-[#ffd977]">{lista(escolhidos)}</div>
                  <div className="mt-1 text-base font-semibold">{escolhidos.length} {escolhidos.length === 1 ? 'número' : 'números'}: {brl(total)}</div>
                </>
              ) : <div className="text-sm text-white/55">Toque nos números que você quer.</div>}
            </div>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Seu nome</span>
              <Input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" maxLength={80} placeholder="Como você se chama?" disabled={enviando} className="h-13 focus:ring-[#f5cd6b]/70" />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Seu WhatsApp</span>
              <Input value={tel} onChange={(e) => setTel(maskPhone(e.target.value))} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(00) 00000-0000" disabled={enviando} className="h-13 focus:ring-[#f5cd6b]/70" />
            </label>
            {erro && <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}
            <Button type="submit" size="lg" loading={enviando} disabled={!escolhidos.length}>
              {escolhidos.length > 1 ? `Reservar ${escolhidos.length} números` : 'Reservar número'}
            </Button>
          </form>
        </>
      )}
    </main>
  )
}
