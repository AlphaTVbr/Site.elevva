import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * Rede de segurança: um erro de renderização numa tela não deixa a página inteira em branco.
 * `resetKey` (a rota atual) limpa o erro quando a pessoa navega para outra tela.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { erro: Error | null }> {
  state = { erro: null as Error | null }
  static getDerivedStateFromError(erro: Error) { return { erro } }
  componentDidCatch(erro: Error, info: ErrorInfo) { console.error('Erro na tela:', erro, info.componentStack) }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.erro && prev.resetKey !== this.props.resetKey) this.setState({ erro: null })
  }
  render() {
    if (!this.state.erro) return this.props.children
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-24 text-center">
        <h1 className="font-display text-xl">Algo deu errado nesta tela</h1>
        <p className="text-sm text-white/60">Recarregue a página para tentar de novo.</p>
        <button onClick={() => window.location.reload()} className="rounded-full bg-cyan-400 px-5 py-2 text-sm font-semibold text-black">Recarregar</button>
      </div>
    )
  }
}
