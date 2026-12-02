import { estaAEnviar } from '../../../convex/lib/pedido'
import { Ban, Loader2, Printer, RefreshCw, Tag, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { brl, dateTime, digits } from '../../lib/format'
import { Button, Field, Input, cx, toast } from '../../components/ui'
import type { EtiquetaPrevia, Order } from '../../lib/types'

const STATUS: Record<string, { label: string; cls: string }> = {
  gerando: { label: 'gerando…', cls: 'bg-white/10 text-white/70 ring-white/20' },
  pending: { label: 'aguardando pagamento', cls: 'bg-amber-400/15 text-amber-200 ring-amber-400/40' },
  released: { label: 'paga · pronta para postar', cls: 'bg-emerald-400/15 text-emerald-200 ring-emerald-400/40' },
  posted: { label: 'postada', cls: 'bg-sky-400/15 text-sky-200 ring-sky-400/40' },
  delivered: { label: 'entregue', cls: 'bg-sky-400/15 text-sky-200 ring-sky-400/40' },
  canceled: { label: 'cancelada', cls: 'bg-rose-500/15 text-rose-200 ring-rose-400/40' },
}

/** CPF 000.000.000-00 / CNPJ 00.000.000/0000-00 enquanto digita */
function maskDoc(v: string) {
  const d = digits(v).slice(0, 14)
  if (d.length <= 11) return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2')
}

/**
 * Etiqueta SuperFrete direto no pedido (só ADM, só Sedex/Jadlog).
 * 1) "Gerar etiqueta" mostra a prévia com o valor (não cobra nada) → 2) "Pagar e gerar" cria e paga com o saldo da carteira SuperFrete.
 */
export function EtiquetaBlock({ o, onChanged }: { o: Order; onChanged: () => void }) {
  const [aberto, setAberto] = useState(false)
  const [previa, setPrevia] = useState<EtiquetaPrevia | null>(null)
  const [erroPrevia, setErroPrevia] = useState('')
  const [doc, setDoc] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const paid = estaAEnviar(o.status)
  const temEtiqueta = !!o.etiqueta_id && o.etiqueta_status !== 'canceled'
  const st = o.etiqueta_status ? STATUS[o.etiqueta_status] : null

  useEffect(() => { setAberto(false); setPrevia(null); setErroPrevia(''); setDoc('') }, [o.id])

  async function abrirPrevia() {
    setAberto(true); setPrevia(null); setErroPrevia(''); setBusy('previa')
    try { setPrevia(await api.etiqueta('previa', o.id)) } catch (e: any) { setErroPrevia(e?.message ?? String(e)) } finally { setBusy(null) }
  }

  async function acao(nome: 'gerar' | 'pagar' | 'atualizar' | 'imprimir' | 'cancelar', extra?: { documento?: string; motivo?: string }) {
    setBusy(nome)
    // abre a aba antes da resposta (o navegador bloqueia janela aberta depois de esperar)
    const aba = nome === 'imprimir' ? window.open('', '_blank') : null
    try {
      const r = await api.etiqueta(nome, o.id, extra)
      if (nome === 'imprimir') {
        if (r.url && aba) aba.location.href = r.url
        else if (r.url) window.open(r.url, '_blank', 'noopener')
        return
      }
      if (r.aviso) toast.err(new Error(r.aviso))
      else toast.ok(nome === 'gerar' ? `Etiqueta gerada e paga${r.tracking ? ` · rastreio ${r.tracking}` : ''}`
        : nome === 'pagar' ? 'Etiqueta paga' : nome === 'cancelar' ? 'Etiqueta cancelada: o valor volta para a carteira SuperFrete'
        : `Atualizado: ${STATUS[r.status ?? '']?.label ?? r.status}${r.tracking ? ` · rastreio ${r.tracking}` : ''}`)
      setAberto(false); setPrevia(null)
      onChanged()
    } catch (e) { aba?.close(); toast.err(e) } finally { setBusy(null) }
  }

  const docDigits = digits(doc)
  const docOk = docDigits.length === 11 || docDigits.length === 14
  const precisaDoc = !previa?.documento_salvo
  const podeGerar = !!previa && (precisaDoc ? docOk : (docDigits.length === 0 || docOk))

  return (
    <div className="rounded-2xl bg-white/[.03] p-4 ring-1 ring-white/10">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium"><Tag className="size-4 text-cyan-300" /> Etiqueta SuperFrete</p>
        {st && o.etiqueta_id && <span className={cx('rounded-full px-2 py-0.5 text-[11px] ring-1', st.cls)}>{st.label}</span>}
      </div>

      {/* com etiqueta */}
      {temEtiqueta ? (
        <div className="flex flex-col gap-3 text-sm">
          <div className="grid gap-1 text-white/70">
            <span>{o.etiqueta_servico ?? 'Sedex'} · {brl(o.etiqueta_valor)} · sai de {o.envio_centro_nome ?? '—'}</span>
            {o.etiqueta_gerada_em && <span className="text-xs text-white/45">Gerada em {dateTime(o.etiqueta_gerada_em)}</span>}
            <span className="text-xs">Rastreio: {o.rastreio ? <b className="text-white">{o.rastreio}</b> : <span className="text-white/45">aparece quando a etiqueta for paga (toque em Atualizar)</span>}</span>
            {o.etiqueta_erro && o.etiqueta_status === 'pending' && <span className="text-xs text-amber-200">{o.etiqueta_erro}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {o.etiqueta_status === 'pending' && (
              <Button size="sm" loading={busy === 'pagar'} onClick={() => acao('pagar')}><Wallet className="size-4" /> Pagar etiqueta (saldo)</Button>
            )}
            {o.etiqueta_status !== 'pending' && o.etiqueta_status !== 'gerando' && (
              <Button size="sm" loading={busy === 'imprimir'} onClick={() => acao('imprimir')}><Printer className="size-4" /> Imprimir etiqueta</Button>
            )}
            <Button size="sm" variant="soft" loading={busy === 'atualizar'} onClick={() => acao('atualizar')}><RefreshCw className="size-4" /> Atualizar</Button>
            {['pending', 'released'].includes(String(o.etiqueta_status)) && (
              <Button size="sm" variant="ghost" loading={busy === 'cancelar'} className="text-rose-300"
                onClick={() => { if (confirm('Cancelar esta etiqueta no SuperFrete? O valor volta como crédito na carteira.')) acao('cancelar') }}>
                <Ban className="size-4" /> Cancelar etiqueta
              </Button>
            )}
          </div>
        </div>
      ) : !paid ? (
        <p className="text-xs text-white/50">Disponível depois de confirmar o pagamento do pedido.</p>
      ) : !o.envio_centro_id ? (
        <p className="text-xs text-amber-300">Escolha de qual centro sai o envio (bloco "Envio") para gerar a etiqueta.</p>
      ) : !aberto ? (
        <div className="flex flex-col gap-2">
          {o.etiqueta_status === 'canceled' && <p className="text-xs text-white/50">A etiqueta anterior foi cancelada. Você pode gerar outra.</p>}
          <Button size="sm" onClick={abrirPrevia}><Tag className="size-4" /> Gerar etiqueta</Button>
          <p className="text-[11px] text-white/40">Primeiro aparece o valor. Só é cobrado (do saldo da carteira SuperFrete) quando você confirmar.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {busy === 'previa' && <p className="flex items-center gap-2 text-white/60"><Loader2 className="size-4 animate-spin" /> Consultando o valor no SuperFrete…</p>}
          {erroPrevia && <p className="rounded-lg bg-rose-500/10 p-3 text-xs text-rose-100 ring-1 ring-rose-400/30">{erroPrevia}</p>}
          {previa && (
            <>
              <div className="grid gap-1 rounded-xl bg-white/[.04] p-3 text-xs text-white/70 ring-1 ring-white/10">
                <span><b className="text-white">{previa.servico}</b> · sai de {previa.centro} · até {previa.prazo_dias} {previa.prazo_dias === 1 ? 'dia útil' : 'dias úteis'}</span>
                <span>De: {previa.remetente}</span>
                <span>Para: {previa.destinatario}</span>
                <span>Conteúdo declarado: 1 item Personalizado · R$ 20,00</span>
                {previa.aviso_numero_centro && <span className="text-amber-200">{previa.aviso_numero_centro}</span>}
              </div>
              <Field label={precisaDoc ? 'CPF ou CNPJ do cliente (obrigatório)' : 'CPF ou CNPJ do cliente'}
                hint={precisaDoc ? 'Exigido pelo SuperFrete. Fica salvo para os próximos pedidos deste cliente.' : `Já salvo (${previa.documento_salvo}). Preencha só se quiser trocar.`}>
                <Input inputMode="numeric" value={maskDoc(doc)} onChange={(e) => setDoc(digits(e.target.value).slice(0, 14))} placeholder="000.000.000-00" aria-label="CPF ou CNPJ do cliente" />
              </Field>
              {docDigits.length > 0 && !docOk && <p className="-mt-2 text-xs text-amber-300">CPF tem 11 números e CNPJ tem 14.</p>}
              <div className="flex flex-wrap gap-2">
                <Button loading={busy === 'gerar'} disabled={!podeGerar}
                  onClick={() => { if (confirm(`Gerar a etiqueta ${previa.servico} e pagar ${brl(previa.valor)} com o saldo da carteira SuperFrete?`)) acao('gerar', docDigits ? { documento: docDigits } : undefined) }}>
                  <Wallet className="size-4" /> Pagar {brl(previa.valor)} e gerar
                </Button>
                <Button variant="ghost" onClick={() => setAberto(false)}>Voltar</Button>
              </div>
            </>
          )}
          {!previa && !busy && <Button variant="ghost" size="sm" onClick={() => setAberto(false)}>Voltar</Button>}
        </div>
      )}
    </div>
  )
}
