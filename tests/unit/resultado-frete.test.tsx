// Resultado da cotação de frete da tela inicial (renderizado no servidor, sem navegador).
import { renderToStaticMarkup } from 'react-dom/server'
import { ResultadoFrete } from '../../src/features/catalog/ResultadoFrete'
let f = 0
const ok = (n: string, c: boolean, x = '') => { if (!c) f++; console.log(c ? 'OK ' : 'FALHA', n, c ? '' : x) }
const base = { quote_id: 'q', centro: null, distancia_km: 12.4, sedex: null } as any
const nb = (s: string) => s.replace(/&nbsp;| /g, ' ')
const NOTA = 'Valor para 1 produto. Pode mudar conforme os itens do pedido.'
const html = (r: any, nota: string | null = NOTA) => nb(renderToStaticMarkup(<ResultadoFrete r={r} nota={nota} />))

const sedexR = { ...base, modalidade: 'sedex', sedex: { servico: 'Sedex', valor: 38.9, prazo_dias: 3, provedor: 'superfrete' } }
const sedex = html(sedexR)
ok('Sedex mostra o meio de envio e o valor em reais', /Sedex/.test(sedex) && /R\$\s?38,90/.test(sedex), sedex)
ok('Sedex NÃO mostra prazo', !/dias? úteis?|prazo/i.test(sedex))
ok('Nunca mostra distância (km)', !/km/i.test(sedex) && !/km/i.test(html({ ...base, modalidade: 'motoboy' })))
ok('Sedex sem carrinho avisa que o valor é para 1 produto', /Valor para 1 produto/.test(sedex))
ok('Sedex com carrinho não traz esse aviso', !/Valor para 1 produto/.test(html(sedexR, null)))
ok('Nunca aparece Jadlog no site do cliente', !/jadlog/i.test(sedex))
ok('Sedex não fala de WhatsApp (o valor já está claro)', !/wa\.me|whatsapp/i.test(sedex))

const moto = html({ ...base, modalidade: 'motoboy' })
ok('Motoboy: só o meio de envio ("Entrega por motoboy")', /Entrega por motoboy/.test(moto))
ok('Motoboy: sem valor', !/R\$/.test(moto))
ok('Motoboy: avisa que o envio é cotado no WhatsApp com o vendedor', /Esse envio é cotado no WhatsApp com o vendedor/.test(moto))
const comb = html({ ...base, modalidade: 'a_combinar', motivo: 'x' })
ok('A combinar: "Frete a combinar com você", sem valor', /Frete a combinar com você/.test(comb) && !/R\$/.test(comb))

ok('Só informação: nenhum botão nem link no resultado', ![sedex, moto, comb].some((h) => /<button|<a /.test(h)))
ok('Sem pergunta de "escolher produtos" ou "finalizar pedido"', ![sedex, moto, comb].some((h) => /Que tal|Escolher produtos|Finalizar pedido/.test(h)))
console.log(f ? 'FALHAS ' + f : 'TUDO OK'); process.exit(f ? 1 : 0)
