/** Área IA do painel (só ADM): chat que consulta e prepara alterações; nada muda sem o ADM confirmar a prévia. */
export interface IaMensagem { papel: 'usuario' | 'ia'; texto: string; anexos?: string[] }
export interface IaLinha { rotulo: string; antes: string; depois: string; imagens?: string[] }
export interface IaProposta { id: string; titulo: string; itens: IaLinha[]; expira_em: string }
export interface IaResposta { texto: string; proposta: IaProposta | null }
export interface IaItemResultado { rotulo: string; ok: boolean; erro?: string }

export interface IaApi {
  /** Envia o histórico (últimas mensagens); a IA responde e, se for alteração, devolve a prévia. */
  conversar(mensagens: IaMensagem[]): Promise<IaResposta>
  /** Executa a prévia com as mesmas funções do painel. Devolve o resultado item a item. */
  confirmar(id: string): Promise<IaItemResultado[]>
  cancelar(id: string): Promise<void>
  /** Envia um print/foto e devolve o id para anexar à próxima mensagem. */
  enviarImagem(file: File): Promise<string>
}

/** Modo demonstração: respostas fixas, só para ver a tela funcionando. */
export function makeIaDemo(): IaApi {
  const espera = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 300))
  return {
    async conversar(ms) {
      const t = ms.at(-1)?.texto.toLowerCase() ?? ''
      if (/pre[cç]o|aument|desconto|%/.test(t)) {
        return espera({
          texto: 'Preparei o aumento. Confira a prévia e confirme.',
          proposta: { id: 'demo-' + Date.now(), titulo: 'Alterar preços (+10%) de 2 produtos', expira_em: new Date(Date.now() + 30 * 60_000).toISOString(),
            itens: [{ rotulo: 'Produto A', antes: 'R$ 100,00', depois: 'R$ 110,00' }, { rotulo: 'Produto B', antes: 'R$ 50,00', depois: 'R$ 55,00' }] },
        })
      }
      if (/cadastr|novo produto|criar produto/.test(t)) {
        return espera({
          texto: 'Preparei o cadastro. Confira e confirme.',
          proposta: { id: 'demo-' + Date.now(), titulo: 'Cadastrar produto "Sérum Facial"', expira_em: new Date(Date.now() + 30 * 60_000).toISOString(),
            itens: [{ rotulo: 'Nome', antes: '—', depois: 'Sérum Facial' }, { rotulo: 'Categoria', antes: '—', depois: 'Skincare' },
              { rotulo: 'Preço', antes: '—', depois: 'R$ 89,90' }, { rotulo: 'Fotos', antes: '—', depois: '1 foto', imagens: ['/pwa-192x192.png'] }] },
        })
      }
      return espera({ texto: 'Modo demonstração: a IA de verdade só funciona com o servidor. Experimente "aumente 10% os preços".', proposta: null })
    },
    async confirmar() { return espera([{ rotulo: 'Produto A', ok: true }, { rotulo: 'Produto B', ok: true }]) },
    async cancelar() { /* nada */ },
    async enviarImagem() { return espera('demo-imagem') },
  }
}
