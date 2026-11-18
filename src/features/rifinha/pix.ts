/** Pix "copia e cola" (BR Code estático, padrão do Banco Central) com valor já preenchido. */
export interface PixConfig {
  tipo: string; chave: string; recebedor: string; cidade: string; banco?: string | null
  /** Quem recebe o comprovante: WhatsApp com 55 (ex.: 5511959138332) e nome para exibir */
  contato_nome?: string | null; contato_whatsapp?: string | null
}

const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, '0')}${valor}`

/** CRC16-CCITT (poly 0x1021, init 0xFFFF), exigido pelo padrão no fim do código. */
export function crc16(texto: string): string {
  let crc = 0xffff
  for (let i = 0; i < texto.length; i++) {
    crc ^= texto.charCodeAt(i) << 8
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

/** Nome/cidade no BR Code: sem acentos, maiúsculas, tamanho máximo do padrão. */
const limpar = (t: string, max: number) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().trim().slice(0, max)

export function pixPayload(c: Pick<PixConfig, 'chave' | 'recebedor' | 'cidade'>, valor?: number): string {
  const conta = campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', c.chave))
  const corpo =
    campo('00', '01') + campo('01', '11') + conta + campo('52', '0000') + campo('53', '986') +
    (valor && valor > 0 ? campo('54', valor.toFixed(2)) : '') +
    campo('58', 'BR') + campo('59', limpar(c.recebedor, 25) || 'RECEBEDOR') + campo('60', limpar(c.cidade, 15) || 'BRASIL') +
    campo('62', campo('05', '***')) + '6304'
  return corpo + crc16(corpo)
}

/** Chave no formato que o Pix exige: celular com +55, CPF/CNPJ só dígitos, e-mail minúsculo. */
export function normalizarChave(tipo: string, bruto: string): string {
  const t = bruto.trim()
  const d = t.replace(/\D/g, '')
  if (tipo === 'telefone') return '+55' + (d.startsWith('55') && d.length > 11 ? d.slice(2) : d)
  if (tipo === 'cpf') return d
  if (tipo === 'cnpj') return t.replace(/[^0-9a-zA-Z]/g, '').toUpperCase()   // CNPJ alfanumérico (a partir de jul/2026): 12 letras/números + 2 dígitos
  if (tipo === 'email') return t.toLowerCase()
  return t
}

export function chaveValida(tipo: string, chave: string): boolean {
  if (tipo === 'telefone') return /^\+55\d{11}$/.test(chave)   // chave Pix de telefone é celular: DDD + 9 dígitos
  if (tipo === 'cpf') return /^\d{11}$/.test(chave)
  if (tipo === 'cnpj') return /^[0-9A-Z]{12}\d{2}$/.test(chave)
  if (tipo === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(chave) && chave.length <= 77
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chave)
}

export const TIPOS_PIX: [string, string][] = [['telefone', 'Celular'], ['cpf', 'CPF'], ['cnpj', 'CNPJ'], ['email', 'E-mail'], ['aleatoria', 'Chave aleatória']]
export const rotuloTipo = (t: string) => TIPOS_PIX.find(([k]) => k === t)?.[1] ?? t
