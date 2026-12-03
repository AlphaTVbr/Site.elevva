// Mensagens de WhatsApp e formatação com o motoboy pela Uber (valor no total) e sem ele ("a combinar").
import { minutos } from '../../src/lib/format'
import { contactMessage, mensagemConfirmacao, orderMessage } from '../../src/lib/whatsapp'
let f = 0
const ok = (n: string, c: boolean, x = '') => { if (!c) f++; console.log(c ? 'OK ' : 'FALHA', n, c ? '' : x) }
const nb = (s: string) => s.replace(/\u00a0/g, ' ')

ok('minutos: 40 min', minutos(40) === '40 min')
ok('minutos: 1 h', minutos(60) === '1 h')
ok('minutos: 1 h 15 min', minutos(75) === '1 h 15 min')

const pedido = (extra: Record<string, unknown> = {}) => ({
  codigo: 'ABC123', cliente_nome: 'Maria da Silva', cliente_telefone: '21999990001', total: 123, subtotal: 100, desconto_pct: 0,
  entrega: 'motoboy', frete_sedex_valor: 23, frete_sedex_servico: 'Uber', frete_sedex_prazo_dias: null, forma_pagamento: 'pix', parcelas: 1,
  pago_valor: 123, pago_forma: 'pix', envio_centro_nome: 'Centro RJ',
  endereco: { cep: '20230010', logradouro: 'Rua do Lavradio', numero: '10', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ' },
  order_items: [{ nome: 'Produto', qtd: 1, preco_unit: 100, preco_total: 100 }], ...extra,
}) as any

const contato = nb(contactMessage(undefined, pedido(), 'Ana'))
ok('Contato: frete do motoboy com valor', /Frete: Motoboy R\$\s?23,00/.test(contato), contato)
ok('Contato: produtos sem o frete', /Produtos: R\$\s?100,00/.test(contato), contato)
const contatoSem = nb(contactMessage(undefined, pedido({ frete_sedex_valor: null, total: 100 }), 'Ana'))
ok('Contato: motoboy sem preço continua "a combinar"', /Motoboy \(valor a combinar\)/.test(contatoSem), contatoSem)

const conf = nb(mensagemConfirmacao(pedido()))
ok('Confirmação: mostra o frete do motoboy na conta', /Frete motoboy: R\$\s?23,00/.test(conf), conf)
ok('Confirmação: motoboy continua combinando o horário', /combinar com você o melhor horário/.test(conf), conf)

const novo = nb(orderMessage({ codigo: 'ABC123', itens: [{ nome: 'Produto', qtd: 1, preco: 100 }], total: 123, totalProdutos: 100,
  cliente: { nome: 'Maria', telefone: '21999990001' }, forma: 'pix', parcelas: 1, vendedor: null, entrega: 'motoboy', km: 2.1, motoboyValor: 23 }))
ok('Novo pedido: frete do motoboy com valor', /Frete:\* Motoboy — R\$\s?23,00/.test(novo), novo)
ok('Novo pedido: total com frete', /Total com frete:\* R\$\s?123,00/.test(novo), novo)

console.log(f ? 'FALHAS ' + f : 'TUDO OK'); process.exit(f ? 1 : 0)
