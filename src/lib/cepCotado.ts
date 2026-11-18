/** CEP que o cliente cotou na tela inicial: segue preenchido no checkout (só nesta aba, some ao fechar). */
const CHAVE = 'elevva-cep-cotado'
export const lerCepCotado = (): string => { try { return sessionStorage.getItem(CHAVE) ?? '' } catch { return '' } }
export const guardarCepCotado = (cep: string) => { try { sessionStorage.setItem(CHAVE, cep) } catch { /* sem armazenamento: o cliente digita de novo */ } }
