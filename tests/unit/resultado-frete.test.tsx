// Resultado da cotação de frete da tela inicial (renderizado no servidor, sem navegador).
import { renderToStaticMarkup } from 'react-dom/server'
import { ResultadoFrete } from '../../src/features/catalog/ResultadoFrete'
let f = 0
const ok = (n: string, c: boolean, x = '') => { if (!c) f++; console.log(c ? 'OK ' : 'FALHA', n, c ? '' : x) }
const base = { quote_id: 'q', centro: null, distancia_km: 12.4, sedex: null } as any
const nb = (s: string) => s.replace(/&nbsp;| /g, ' ')
const html = (r: any) => nb(renderToStaticMarkup(<ResultadoFrete r={r} />))

const sedexR = { ...base, modalidade: 'sedex', sedex: { servico: 'Sedex', valor: 38.9, prazo_dias: 3, provedor: 'superfrete' } }
const sedex = html(sedexR)
ok('Sedex mostra o meio de envio e o valor em reais', /Sedex/.test(sedex) && /R\$\s?38,90/.test(sedex), sedex)
ok('Sedex mostra o prazo (até 3 dias úteis)', /Prazo: até 3 dias úteis/.test(sedex), sedex)
ok('Prazo de 1 dia no singular (1 dia útil)', /até 1 dia útil/.test(html({ ...sedexR, sedex: { ...sedexR.sedex, prazo_dias: 1 } })))
ok('Sem prazo informado (0): não mostra linha de prazo', !/Prazo/.test(html({ ...sedexR, sedex: { ...sedexR.sedex, prazo_dias: 0 } })))
ok('Nunca mostra distância (km)', !/km/i.test(sedex) && !/km/i.test(html({ ...base, modalidade: 'motoboy' })))
ok('Sedex mostra só a cotação: nada sobre produto ou quantidade', !/produto|unidade|itens do pedido/i.test(sedex), sedex)
ok('Nunca aparece Jadlog no site do cliente', !/jadlog/i.test(sedex))
ok('Sedex não fala de WhatsApp (o valor já está claro)', !/wa\.me|whatsapp/i.test(sedex))

const moto = html({ ...base, modalidade: 'motoboy' })
ok('Motoboy: só o meio de envio ("Entrega por motoboy")', /Entrega por motoboy/.test(moto))
ok('Motoboy: sem valor', !/R\$/.test(moto))
ok('Motoboy: avisa que o envio é cotado no WhatsApp com o vendedor', /Esse envio é cotado no WhatsApp com o vendedor/.test(moto))
const motoUber = html({ ...base, modalidade: 'motoboy', uber: { valor: 23, prazo_min: 75, expira_em: '2026-12-03T15:15:00Z', provedor: 'uber' } })
ok('Motoboy com Uber: mostra o valor cobrado', /Entrega por motoboy/.test(motoUber) && /R\$\s?23,00/.test(motoUber), motoUber)
ok('Motoboy com Uber: mostra o tempo estimado (1 h 15 min)', /cerca de 1 h 15 min/.test(motoUber), motoUber)
ok('Motoboy com Uber: avisa que o preço muda e não manda para o WhatsApp', /preço da entrega muda/.test(motoUber) && !/cotado no WhatsApp/.test(motoUber), motoUber)
ok('Motoboy com Uber: nunca mostra distância', !/km/i.test(motoUber))
const comb = html({ ...base, modalidade: 'a_combinar', motivo: 'x' })
ok('A combinar: "Frete a combinar com você", sem valor', /Frete a combinar com você/.test(comb) && !/R\$/.test(comb))

ok('Só informação: nenhum botão nem link no resultado', ![sedex, moto, comb].some((h) => /<button|<a /.test(h)))
ok('Sem pergunta de "escolher produtos" ou "finalizar pedido"', ![sedex, moto, comb].some((h) => /Que tal|Escolher produtos|Finalizar pedido/.test(h)))
console.log(f ? 'FALHAS ' + f : 'TUDO OK'); process.exit(f ? 1 : 0)
