// Conteúdo editável do site (Painel ADM › Conteúdo do site). Tudo tem um padrão;
// o que o ADM salvar sobrescreve campo a campo.
import { useCatalog } from './store'

export interface Pillar { icone: string; titulo: string; texto: string }
export interface Badge { icone: string; titulo: string; sub: string }

export interface SiteContent {
  hero_selo: string
  hero_titulo_inicio: string
  hero_titulo_destaque: string
  hero_titulo_meio: string
  hero_titulo_final: string
  hero_subtitulo: string
  hero_botao_principal: string
  hero_botao_secundario: string   // sem uso desde que o botão "Abrir carrinho" virou o campo de frete (mantido para não quebrar conteúdo salvo)
  hero_frete_titulo: string
  hero_link: string
  hero_imagem: string // vazio = logo da marca
  selos: Badge[]
  mostrar_faixa: boolean
  faixa_itens: string[]
  mostrar_pilares: boolean
  mostrar_destaques: boolean
  pilares: Pillar[]
  mostrar_role: boolean
  role_texto: string
  catalogo_selo: string
  catalogo_titulo: string
  catalogo_titulo_destaque: string
  catalogo_subtitulo: string
  rodape_nome: string
  rodape_slogan: string
  rodape_texto_extra: string
  instagram: string
}

export const DEFAULT_CONTENT: SiteContent = {
  hero_selo: 'CATÁLOGO ELEVVA PHARMA',
  hero_titulo_inicio: 'Sua próxima',
  hero_titulo_destaque: 'evolução',
  hero_titulo_meio: 'começa',
  hero_titulo_final: 'aqui.',
  hero_subtitulo: 'Autenticidade e procedência em cada escolha, com transparência e agilidade no atendimento.',
  hero_botao_principal: 'Visualizar catálogo',
  hero_botao_secundario: 'Abrir carrinho',
  hero_frete_titulo: 'Calcular frete pelo CEP',
  hero_link: 'Conheça o catálogo →',
  hero_imagem: '',
  selos: [
    { icone: 'shield', titulo: 'Autêntico', sub: 'procedência' },
    { icone: 'zap', titulo: 'Pix ou cartão', sub: 'parcelado' },
    { icone: 'truck', titulo: 'Motoboy', sub: 'na região' },
  ],
  mostrar_faixa: true,
  faixa_itens: ['Autenticidade', 'Procedência', 'Pix ou cartão', 'Motoboy na região', 'Envio para todo o Brasil', 'Atendimento no WhatsApp'],
  mostrar_pilares: true,
  mostrar_destaques: true,
  pilares: [
    { icone: 'badge', titulo: 'Verificação de autenticidade', texto: 'Conferência de segurança, apresentação e procedência para uma compra com mais confiança.' },
    { icone: 'scale', titulo: 'Transparência', texto: 'Preços claros e fixos, apresentação detalhada e resumo completo do pedido antes de confirmar.' },
    { icone: 'message', titulo: 'Agilidade no atendimento', texto: 'Atendimento direto pelo WhatsApp e entrega por motoboy na região ou envio para todo o Brasil.' },
  ],
  mostrar_role: true,
  role_texto: 'ROLE PARA CONTINUAR — ENCONTRE SUA PRÓXIMA ESCOLHA',
  catalogo_selo: 'Catálogo',
  catalogo_titulo: 'Catálogo de',
  catalogo_titulo_destaque: 'produtos',
  catalogo_subtitulo: 'Encontre produtos por apresentação e preço.',
  rodape_nome: 'ELEVVA PHARMA',
  rodape_slogan: 'Sua evolução começa com uma escolha.',
  rodape_texto_extra: '',
  instagram: '',
}

export function mergeContent(saved?: Partial<SiteContent> | null): SiteContent {
  const out = { ...DEFAULT_CONTENT }
  for (const [k, v] of Object.entries(saved ?? {})) {
    if (v !== undefined && v !== null) (out as any)[k] = v
  }
  return out
}

export function useContent(): SiteContent {
  const settings = useCatalog((s) => s.settings)
  return mergeContent(settings?.conteudo)
}
