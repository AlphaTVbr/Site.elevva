import { CalendarX, Clock, Plus, Trash2, Truck } from 'lucide-react'
import { WhatsAppIcon } from '../../components/BrandIcons'
import { useEffect, useState, type ReactNode } from 'react'
import { api, isDemo } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { digits, maskPhone } from '../../lib/format'
import { CONTACT_VARS, DEFAULT_CONTACT_TEMPLATE } from '../../lib/whatsapp'
import { resetDemo } from '../../lib/api/demoApi'
import { Button, Card, Field, Input, Select, Spinner, Textarea, cx, toast } from '../../components/ui'
import { PushCard } from './PushCard'
import type { BusinessClosure, Settings } from '../../lib/types'
import { CONFIG_PADRAO } from '../../../convex/lib/configuracoes'

const DIAS: [string, string][] = [['1', 'Segunda'], ['2', 'Terça'], ['3', 'Quarta'], ['4', 'Quinta'], ['5', 'Sexta'], ['6', 'Sábado'], ['7', 'Domingo']]

export function SettingsPage() {
  const reload = useCatalog((s) => s.load)
  const [s, setS] = useState<Settings | null>(null)
  const [closures, setClosures] = useState<BusinessClosure[]>([])
  const [novoDia, setNovoDia] = useState('')
  const [novoDesc, setNovoDesc] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.getSettings().then(setS); api.listClosures().then(setClosures).catch(() => {}) }, [])
  if (!s) return <Spinner />
  const up = (k: keyof Settings, v: any) => setS({ ...s, [k]: v })
  const horario = s.horario_comercial ?? {}
  const setDia = (d: string, v: { abre: string; fecha: string } | null) => {
    const h = { ...horario }
    if (v) h[d] = v; else delete h[d]
    up('horario_comercial', h)
  }

  async function save() {
    for (const [d, v] of Object.entries(horario)) {
      if (!v.abre || !v.fecha || v.fecha <= v.abre) return toast.err(`Horário de ${DIAS.find((x) => x[0] === d)?.[1]}: o fechamento precisa ser depois da abertura`)
    }
    setBusy(true)
    try {
      await api.saveSettings({
        nome_loja: s!.nome_loja, whatsapp_loja: digits(s!.whatsapp_loja), reserva_horas: Number(s!.reserva_horas),
        max_parcelas: Number(s!.max_parcelas), resumo_diario_hora: Number(s!.resumo_diario_hora ?? CONFIG_PADRAO.resumo_diario_hora),
        horario_comercial: horario, push_fora_horario: !!s!.push_fora_horario,
        lembrete_assumir_min: Number(s!.lembrete_assumir_min ?? CONFIG_PADRAO.lembrete_assumir_min),
        fator_rota: Number(s!.fator_rota ?? CONFIG_PADRAO.fator_rota), cotacao_cache_min: Number(s!.cotacao_cache_min ?? CONFIG_PADRAO.cotacao_cache_min),
        frete_provedor: s!.frete_provedor ?? 'superfrete', frete_simular_falha: s!.frete_simular_falha ?? 'nenhuma',
        frete_preco_teste: !!s!.frete_preco_teste, mensagem_contato: s!.mensagem_contato || DEFAULT_CONTACT_TEMPLATE,
        uber_margem_pct: Number(s!.uber_margem_pct ?? CONFIG_PADRAO.uber_margem_pct), uber_cache_min: Number(s!.uber_cache_min ?? CONFIG_PADRAO.uber_cache_min),
      })
      reload(); toast.ok('Configurações salvas')
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  async function addClosure() {
    if (!novoDia) return toast.err('Escolha a data')
    try { await api.saveClosure({ dia: novoDia, descricao: novoDesc || 'Fechado' }); setClosures(await api.listClosures()); setNovoDia(''); setNovoDesc(''); toast.ok('Dia fechado adicionado') }
    catch (e) { toast.err(e) }
  }

  const testeLigado = s.frete_preco_teste || (s.frete_simular_falha && s.frete_simular_falha !== 'nenhuma')

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="font-display text-2xl">Configurações</h1>
      <PushCard />

      <Section title="Loja">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nome da loja" className="col-span-2"><Input value={s.nome_loja} onChange={(e) => up('nome_loja', e.target.value)} /></Field>
          <Field label="WhatsApp da loja" className="col-span-2" hint="Aparece no rodapé do site"><Input inputMode="tel" value={maskPhone(s.whatsapp_loja)} onChange={(e) => up('whatsapp_loja', digits(e.target.value))} /></Field>
          <Field label="Reserva de estoque (horas)" hint="Contadas só no horário comercial"><Input inputMode="decimal" value={s.reserva_horas} onChange={(e) => up('reserva_horas', e.target.value)} /></Field>
          <Field label="Máximo de parcelas"><Input inputMode="numeric" value={s.max_parcelas} onChange={(e) => up('max_parcelas', e.target.value)} /></Field>
          <Field label="Resumo do dia (push) às" className="col-span-2" hint="Todas as ADMs recebem o total do dia nesse horário">
            <Select value={s.resumo_diario_hora ?? CONFIG_PADRAO.resumo_diario_hora} onChange={(e) => up('resumo_diario_hora', Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </Select>
          </Field>
        </div>
      </Section>

      <Section title="Horário comercial" icon={<Clock className="size-4" />}>
        <p className="mb-3 text-xs text-white/50">Fuso de São Paulo. Usado na tela de agradecimento, na contagem da reserva e no tempo até o primeiro contato.</p>
        <div className="flex flex-col gap-2">
          {DIAS.map(([d, label]) => {
            const v = horario[d]
            return (
              <div key={d} className="flex flex-wrap items-center gap-3 rounded-xl bg-white/[.03] px-3 py-2 ring-1 ring-white/5">
                <label className="flex w-28 items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!v} onChange={(e) => setDia(d, e.target.checked ? { abre: '09:00', fecha: '18:00' } : null)} /> {label}
                </label>
                {v ? (
                  <div className="flex items-center gap-2 text-sm">
                    <Input type="time" aria-label={`${label}: abre às`} className="!h-9 w-28" value={v.abre} onChange={(e) => setDia(d, { ...v, abre: e.target.value })} />
                    <span className="text-white/40">às</span>
                    <Input type="time" aria-label={`${label}: fecha às`} className="!h-9 w-28" value={v.fecha} onChange={(e) => setDia(d, { ...v, fecha: e.target.value })} />
                  </div>
                ) : <span className="text-xs text-white/40">fechado</span>}
              </div>
            )
          })}
        </div>
        <div className="mt-4">
          <p className="mb-2 flex items-center gap-1 text-sm font-medium"><CalendarX className="size-4" /> Feriados e dias fechados</p>
          <div className="flex flex-wrap gap-2">
            <Input type="date" aria-label="Data do feriado ou dia fechado" className="w-44" value={novoDia} onChange={(e) => setNovoDia(e.target.value)} />
            <Input className="min-w-40 flex-1" placeholder="Descrição (ex.: Natal)" value={novoDesc} onChange={(e) => setNovoDesc(e.target.value)} />
            <Button variant="soft" onClick={addClosure}><Plus className="size-4" /> Adicionar</Button>
          </div>
          <ul className="mt-2 flex flex-col gap-1">
            {closures.map((c) => (
              <li key={c.dia} className="flex items-center justify-between rounded-lg bg-white/[.03] px-3 py-1.5 text-sm">
                <span>{new Date(c.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} · {c.descricao}</span>
                <button aria-label="Remover" className="text-rose-300" onClick={async () => { try { await api.deleteClosure(c.dia); setClosures(await api.listClosures()) } catch (e) { toast.err(e) } }}><Trash2 className="size-4" /></button>
              </li>
            ))}
            {closures.length === 0 && <li className="text-xs text-white/40">Nenhum dia fechado cadastrado.</li>}
          </ul>
        </div>
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={!!s.push_fora_horario} onChange={(e) => up('push_fora_horario', e.target.checked)} />
          <span>Enviar push de pedido novo fora do horário comercial<br /><span className="text-xs text-white/40">Desligado: o aviso chega na próxima abertura.</span></span>
        </label>
        <Field label="Lembrete se ninguém assumir (minutos de horário comercial)" className="mt-3" hint="Push para todas as ADMs quando um pedido do site fica esse tempo sem ninguém assumir.">
          <Input inputMode="numeric" className="w-32" value={s.lembrete_assumir_min ?? CONFIG_PADRAO.lembrete_assumir_min} onChange={(e) => up('lembrete_assumir_min', e.target.value)} />
        </Field>
      </Section>

      <Section title="Mensagem do botão “Chamar no WhatsApp”" icon={<WhatsAppIcon className="size-4" />}>
        <Textarea aria-label="Texto da mensagem do botão Chamar no WhatsApp" className="min-h-48 font-mono text-xs" value={s.mensagem_contato ?? DEFAULT_CONTACT_TEMPLATE} onChange={(e) => up('mensagem_contato', e.target.value)} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {CONTACT_VARS.map(([k, d]) => (
            <button key={k} type="button" title={d} onClick={() => up('mensagem_contato', (s.mensagem_contato ?? '') + k)}
              className="rounded-md bg-white/5 px-2 py-0.5 font-mono text-[11px] text-cyan-200 ring-1 ring-white/10 hover:bg-white/10">{k}</button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-white/40">Toque numa variável para inserir. Ela é trocada pelos dados do pedido quando a responsável abre o WhatsApp.</p>
      </Section>

      <Section title="Frete" icon={<Truck className="size-4" />}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Fator de rota" hint="Linha reta × fator ≈ trajeto real (1,3 recomendado)"><Input inputMode="decimal" value={s.fator_rota ?? CONFIG_PADRAO.fator_rota} onChange={(e) => up('fator_rota', e.target.value.replace(',', '.'))} /></Field>
          <Field label="Guardar cotação por (min)"><Input inputMode="numeric" value={s.cotacao_cache_min ?? CONFIG_PADRAO.cotacao_cache_min} onChange={(e) => up('cotacao_cache_min', e.target.value)} /></Field>
          <Field label="Provedor do Sedex" className="col-span-2">
            <Select value={s.frete_provedor ?? 'superfrete'} onChange={(e) => up('frete_provedor', e.target.value)}>
              <option value="superfrete">SuperFrete (recomendado)</option><option value="melhorenvio">Melhor Envio</option>
            </Select>
          </Field>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label="Margem sobre o preço Uber (%)" hint="Cobre a variação do preço do motoboy. Ex.: Uber R$ 20 + 15 % = R$ 23 (arredonda para cima a R$ 0,50).">
            <Input inputMode="decimal" value={s.uber_margem_pct ?? CONFIG_PADRAO.uber_margem_pct} onChange={(e) => up('uber_margem_pct', e.target.value.replace(',', '.'))} />
          </Field>
          <Field label="Guardar cotação Uber por (min)" hint="O preço da Uber muda o tempo todo e vale ~15 min. 0 = consulta sempre.">
            <Input inputMode="numeric" value={s.uber_cache_min ?? CONFIG_PADRAO.uber_cache_min} onChange={(e) => up('uber_cache_min', e.target.value)} />
          </Field>
        </div>
        <p className="mt-2 text-[11px] text-white/40">O preço do motoboy vem da Uber Direct (UBER_CLIENT_ID, UBER_CLIENT_SECRET e UBER_CUSTOMER_ID no Convex); sem elas, o motoboy fica "a combinar". O raio do motoboy é de cada centro (em Centros de envio). O token do provedor fica guardado no servidor (painel do Convex › Settings › Environment Variables), nunca no site.</p>
        <div className={cx('mt-4 rounded-xl p-3 ring-1', testeLigado ? 'bg-amber-400/10 ring-amber-400/40' : 'bg-white/[.03] ring-white/10')}>
          <p className="mb-2 text-sm font-medium">Modo de teste {testeLigado && <span className="text-amber-300">— LIGADO</span>}</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!s.frete_preco_teste} onChange={(e) => up('frete_preco_teste', e.target.checked)} /> Preço do Sedex e do motoboy (Uber) simulado pela distância (sem chamar o provedor nem a Uber)</label>
          <Field label="Simular falha" className="mt-2">
            <Select value={s.frete_simular_falha ?? 'nenhuma'} onChange={(e) => up('frete_simular_falha', e.target.value)}>
              <option value="nenhuma">Nenhuma (produção)</option>
              <option value="coordenadas">Falha ao localizar o CEP</option>
              <option value="primeiro_centro">Falha na cotação do 1º centro</option>
              <option value="todos_centros">Falha na cotação de todos os centros</option>
            </Select>
          </Field>
          <p className="mt-1 text-[11px] text-white/40">Desligue tudo antes de vender de verdade.</p>
        </div>
      </Section>

      <Button loading={busy} onClick={save}>Salvar configurações</Button>

      {isDemo && (
        <Card className="text-sm">
          <p className="mb-2 text-white/60">Modo demonstração: apagar pedidos e voltar aos dados iniciais.</p>
          <Button variant="danger" size="sm" onClick={() => { if (confirm('Zerar todos os dados da demonstração?')) { resetDemo(); location.reload() } }}>Zerar demonstração</Button>
        </Card>
      )}
    </div>
  )
}

function Section({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <h2 className="mb-3 flex items-center gap-2 font-display text-sm tracking-wider text-white/80">{icon}{title}</h2>
      {children}
    </Card>
  )
}
