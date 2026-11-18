import { ArrowDown, ArrowUp, ExternalLink, ImagePlus, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../../lib/api'
import { useCatalog } from '../../lib/store'
import { DEFAULT_CONTENT, mergeContent, type SiteContent } from '../../lib/content'
import { SITE_ICONS, siteIcon } from '../../components/siteIcons'
import { Button, Card, Field, Input, Select, Spinner, Textarea, cx, toast } from '../../components/ui'

/** Editor de todo o conteúdo da página inicial e do rodapé. */
export function ContentPage() {
  const reload = useCatalog((s) => s.load)
  const [c, setC] = useState<SiteContent | null>(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.getSettings().then((s) => { const m = mergeContent(s.conteudo); setC(m); setSaved(JSON.stringify(m)) })
  }, [])
  if (!c) return <Spinner />
  const dirty = JSON.stringify(c) !== saved
  const up = <K extends keyof SiteContent>(k: K, v: SiteContent[K]) => setC({ ...c, [k]: v })

  async function save() {
    setBusy(true)
    try {
      await api.saveSettings({ conteudo: c! })
      setSaved(JSON.stringify(c)); await reload(); toast.ok('Site atualizado')
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  async function uploadHero(f: File | undefined) {
    if (!f) return
    setBusy(true)
    try { up('hero_imagem', await api.uploadSiteImage(f)); toast.ok('Imagem enviada — clique em Salvar') }
    catch (e) { toast.err(e) } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl">Conteúdo do site</h1>
          <p className="text-sm text-white/50">Edite os textos, selos e seções da página inicial. Produtos ficam em “Produtos”.</p>
        </div>
        <a href="/" target="_blank" rel="noreferrer"><Button variant="ghost" size="sm"><ExternalLink className="size-4" /> Ver site</Button></a>
      </div>

      <Section title="Abertura (topo da página)">
        <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
          <div className="flex flex-col items-center gap-2">
            <img src={c.hero_imagem || '/elevva-512.webp'} alt="" className="size-28 rounded-full object-cover gold-ring" />
            <label className="cursor-pointer text-xs text-cyan-300 underline">
              <ImagePlus className="mr-1 inline size-3.5" />Trocar imagem
              <input type="file" accept="image/*" className="hidden" onChange={(e) => uploadHero(e.target.files?.[0])} />
            </label>
            {c.hero_imagem && <button className="text-xs text-white/40 underline" onClick={() => up('hero_imagem', '')}>Usar o logo</button>}
          </div>
          <div className="grid gap-3">
            <Field label="Selo acima do título"><Input value={c.hero_selo} onChange={(e) => up('hero_selo', e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Título — início"><Input value={c.hero_titulo_inicio} onChange={(e) => up('hero_titulo_inicio', e.target.value)} /></Field>
              <Field label="Palavra com brilho"><Input value={c.hero_titulo_destaque} onChange={(e) => up('hero_titulo_destaque', e.target.value)} /></Field>
              <Field label="Título — continuação"><Input value={c.hero_titulo_meio} onChange={(e) => up('hero_titulo_meio', e.target.value)} /></Field>
              <Field label="Final em dourado"><Input value={c.hero_titulo_final} onChange={(e) => up('hero_titulo_final', e.target.value)} /></Field>
            </div>
            <p className="rounded-xl bg-white/[.03] px-3 py-2 font-display text-sm">
              {c.hero_titulo_inicio} <span className="shimmer">{c.hero_titulo_destaque}</span> {c.hero_titulo_meio} <span className="text-gold">{c.hero_titulo_final}</span>
            </p>
          </div>
        </div>
        <Field label="Texto de apoio"><Textarea value={c.hero_subtitulo} onChange={(e) => up('hero_subtitulo', e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Botão principal" hint="vazio = esconder"><Input value={c.hero_botao_principal} onChange={(e) => up('hero_botao_principal', e.target.value)} /></Field>
          <Field label="Botão de cotar o frete" hint="vazio = esconder"><Input value={c.hero_frete_titulo} onChange={(e) => up('hero_frete_titulo', e.target.value)} /></Field>
          <Field label="Link pequeno" hint="vazio = esconder"><Input value={c.hero_link} onChange={(e) => up('hero_link', e.target.value)} /></Field>
        </div>
      </Section>

      <Section title="Selos da abertura (até 3)">
        <ListEditor items={c.selos} max={3} onChange={(v) => up('selos', v)} make={() => ({ icone: 'sparkles', titulo: 'Novo selo', sub: '' })}
          render={(s, set) => (
            <div className="grid flex-1 grid-cols-[8rem_1fr_1fr] gap-2">
              <IconSelect value={s.icone} onChange={(icone) => set({ ...s, icone })} />
              <Input placeholder="Título" value={s.titulo} onChange={(e) => set({ ...s, titulo: e.target.value })} />
              <Input placeholder="Subtítulo" value={s.sub} onChange={(e) => set({ ...s, sub: e.target.value })} />
            </div>
          )} />
      </Section>

      <Section title="Faixa animada" toggle={{ on: c.mostrar_faixa, set: (v) => up('mostrar_faixa', v) }}>
        <ListEditor items={c.faixa_itens} onChange={(v) => up('faixa_itens', v)} make={() => 'Novo item'}
          render={(s, set) => <Input className="flex-1" value={s} onChange={(e) => set(e.target.value)} />} />
      </Section>

      <Section title="Pilares (cards de confiança)" toggle={{ on: c.mostrar_pilares, set: (v) => up('mostrar_pilares', v) }}>
        <ListEditor items={c.pilares} max={6} onChange={(v) => up('pilares', v)} make={() => ({ icone: 'star', titulo: 'Novo pilar', texto: '' })}
          render={(p, set) => (
            <div className="grid flex-1 gap-2">
              <div className="grid grid-cols-[8rem_1fr] gap-2">
                <IconSelect value={p.icone} onChange={(icone) => set({ ...p, icone })} />
                <Input placeholder="Título" value={p.titulo} onChange={(e) => set({ ...p, titulo: e.target.value })} />
              </div>
              <Textarea className="min-h-16" placeholder="Texto" value={p.texto} onChange={(e) => set({ ...p, texto: e.target.value })} />
            </div>
          )} />
      </Section>

      <Section title="Em destaque (carrossel de produtos)" toggle={{ on: c.mostrar_destaques, set: (v) => up('mostrar_destaques', v) }}>
        <p className="text-sm text-white/55">Mostra na tela inicial os produtos marcados como destaque (ou com preço por quantidade).</p>
      </Section>

      <Section title="Chamada para rolar" toggle={{ on: c.mostrar_role, set: (v) => up('mostrar_role', v) }}>
        <Input value={c.role_texto} onChange={(e) => up('role_texto', e.target.value)} />
      </Section>

      <Section title="Título do catálogo">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Selo"><Input value={c.catalogo_selo} onChange={(e) => up('catalogo_selo', e.target.value)} /></Field>
          <Field label="Título"><Input value={c.catalogo_titulo} onChange={(e) => up('catalogo_titulo', e.target.value)} /></Field>
          <Field label="Palavra com brilho"><Input value={c.catalogo_titulo_destaque} onChange={(e) => up('catalogo_titulo_destaque', e.target.value)} /></Field>
        </div>
        <Field label="Subtítulo"><Input value={c.catalogo_subtitulo} onChange={(e) => up('catalogo_subtitulo', e.target.value)} /></Field>
      </Section>

      <Section title="Rodapé e redes">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nome no rodapé" hint="1ª palavra em dourado, resto em roxo"><Input value={c.rodape_nome} onChange={(e) => up('rodape_nome', e.target.value)} /></Field>
          <Field label="Slogan"><Input value={c.rodape_slogan} onChange={(e) => up('rodape_slogan', e.target.value)} /></Field>
          <Field label="Instagram" hint="ex.: @elevvapharma — vazio = esconder"><Input value={c.instagram} onChange={(e) => up('instagram', e.target.value)} /></Field>
          <Field label="WhatsApp do rodapé" hint="vem de Configurações › WhatsApp da loja"><Input disabled value="(Configurações)" /></Field>
        </div>
        <Field label="Texto extra (horário, endereço, CNPJ…)"><Textarea value={c.rodape_texto_extra} onChange={(e) => up('rodape_texto_extra', e.target.value)} /></Field>
      </Section>

      <div className="fixed inset-x-0 bottom-16 z-30 px-4 lg:bottom-4 lg:left-64">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 rounded-2xl bg-panel/95 p-3 shadow-2xl ring-1 ring-white/10 backdrop-blur">
          <button className="flex items-center gap-1 text-xs text-white/50 hover:text-white" onClick={() => { if (confirm('Voltar todos os textos ao padrão?')) setC({ ...DEFAULT_CONTENT }) }}>
            <RotateCcw className="size-3.5" /> Restaurar padrão
          </button>
          <span className={cx('text-xs', dirty ? 'text-amber-300' : 'text-white/40')}>{dirty ? 'Alterações não salvas' : 'Tudo salvo'}</span>
          <Button loading={busy} disabled={!dirty} onClick={save}><Save className="size-4" /> Salvar</Button>
        </div>
      </div>
    </div>
  )
}

function Section({ title, children, toggle }: { title: string; children: ReactNode; toggle?: { on: boolean; set: (v: boolean) => void } }) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-sm tracking-wider text-white/80">{title}</h2>
        {toggle && (
          <button onClick={() => toggle.set(!toggle.on)} role="switch" aria-checked={toggle.on}
            className={cx('flex items-center gap-2 text-xs', toggle.on ? 'text-cyan-200' : 'text-white/40')}>
            {toggle.on ? 'Visível' : 'Oculto'}
            <span className={cx('relative h-5 w-9 rounded-full transition', toggle.on ? 'bg-cyan-400/60' : 'bg-white/15')}>
              <span className={cx('absolute top-0.5 size-4 rounded-full bg-white transition-all', toggle.on ? 'left-4.5' : 'left-0.5')} />
            </span>
          </button>
        )}
      </div>
      {(!toggle || toggle.on) && children}
    </Card>
  )
}

function IconSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const Icon = siteIcon(value)
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-cyan-300" />
      <Select className="pl-9" value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(SITE_ICONS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </Select>
    </div>
  )
}

function ListEditor<T>({ items, onChange, render, make, max }: {
  items: T[]; onChange: (v: T[]) => void; render: (item: T, set: (v: T) => void) => ReactNode; make: () => T; max?: number
}) {
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= items.length) return
    const n = [...items]; [n[i], n[j]] = [n[j], n[i]]; onChange(n)
  }
  return (
    <div className="flex flex-col gap-2">
      {items.map((it, i) => (
        <div key={i} className="flex items-start gap-2 rounded-xl bg-white/[.02] p-2 ring-1 ring-white/5">
          {render(it, (v) => onChange(items.map((x, k) => (k === i ? v : x))))}
          <div className="flex shrink-0 flex-col">
            <button className="p-1 text-white/40 hover:text-white disabled:opacity-20" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir"><ArrowUp className="size-4" /></button>
            <button className="p-1 text-white/40 hover:text-white disabled:opacity-20" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Descer"><ArrowDown className="size-4" /></button>
          </div>
          <button className="p-2 text-white/40 hover:text-rose-300" onClick={() => onChange(items.filter((_, k) => k !== i))} aria-label="Remover"><Trash2 className="size-4" /></button>
        </div>
      ))}
      {(!max || items.length < max) && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => onChange([...items, make()])}><Plus className="size-4" /> Adicionar</Button>
      )}
    </div>
  )
}
