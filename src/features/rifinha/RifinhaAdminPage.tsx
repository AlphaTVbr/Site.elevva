import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { Check, CheckCheck, CheckCircle2, ClipboardCopy, Clock, KeyRound, Pencil, Plus, RefreshCw, Trash2, Undo2, X } from 'lucide-react'
import { api } from '../../lib/api'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { useSession } from '../../lib/store'
import { brl, brPhone, dateTime, maskPhone, phoneOk, waPhone } from '../../lib/format'
import type { RifinhaExpirada, RifinhaNumero } from '../../lib/api/rifinha'
import { PRECO_MAX, PRECO_MIN, precoValido, TOTAL_MAX, TOTAL_MIN } from '../../../convex/lib/rifinhaRegras'
import { Button, Card, Input, Select, Sheet, Spinner, cx, toast } from '../../components/ui'
import { usePagina } from '../sorteio/usePagina'
import { BotaoSaldo, MASCARA, useSaldoOculto } from '../../lib/saldo'
import { MAX_PREMIOS, MEDALHAS, PREMIOS_PADRAO, RIFINHA, pad2 } from './config'
import { modeloGrupo } from './modelo'
import { SorteadorRifinha } from './SorteadorRifinha'
import { TIPOS_PIX, chaveValida, normalizarChave, pixPayload, rotuloTipo, type PixConfig } from './pix'

/** "há 5 min", "há 3 h", "há 2 d" */
function idade(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (m < 60) return `há ${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`
}
const MAIS_DE_UM_DIA = 24 * 3600 * 1000

/** Contagem regressiva do prazo de 5 min de uma reserva (atualiza a cada segundo). */
function Contagem({ expira }: { expira: string }) {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 1000); return () => clearInterval(t) }, [])
  const seg = Math.max(0, Math.ceil((Date.parse(expira) - agora) / 1000))
  const txt = seg === 0 ? 'vencendo…' : `expira em ${String(Math.floor(seg / 60)).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`
  return <span className={cx('ml-1.5 tabular-nums', seg <= 60 ? 'text-amber-300' : 'text-white/50')}>({txt})</span>
}

async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); return } catch { /* usa o jeito antigo */ }
  const ta = document.createElement('textarea')
  ta.value = texto; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('Não consegui copiar. Selecione o texto e copie manualmente.')
}

/** Painel da Rifinha — só ADM logado (mesma sessão do painel). */
export function RifinhaAdminPage() {
  usePagina('Rifinha (admin) | Elevva Pharma Shop')
  const { profile, loading } = useSession()
  const [oculto, alternarSaldo] = useSaldoOculto()
  const [dados, setDados] = useState<RifinhaNumero[] | null>(null)
  const [expiradas, setExpiradas] = useState<RifinhaExpirada[]>([])
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [liberar, setLiberar] = useState<RifinhaNumero | null>(null)
  const [limparAberto, setLimparAberto] = useState(false)
  const [confirmacao, setConfirmacao] = useState('')
  const [agindo, setAgindo] = useState(false)
  const [pix, setPix] = useState<PixConfig | null | undefined>(undefined)   // undefined = carregando
  const [pixAberto, setPixAberto] = useState(false)
  const [fTipo, setFTipo] = useState('telefone')
  const [fChave, setFChave] = useState('')
  const [fRecebedor, setFRecebedor] = useState('')
  const [fCidade, setFCidade] = useState('BRASIL')
  const [fBanco, setFBanco] = useState('')
  const [fContatoNome, setFContatoNome] = useState('')
  const [fContatoZap, setFContatoZap] = useState('')
  const [fErro, setFErro] = useState<string | null>(null)
  const [total, setTotal] = useState<number>(RIFINHA.total)   // quantidade de números da rifinha
  const [preco, setPreco] = useState<number>(RIFINHA.preco)   // preço por número (salvo no banco)
  const [precoAberto, setPrecoAberto] = useState(false)
  const [fPreco, setFPreco] = useState('')
  const [pErroPreco, setPErroPreco] = useState<string | null>(null)
  const [totalAberto, setTotalAberto] = useState(false)
  const [fTotal, setFTotal] = useState('')
  const [tErro, setTErro] = useState<string | null>(null)
  const [premios, setPremios] = useState<string[] | null>(null)      // null = ainda não editados (valem os padrão)
  const [premiosAberto, setPremiosAberto] = useState(false)
  const [fPremios, setFPremios] = useState<string[]>([])
  const [pErro, setPErro] = useState<string | null>(null)
  const isAdmin = profile?.role === 'admin'

  const seq = useRef(0)
  const [desatualizado, setDesatualizado] = useState(false)
  const carregar = useCallback(async (silencioso = false) => {
    const eu = ++seq.current   // resposta antiga não sobrescreve a mais nova
    if (!silencioso) { setBusy(true); setErro(null) }
    try {
      // a atualização automática só busca o que muda sozinho (a lista e as expiradas); Pix e prêmios só no carregamento normal
      const [l, c, pr, ex, tt, pp] = await Promise.allSettled(silencioso
        ? [api.rifinha.listar(), Promise.resolve(null), Promise.resolve(null), api.rifinha.expiradas(), Promise.resolve(null), Promise.resolve(null)]
        : [api.rifinha.listar(), api.rifinha.configObter(), api.rifinha.premios(), api.rifinha.expiradas(), api.rifinha.total(), api.rifinha.preco()])
      if (eu !== seq.current) return
      if (l.status === 'rejected') throw l.reason            // sem a lista não há o que mostrar
      setDados(l.value as RifinhaNumero[]); setDesatualizado(false)
      if (ex.status === 'fulfilled') setExpiradas(ex.value as RifinhaExpirada[])
      if (!silencioso && c.status === 'fulfilled') setPix(c.value as PixConfig | null)          // Pix e prêmios são opcionais: se falharem, o resto continua
      if (!silencioso && pr.status === 'fulfilled') setPremios(pr.value as string[] | null)
      if (!silencioso && tt.status === 'fulfilled' && typeof tt.value === 'number') setTotal(tt.value)
      if (!silencioso && pp.status === 'fulfilled' && typeof pp.value === 'number') setPreco(pp.value)
    }
    catch (e) { if (eu !== seq.current) return; if (silencioso) setDesatualizado(true); else setErro(e instanceof Error ? e.message : String(e)) }
    finally { if (!silencioso) setBusy(false) }
  }, [])
  useEffect(() => { if (isAdmin) carregar() }, [isAdmin, carregar])
  // reservas vencem sozinhas: a lista se atualiza a cada 15 s (e ao voltar para a aba)
  useEffect(() => {
    if (!isAdmin) return
    const t = setInterval(() => carregar(true), 15_000)
    const vis = () => { if (document.visibilityState === 'visible') carregar(true) }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [isAdmin, carregar])

  const dono = useMemo(() => new Map((dados ?? []).map((p) => [p.numero, p])), [dados])
  const reservados = dados?.length ?? 0
  const premiosAtuais = premios?.length ? premios : PREMIOS_PADRAO
  const pagos = (dados ?? []).filter((p) => p.pago).length

  if (loading) return <Spinner label="Carregando…" />
  if (!profile) return <Navigate to="/login" replace />
  if (!isAdmin) return <Navigate to="/painel/pedidos" replace />

  async function copiarModelo() {
    try {
      await copiar(modeloGrupo(dados ?? [], premiosAtuais, total, preco))
      toast.ok('Modelo copiado. É só colar no grupo.')
      setCopiado(true); setTimeout(() => setCopiado(false), 2500)
    } catch (e) { toast.err(e) }
  }
  async function alternarPago(p: RifinhaNumero) {
    setAgindo(true)
    try { await api.rifinha.marcarPago(p.numero, !p.pago); await carregar() }
    catch (e) { toast.err(e) } finally { setAgindo(false) }
  }
  async function reativar(e: RifinhaExpirada) {
    setAgindo(true)
    try {
      const r = await api.rifinha.reativar(e.id, true)
      if (r.ok) toast.ok(`Número ${pad2(e.numero)} de ${e.nome.split(' ')[0]} reativado como pago`)
      else toast.err(new Error(r.erro === 'numero_ocupado' ? `O número ${pad2(e.numero)} já foi reservado por outra pessoa.` : 'Essa reserva expirada não existe mais.'))
      await carregar()
    } catch (err) { toast.err(err) } finally { setAgindo(false) }
  }
  async function confirmarLiberar() {
    if (!liberar) return
    setAgindo(true)
    try { await api.rifinha.liberar(liberar.numero); toast.ok(`Número ${pad2(liberar.numero)} liberado`); setLiberar(null); await carregar() }
    catch (e) { toast.err(e) } finally { setAgindo(false) }
  }
  async function limparTudo() {
    if (agindo || confirmacao.trim().toUpperCase() !== 'LIMPAR') return
    setAgindo(true)
    try {
      const n = await api.rifinha.limpar()
      setLimparAberto(false); setConfirmacao('')
      toast.ok(n === 1 ? '1 número liberado' : `${n} números liberados`)
      await carregar()
    } catch (e) { toast.err(e) } finally { setAgindo(false) }
  }

  function abrirPreco() { setFPreco(String(preco).replace('.', ',')); setPErroPreco(null); setPrecoAberto(true) }
  async function salvarPreco() {
    const n = Number(fPreco.replace(/\./g, '').replace(',', '.'))
    if (!precoValido(n)) return setPErroPreco(`Escolha um valor entre ${brl(PRECO_MIN)} e ${brl(PRECO_MAX)}.`)
    setAgindo(true); setPErroPreco(null)
    try {
      const r = await api.rifinha.precoSalvar(n)
      if (!r.ok) return setPErroPreco('Escolha um valor entre R$ 1 e R$ 1.000.')
      setPreco(r.preco); setPrecoAberto(false); toast.ok(`Cada número agora custa ${brl(r.preco)}. Os já pagos continuam com o valor antigo.`)
    } catch (e) { setPErroPreco(e instanceof Error ? e.message : String(e)) } finally { setAgindo(false) }
  }
  function abrirTotal() { setFTotal(String(total)); setTErro(null); setTotalAberto(true) }
  async function salvarTotal() {
    const n = Number(fTotal)
    if (!Number.isInteger(n) || n < TOTAL_MIN || n > TOTAL_MAX) return setTErro(`Escolha um número inteiro de ${TOTAL_MIN} a ${TOTAL_MAX}.`)
    setAgindo(true); setTErro(null)
    try {
      const r = await api.rifinha.totalSalvar(n)
      if (!r.ok) {
        return setTErro(r.erro === 'abaixo_do_reservado'
          ? `O número ${pad2(r.maior ?? 0)} já está reservado. Para ter só ${n} números, libere antes os números acima de ${pad2(n)}, ou escolha pelo menos ${r.maior}.`
          : `Escolha um número inteiro de ${TOTAL_MIN} a ${TOTAL_MAX}.`)
      }
      setTotal(r.total); setTotalAberto(false); toast.ok(`A rifinha agora tem ${r.total} números`); await carregar()
    } catch (e) { setTErro(e instanceof Error ? e.message : String(e)) } finally { setAgindo(false) }
  }
  function abrirPremios() { setFPremios([...premiosAtuais]); setPErro(null); setPremiosAberto(true) }
  async function salvarPremios() {
    const lista = fPremios.map((t) => t.trim().replace(/\s+/g, ' '))
    if (lista.some((t) => t.length < 2)) return setPErro('Preencha todos os prêmios (mínimo 2 letras) ou remova os que não usar.')
    if (lista.some((t) => t.length > 120)) return setPErro('Cada prêmio pode ter até 120 caracteres.')
    setAgindo(true); setPErro(null)
    try { await api.rifinha.premiosSalvar(lista); toast.ok('Prêmios salvos'); setPremiosAberto(false); await carregar() }
    catch (e) { setPErro(e instanceof Error ? e.message : String(e)) } finally { setAgindo(false) }
  }
  function abrirPix() {
    setFTipo(pix?.tipo ?? 'telefone'); setFChave(pix ? (pix.tipo === 'telefone' ? maskPhone(pix.chave.replace(/^\+55/, '')) : pix.chave) : '')
    setFRecebedor(pix?.recebedor ?? ''); setFCidade(pix?.cidade ?? 'BRASIL'); setFBanco(pix?.banco ?? ''); setFContatoNome(pix?.contato_nome ?? ''); setFContatoZap(pix?.contato_whatsapp ? maskPhone(pix.contato_whatsapp.replace(/^55/, '')) : ''); setFErro(null); setPixAberto(true)
  }
  async function salvarPix() {
    const chave = normalizarChave(fTipo, fChave)
    if (!chaveValida(fTipo, chave)) return setFErro(`Chave inválida para o tipo "${rotuloTipo(fTipo)}". Confira e tente de novo.`)
    if (fRecebedor.trim().length < 2) return setFErro('Informe o nome de quem recebe.')
    if (!fCidade.trim()) return setFErro('Informe a cidade (pode ser BRASIL).')
    if (fContatoZap.trim() && !phoneOk(fContatoZap)) return setFErro('WhatsApp do comprovante inválido. Use DDD + número, ex.: (11) 95913-8332.')
    setAgindo(true); setFErro(null)
    try {
      await api.rifinha.configSalvar({ tipo: fTipo, chave, recebedor: fRecebedor.trim().toUpperCase().slice(0, 25), cidade: fCidade.trim().toUpperCase().slice(0, 15), banco: fBanco.trim() || null, contato_nome: fContatoNome.trim() || null, contato_whatsapp: fContatoZap.trim() ? '55' + brPhone(fContatoZap) : null })
      toast.ok('Pix salvo'); setPixAberto(false); await carregar()
    } catch (e) { setFErro(e instanceof Error ? e.message : String(e)) } finally { setAgindo(false) }
  }
  async function copiarPixTeste() {
    if (!pix) return
    try { await copiar(pixPayload(pix, preco)); toast.ok(`Código de teste de ${brl(preco)} copiado. Cole no app do seu banco para conferir o nome.`) }
    catch (e) { toast.err(e) }
  }
  /** Mensagem de cobrança com os números ainda não pagos dessa pessoa e o Pix já com o valor certo. */
  function linkCobrar(p: RifinhaNumero) {
    const dela = (dados ?? []).filter((x) => x.telefone === p.telefone && !x.pago)
    const total = dela.length * preco
    const nums = dela.map((x) => pad2(x.numero)).join(', ')
    const linhas = [`Olá, ${p.nome.split(' ')[0]}! 💜 Seus números da Rifinha estão reservados:`, '', `🎟️ ${nums}, total *${brl(total)}*`]
    if (pix) linhas.push('', '*Para pagar por Pix*', `Chave (${rotuloTipo(pix.tipo).toLowerCase()}): ${pix.chave}`, `Em nome de ${pix.recebedor}${pix.banco ? ` (${pix.banco})` : ''}`, '', 'Ou use o Pix copia e cola (o valor já vem preenchido):', pixPayload(pix, total))
    // prazo real: o que vence primeiro entre os números dela (reservas antigas, sem prazo, não recebem o aviso)
    const vencem = dela.map((x) => (x.expira_em ? Date.parse(x.expira_em) : NaN)).filter((t) => Number.isFinite(t))
    if (vencem.length) {
      const min = Math.max(1, Math.ceil((Math.min(...vencem) - Date.now()) / 60000))
      linhas.push('', `⏱️ A reserva vence em ${min} ${min === 1 ? 'minuto' : 'minutos'}, então pague logo para não perder seus números.`)
    }
    linhas.push('', pix?.contato_whatsapp
      ? `Depois de pagar, envie o comprovante para ${pix.contato_nome || 'nosso atendimento'}: https://wa.me/${pix.contato_whatsapp}`
      : 'Depois de pagar, me envia o comprovante por aqui, combinado?')
    return `https://wa.me/${waPhone(p.telefone)}?text=${encodeURIComponent(linhas.join('\n').replace(/\u00a0/g, ' '))}`
  }
  async function pagarTodos(p: RifinhaNumero) {
    const dela = (dados ?? []).filter((x) => x.telefone === p.telefone && !x.pago)
    setAgindo(true)
    try { await Promise.all(dela.map((x) => api.rifinha.marcarPago(x.numero, true))); toast.ok(`${dela.length} números de ${p.nome.split(' ')[0]} marcados como pagos`); await carregar() }
    catch (e) { toast.err(e); await carregar() } finally { setAgindo(false) }
  }

  const stats: [string, string][] = [
    ['Reservados', `${reservados}/${total}`],
    ['Pagos', String(pagos)],
    ['Recebido', oculto ? MASCARA : brl(pagos * preco)],
    ['A receber', oculto ? MASCARA : brl((reservados - pagos) * preco)],
  ]

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Link to="/painel/dashboard" className="text-sm text-white/50 underline">Voltar ao painel</Link>

      <header className="mt-5 flex items-center gap-4">
        <img src="/pwa-512x512.png" alt="" width={56} height={56} className="gold-ring size-14 shrink-0 rounded-full" />
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-wide text-gold">Rifinha</h1>
          <p className="text-sm text-white/55">{brl(preco)} por número · {total} números
            <button type="button" onClick={abrirPreco} className="ml-2 rounded-full px-2 py-0.5 text-xs font-medium text-cyan-200 underline underline-offset-2 hover:text-cyan-100">Alterar preço</button>
            <button type="button" onClick={abrirTotal} className="ml-2 rounded-full px-2 py-0.5 text-xs font-medium text-cyan-200 underline underline-offset-2 hover:text-cyan-100">Alterar quantidade</button>
          </p>
        </div>
      </header>

      <section aria-live="polite" className="glass relative mt-6 rounded-3xl p-5">
        <span className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f5cd6b]/70 to-transparent" />
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {stats.map(([rotulo, valor]) => (
            <div key={rotulo}>
              <dd className="font-display text-2xl font-bold tabular-nums text-gold">{dados ? valor : '–'}</dd>
              <dt className="mt-0.5 text-xs text-white/55">{rotulo}</dt>
            </div>
          ))}
        </dl>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button onClick={copiarModelo} disabled={!dados} className="flex-1">
            {copiado ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />} {copiado ? 'Copiado!' : 'Copiar modelo para o grupo'}
          </Button>
          <Button variant="ghost" onClick={() => carregar()} loading={busy}><RefreshCw className="size-4" /> Atualizar</Button>
        </div>
        <div className="mt-3 flex justify-center"><BotaoSaldo oculto={oculto} onClick={alternarSaldo} /></div>
      </section>

      {pix !== undefined && (
        <section className={cx('mt-4 rounded-2xl p-4 ring-1', pix ? 'bg-white/[.03] ring-white/10' : 'bg-amber-500/10 ring-amber-400/40')}>
          {pix ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-[10rem] flex-1">
                <div className="flex items-center gap-2 text-sm font-medium"><KeyRound className="size-4 text-[#ffd977]" aria-hidden="true" /> Pix configurado</div>
                <div className="mt-0.5 text-sm tabular-nums text-white/70">{rotuloTipo(pix.tipo)}: {pix.tipo === 'telefone' ? maskPhone(pix.chave.replace(/^\+55/, '')) : pix.chave}</div>
                <div className="text-xs text-white/50">{pix.recebedor}{pix.banco ? `, ${pix.banco}` : ''}</div>
                <div className="text-xs text-white/50">{pix.contato_whatsapp ? `Comprovante para ${pix.contato_nome || 'o contato'}, ${maskPhone(pix.contato_whatsapp.replace(/^55/, ''))}` : 'Comprovante: vai para o WhatsApp da loja'}</div>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={copiarPixTeste}><ClipboardCopy className="size-4" /> Pix de teste</Button>
                <Button variant="ghost" size="sm" onClick={abrirPix}><Pencil className="size-4" /> Editar</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-[10rem] flex-1 text-sm text-amber-100">Cadastre sua chave Pix. Sem ela, quem reservar não vê como pagar.</p>
              <Button size="sm" onClick={abrirPix}><KeyRound className="size-4" /> Configurar Pix</Button>
            </div>
          )}
        </section>
      )}

      <section className="mt-4 rounded-2xl bg-white/[.03] p-4 ring-1 ring-white/10">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium">Prêmios</h2>
          <Button variant="ghost" size="sm" onClick={abrirPremios}><Pencil className="size-4" /> Editar prêmios</Button>
        </div>
        <ol className="mt-2 flex flex-col gap-1.5">
          {premiosAtuais.map((t, i) => (
            <li key={i} className="flex items-start gap-2 text-sm text-white/75"><span aria-hidden="true">{MEDALHAS[i] ?? '🏅'}</span><span><strong className="font-medium text-white">{i + 1}º prêmio:</strong> {t}</span></li>
          ))}
        </ol>
      </section>

      {dados && reservados > 0 && <SorteadorRifinha dados={dados} premios={premiosAtuais} />}

      {desatualizado && !erro && <p role="status" className="mt-4 rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-100 ring-1 ring-amber-400/40">Sem conexão: a lista pode estar desatualizada. Tentando de novo…</p>}
      {erro && <p role="alert" className="mt-4 rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{erro}</p>}

      <div className="mt-4">
        {dados === null ? (erro ? null : <Spinner label="Carregando…" />) : (
          <Card className="p-0">
            <ol className="divide-y divide-white/5">
              {Array.from({ length: Math.max(total, (dados ?? []).reduce((m, p) => Math.max(m, p.numero), 0)) }, (_, i) => i + 1).map((n) => {
                const p = dono.get(n)
                return (
                  <li key={n} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                    <span className={cx('grid h-10 w-11 shrink-0 place-items-center rounded-lg text-base font-bold tabular-nums',
                      p ? 'bg-gradient-to-br from-[#f5cd6b] to-[#e9b949] text-[#1f0f24]' : 'bg-white/5 text-white/35 ring-1 ring-white/10')}>{pad2(n)}</span>
                    {p ? (
                      <>
                        <div className="min-w-[9rem] flex-1">
                          <div className="break-words font-medium leading-snug">{p.nome}</div>
                          <div className="whitespace-nowrap text-sm tabular-nums text-white/60">{maskPhone(p.telefone)}</div>
                          <div className="text-xs text-white/35">{dateTime(p.created_at)}
                            {!p.pago && (p.expira_em
                              ? <Contagem expira={p.expira_em} />
                              : <span className={cx('ml-1.5', Date.now() - new Date(p.created_at).getTime() > MAIS_DE_UM_DIA ? 'text-amber-300' : 'text-white/50')}>({idade(p.created_at)} sem pagar)</span>)}
                          </div>
                        </div>
                        <div className="ml-auto flex shrink-0 items-center gap-2">
                        {!p.pago && (
                          <a href={linkCobrar(p)} target="_blank" rel="noreferrer" aria-label={`Cobrar ${p.nome} no WhatsApp`} title="Cobrar no WhatsApp, com o Pix pronto"
                            className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30">
                            <WhatsAppIcon className="size-4" />
                          </a>
                        )}
                        {!p.pago && (dados ?? []).filter((x) => x.telefone === p.telefone && !x.pago).length > 1 && (
                          <button onClick={() => pagarTodos(p)} disabled={agindo} aria-label={`Marcar todos os números de ${p.nome} como pagos`} title="Marcar todos os números desta pessoa como pagos"
                            className="grid size-9 shrink-0 place-items-center rounded-full text-white/70 ring-1 ring-white/15 transition hover:bg-white/10 disabled:opacity-50">
                            <CheckCheck className="size-4" />
                          </button>
                        )}
                        <button onClick={() => alternarPago(p)} disabled={agindo} aria-pressed={p.pago}
                          aria-label={p.pago ? `Número ${pad2(n)} pago. Desmarcar` : `Marcar número ${pad2(n)} como pago`}
                          className={cx('flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition disabled:opacity-50',
                            p.pago ? 'bg-emerald-500/20 text-emerald-100 ring-emerald-400/50' : 'bg-white/5 text-white/70 ring-white/15 hover:bg-white/10')}>
                          <CheckCircle2 className="size-4" /> {p.pago ? 'Pago' : 'Reservado'}
                        </button>
                        <button onClick={() => setLiberar(p)} disabled={agindo} aria-label={`Liberar número ${pad2(n)}`} title="Liberar este número"
                          className="grid size-9 shrink-0 place-items-center rounded-full text-white/50 ring-1 ring-white/10 transition hover:bg-white/10 hover:text-white disabled:opacity-50">
                          <Undo2 className="size-4" />
                        </button>
                        </div>
                      </>
                    ) : <span className="text-sm text-white/35">Livre</span>}
                  </li>
                )
              })}
            </ol>
          </Card>
        )}
      </div>

      {expiradas.length > 0 && (
        <section aria-label="Reservas expiradas" className="mt-6 rounded-2xl bg-white/[.03] p-4 ring-1 ring-white/10">
          <h2 className="flex items-center gap-2 text-sm font-medium"><Clock className="size-4 text-rose-200" aria-hidden="true" /> Reservas expiradas (últimas 24 h)</h2>
          <p className="mt-1 text-xs text-white/50">Passaram de 5 minutos sem pagamento confirmado e o número voltou para a lista. Se a pessoa pagou em cima da hora, reative.</p>
          <ul className="mt-3 divide-y divide-white/5">
            {expiradas.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <span className="grid h-9 w-10 shrink-0 place-items-center rounded-lg bg-white/10 text-base font-bold tabular-nums text-white/60">{pad2(e.numero)}</span>
                <div className="min-w-[8rem] flex-1">
                  <div className="break-words text-sm font-medium leading-snug">{e.nome}</div>
                  <div className="whitespace-nowrap text-xs tabular-nums text-white/55">{maskPhone(e.telefone)} · expirou {idade(e.expirou_em)}</div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <a href={`https://wa.me/${waPhone(e.telefone)}?text=${encodeURIComponent(`Olá, ${e.nome.split(' ')[0]}! Sua reserva do número ${pad2(e.numero)} na Rifinha expirou ⏱️\nSe você já fez o Pix, me envia o comprovante que eu reativo agora. Se ainda quer participar, é só reservar de novo no site 😊`)}`}
                    target="_blank" rel="noreferrer" aria-label={`Falar com ${e.nome} no WhatsApp`}
                    className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30"><WhatsAppIcon className="size-4" /></a>
                  <Button size="sm" variant="ghost" onClick={() => reativar(e)} disabled={agindo} aria-label={`Reativar o número ${pad2(e.numero)} como pago`}><Undo2 className="size-4" /> Reativar pago</Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!reservados && (
        <div className="mt-6 flex justify-center">
          <Button variant="danger" size="sm" onClick={() => { setConfirmacao(''); setLimparAberto(true) }}><Trash2 className="size-4" /> Zerar rifinha</Button>
        </div>
      )}

      <Sheet open={precoAberto} onClose={() => !agindo && setPrecoAberto(false)} title="Preço por número">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-white/60">Quanto custa cada número. Vale na hora para o site e para o Pix dos próximos pagamentos. Os números já pagos mantêm o valor que tinham.</p>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-white/75">Valor (R$)</span>
            <Input inputMode="decimal" value={fPreco} onChange={(e) => setFPreco(e.target.value.replace(/[^\d,.]/g, '').slice(0, 9))} disabled={agindo} aria-describedby={pErroPreco ? 'preco-erro' : undefined} />
          </label>
          {pErroPreco && <p id="preco-erro" role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{pErroPreco}</p>}
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setPrecoAberto(false)} disabled={agindo}>Cancelar</Button>
            <Button className="flex-1" onClick={salvarPreco} loading={agindo}>Salvar</Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={totalAberto} onClose={() => !agindo && setTotalAberto(false)} title="Quantidade de números">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-white/60">Quantos números a rifinha vai ter (de {TOTAL_MIN} a {TOTAL_MAX}). Vale na hora para o site, o painel e o modelo do grupo. Não dá para ficar abaixo de um número já reservado.</p>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-white/75">Números</span>
            <Input inputMode="numeric" value={fTotal} onChange={(e) => setFTotal(e.target.value.replace(/\D/g, '').slice(0, 3))} disabled={agindo} aria-describedby={tErro ? 'total-erro' : undefined} />
          </label>
          <div className="flex flex-wrap gap-2">
            {[20, 30, 40, 50, 100].map((q) => (
              <button key={q} type="button" onClick={() => setFTotal(String(q))} disabled={agindo}
                className={cx('rounded-full px-3 py-1 text-sm ring-1 transition', fTotal === String(q) ? 'bg-cyan-400/15 text-cyan-100 ring-cyan-300' : 'bg-white/5 text-white/70 ring-white/15 hover:bg-white/10')}>{q}</button>
            ))}
          </div>
          {tErro && <p id="total-erro" role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{tErro}</p>}
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setTotalAberto(false)} disabled={agindo}>Cancelar</Button>
            <Button className="flex-1" onClick={salvarTotal} loading={agindo}>Salvar</Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={premiosAberto} onClose={() => !agindo && setPremiosAberto(false)} title="Editar prêmios">
        <div className="flex flex-col gap-3">
          <p className="text-sm text-white/60">Escreva o que vem depois de "1º prêmio:". Aparece na página da rifinha e no modelo do grupo.</p>
          {fPremios.map((t, i) => (
            <div key={i} className="flex items-start gap-2">
              <label className="block min-w-0 flex-1">
                <span className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-white/75"><span aria-hidden="true">{MEDALHAS[i] ?? '🏅'}</span> {i + 1}º prêmio</span>
                <Input value={t} onChange={(e) => setFPremios((l) => l.map((x, j) => (j === i ? e.target.value : x)))} maxLength={120} disabled={agindo} placeholder="Ex.: uma bolsa à escolha no site" />
              </label>
              {fPremios.length > 1 && (
                <button type="button" onClick={() => setFPremios((l) => l.filter((_, j) => j !== i))} disabled={agindo} aria-label={`Remover o ${i + 1}º prêmio`}
                  className="mt-7 grid size-9 shrink-0 place-items-center rounded-full text-white/50 ring-1 ring-white/10 hover:bg-white/10 hover:text-white disabled:opacity-50"><X className="size-4" /></button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {fPremios.length < MAX_PREMIOS && <Button variant="ghost" size="sm" onClick={() => setFPremios((l) => [...l, ''])} disabled={agindo}><Plus className="size-4" /> Adicionar prêmio</Button>}
            <Button variant="ghost" size="sm" onClick={() => setFPremios([...PREMIOS_PADRAO])} disabled={agindo}><Undo2 className="size-4" /> Voltar ao padrão</Button>
          </div>
          {pErro && <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{pErro}</p>}
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setPremiosAberto(false)} disabled={agindo}>Cancelar</Button>
            <Button className="flex-1" onClick={salvarPremios} loading={agindo}>Salvar prêmios</Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={pixAberto} onClose={() => !agindo && setPixAberto(false)} title="Chave Pix da rifinha">
        <div className="flex flex-col gap-4">
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-white/75">Tipo da chave</span>
            <Select value={fTipo} onChange={(e) => setFTipo(e.target.value)} disabled={agindo}>{TIPOS_PIX.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </label>
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-white/75">Chave</span>
            <Input value={fChave} onChange={(e) => setFChave(e.target.value)} disabled={agindo} autoComplete="off"
              placeholder={fTipo === 'telefone' ? '(11) 90000-0000' : fTipo === 'email' ? 'nome@email.com' : fTipo === 'aleatoria' ? 'chave aleatória' : 'somente números'} />
          </label>
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-white/75">Nome de quem recebe</span>
            <Input value={fRecebedor} onChange={(e) => setFRecebedor(e.target.value)} disabled={agindo} maxLength={25} placeholder="Como aparece no banco" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Cidade</span>
              <Input value={fCidade} onChange={(e) => setFCidade(e.target.value)} disabled={agindo} maxLength={15} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Banco (opcional)</span>
              <Input value={fBanco} onChange={(e) => setFBanco(e.target.value)} disabled={agindo} maxLength={40} placeholder="Mercado Pago" />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">Quem recebe o comprovante</span>
              <Input value={fContatoNome} onChange={(e) => setFContatoNome(e.target.value)} disabled={agindo} maxLength={40} placeholder="Eduardo" />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-white/75">WhatsApp dele(a)</span>
              <Input value={fContatoZap} onChange={(e) => setFContatoZap(maskPhone(e.target.value))} type="tel" inputMode="tel" disabled={agindo} placeholder="(11) 90000-0000" />
            </label>
          </div>
          <p className="-mt-2 text-xs text-white/45">Deixe o WhatsApp em branco para os comprovantes irem ao WhatsApp da loja.</p>
          {fErro && <p role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-400/40">{fErro}</p>}
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setPixAberto(false)} disabled={agindo}>Cancelar</Button>
            <Button className="flex-1" onClick={salvarPix} loading={agindo}>Salvar Pix</Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={!!liberar} onClose={() => !agindo && setLiberar(null)} title={`Liberar o número ${liberar ? pad2(liberar.numero) : ''}?`}>
        <p className="text-sm leading-relaxed text-white/75">
          O número {liberar && pad2(liberar.numero)} de <strong className="text-white">{liberar?.nome}</strong> volta a ficar disponível para qualquer pessoa reservar.
        </p>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => setLiberar(null)} disabled={agindo}>Cancelar</Button>
          <Button variant="danger" className="flex-1" onClick={confirmarLiberar} loading={agindo}>Liberar número</Button>
        </div>
      </Sheet>

      <Sheet open={limparAberto} onClose={() => !agindo && setLimparAberto(false)} title="Zerar a rifinha?">
        <p className="text-sm leading-relaxed text-white/75">
          Isso libera os <strong className="text-white">{reservados} números reservados</strong> e apaga nomes e telefones. <strong className="text-rose-200">Não dá para desfazer.</strong>
        </p>
        <p className="mt-2 text-sm text-white/55">Se ainda precisar da lista, use "Copiar modelo para o grupo" antes.</p>
        <label className="mt-5 block">
          <span className="mb-2 block text-sm font-medium text-white/75">Para confirmar, digite LIMPAR</span>
          <Input value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} autoComplete="off" autoCapitalize="characters" placeholder="LIMPAR" disabled={agindo} />
        </label>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => setLimparAberto(false)} disabled={agindo}>Cancelar</Button>
          <Button variant="danger" className="flex-1" onClick={limparTudo} loading={agindo} disabled={confirmacao.trim().toUpperCase() !== 'LIMPAR'}><Trash2 className="size-4" /> Zerar tudo</Button>
        </div>
      </Sheet>
    </div>
  )
}
