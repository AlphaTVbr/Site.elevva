/**
 * Configurações da loja: valores iniciais, o que o painel pode mudar e os limites de cada campo.
 * Regras puras usadas pelo servidor (painel e PK Assistente), pela tela de Configurações e pelo modo demonstração.
 */
import type { Doc } from '../_generated/dataModel'
import { digitos } from './regras'

type Config = Omit<Doc<'settings'>, '_id' | '_creationTime'>

/** Valores iniciais das configurações. */
export const CONFIG_PADRAO = {
  nome_loja: 'Elevva Pharma Shop', whatsapp_loja: '', origem_cep: '', origem_cidade: '', origem_uf: '',
  origem_lat: null, origem_lng: null, raio_motoboy_km: 40, reserva_horas: 4, max_parcelas: 12, conteudo: {},
  resumo_diario_hora: 21, resumo_enviado_em: null, fator_rota: 1.3, cotacao_cache_min: 10, frete_provedor: 'superfrete' as const,
  frete_simular_falha: 'nenhuma' as const, frete_preco_teste: false,
  horario_comercial: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), { abre: '07:00', fecha: '21:00' }])),
  centro_padrao_id: null, push_fora_horario: true, mensagem_contato: '', lembrete_assumir_min: 15,
  pacote_peso_g: 300, pacote_altura_cm: 9, pacote_largura_cm: 8, pacote_comprimento_cm: 13, uber_margem_pct: 15, uber_cache_min: 5, updated_at: new Date(0).toISOString(),
} satisfies Config

/** Campos que o painel pode gravar. */
export const CAMPOS_CONFIG = ['nome_loja', 'whatsapp_loja', 'origem_cep', 'origem_cidade', 'origem_uf', 'origem_lat', 'origem_lng', 'raio_motoboy_km',
  'reserva_horas', 'max_parcelas', 'conteudo', 'resumo_diario_hora', 'fator_rota', 'cotacao_cache_min', 'frete_provedor', 'frete_simular_falha',
  'frete_preco_teste', 'horario_comercial', 'centro_padrao_id', 'push_fora_horario', 'mensagem_contato', 'lembrete_assumir_min',
  'pacote_peso_g', 'pacote_altura_cm', 'pacote_largura_cm', 'pacote_comprimento_cm', 'uber_margem_pct', 'uber_cache_min'] as const satisfies readonly (keyof Config)[]

/** Campos numéricos obrigatórios (vazio no formulário = mantém o valor atual) e o intervalo aceito. */
export const LIMITES_CONFIG: Partial<Record<keyof Config, { min: number; max?: number; inteiro?: boolean; rotulo: string }>> = {
  raio_motoboy_km: { min: 0, max: 200, rotulo: 'Raio do motoboy (km)' },
  reserva_horas: { min: 0, rotulo: 'Reserva (horas)' },
  max_parcelas: { min: 1, max: 24, inteiro: true, rotulo: 'Máximo de parcelas' },
  resumo_diario_hora: { min: 0, max: 23, inteiro: true, rotulo: 'Hora do resumo diário' },
  fator_rota: { min: 0, rotulo: 'Fator de rota' },
  cotacao_cache_min: { min: 0, rotulo: 'Guardar cotação por (min)' },
  lembrete_assumir_min: { min: 1, max: 240, inteiro: true, rotulo: 'Lembrete para assumir (min)' },
  pacote_peso_g: { min: 0, rotulo: 'Pacote padrão: peso (g)' },
  pacote_altura_cm: { min: 0, rotulo: 'Pacote padrão: altura (cm)' },
  pacote_largura_cm: { min: 0, rotulo: 'Pacote padrão: largura (cm)' },
  pacote_comprimento_cm: { min: 0, rotulo: 'Pacote padrão: comprimento (cm)' },
  uber_margem_pct: { min: 0, max: 100, rotulo: 'Margem sobre o preço Uber (%)' },
  uber_cache_min: { min: 0, max: 15, rotulo: 'Guardar cotação Uber por (min)' },
}

/** Motivo de recusa das configurações (já com os números convertidos), ou null quando estão boas. */
export function recusaConfig(dados: Partial<Record<keyof Config, unknown>>): string | null {
  for (const [k, l] of Object.entries(LIMITES_CONFIG)) {
    if (!(k in dados) || !l) continue
    const n = dados[k as keyof Config] as number
    const fora = !Number.isFinite(n) || n < l.min || (l.max != null && n > l.max) || (l.inteiro && !Number.isInteger(n))
    if (fora) return `${l.rotulo}: ${l.inteiro ? 'número inteiro' : 'valor'} ${l.max != null ? `de ${l.min} a ${l.max}` : `a partir de ${l.min}`}`
  }
  if ('whatsapp_loja' in dados && dados.whatsapp_loja && digitos(dados.whatsapp_loja).length < 10) return 'WhatsApp da loja inválido'
  return null
}
