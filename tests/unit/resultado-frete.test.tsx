// Resultado da cotação de frete da tela inicial (renderizado no servidor, sem navegador).
import { renderToStaticMarkup } from 'react-dom/server'
import { ResultadoFrete } from '../../src/features/catalog/ResultadoFrete'
let f = 0
const ok = (n: string, c: boolean, x = '') => { if (!c) f++; console.log(c ? 'OK ' : 'FALHA', n, c ? '' : x) }
const base = { quote_id: 'q', centro: null, distancia_km: null, sedex: null } as any
const html = (r: any, b: 'carrinho' | 'unidade' = 'unidade', zap: string | null = 'https://wa.me/5511999990000?text=x') => renderToStaticMarkup(<ResultadoFrete cep="20040020" r={r} base={b} linkZap={zap} />)

const sedex = html({ ...base, modalidade: 'sedex', sedex: { servico: 'Sedex', valor: 38.9, prazo_dias: 3, provedor: 'superfrete' } })
ok('Sedex mostra o valor em reais', /R\$\s?38,90/.test(sedex.replace(/&nbsp;| /g, ' ')), sedex)
ok('Sedex mostra o prazo em dias úteis', /3 dias úteis/.test(sedex))
ok('Sedex com 1 dia usa o singular', /1 dia útil/.test(html({ ...base, modalidade: 'sedex', sedex: { servico: 'Sedex', valor: 20, prazo_dias: 1 } })))
ok('Sedex sem prazo não mostra "0 dias"', !/0 dias/.test(html({ ...base, modalidade: 'sedex', sedex: { servico: 'Sedex', valor: 20, prazo_dias: 0 } })))
ok('CEP aparece com máscara', /20040-020/.test(sedex))
ok('Sedex sem carrinho avisa que é estimativa de 1 produto', /estimado para 1 produto/.test(sedex))
ok('Sedex com carrinho avisa que usa os itens do carrinho', /itens do seu carrinho/.test(html({ ...base, modalidade: 'sedex', sedex: { servico: 'Sedex', valor: 20, prazo_dias: 2 } }, 'carrinho')))
ok('Sedex não oferece botão de WhatsApp (o valor já está claro)', !/wa\.me/.test(sedex))
ok('Nunca aparece Jadlog no site do cliente', !/jadlog/i.test(sedex))

const moto = html({ ...base, modalidade: 'motoboy', distancia_km: 12.4 })
ok('Motoboy: "disponível na sua região"', /Motoboy disponível na sua região/.test(moto))
ok('Motoboy: valor combinado no WhatsApp e SEM preço', /combinado no WhatsApp/.test(moto) && !/R\$/.test(moto.replace(/&nbsp;/g, ' ')))
ok('Motoboy mostra a distância', /12\.4 km/.test(moto))
ok('Motoboy traz o botão de WhatsApp', /wa\.me/.test(moto))
ok('Motoboy sem WhatsApp configurado não quebra', !/wa\.me/.test(html({ ...base, modalidade: 'motoboy' }, 'unidade', null)))

const comb = html({ ...base, modalidade: 'a_combinar', motivo: 'x' })
ok('A combinar: explica e leva ao WhatsApp', /Vamos combinar o frete/.test(comb) && /wa\.me/.test(comb))
console.log(f ? 'FALHAS ' + f : 'TUDO OK'); process.exit(f ? 1 : 0)
