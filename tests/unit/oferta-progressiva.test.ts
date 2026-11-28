import { economiaOferta, ofertaDe, opcaoOferta, precoPorUnidade, proximaQuantidade, qtdValida, totalLinha, valorLinha } from '../../src/lib/format'
let f=0; const eq=(n:string,a:any,b:any)=>{ const ok=Object.is(a,b)||(a===null&&b===null); if(!ok){f++} console.log(ok?'OK ':'FALHA',n,JSON.stringify(a),ok?'':'esperado '+JSON.stringify(b)) }

const OFERTA = [{ qtd: 3, preco_total: 579.99 }, { qtd: 1, preco_total: 199.99 }, { qtd: 2, preco_total: 389.99 }]
const produto = { preco_venda: 199.99, qtd_atacado: null, preco_atacado: null, oferta_progressiva: OFERTA }
const normal = { preco_venda: 50, qtd_atacado: 5, preco_atacado: 40, oferta_progressiva: null }

eq('ordena opções por quantidade', ofertaDe(produto)?.map((o) => o.qtd).join(','), '1,2,3')
eq('1 ampola = pacote R$ 199,99', valorLinha(produto, 1), 199.99)
eq('2 ampolas = pacote R$ 389,99 (não 2×)', valorLinha(produto, 2), 389.99)
eq('3 ampolas = pacote R$ 579,99', valorLinha(produto, 3), 579.99)
eq('preço por unidade de 2 ampolas', precoPorUnidade(389.99, 2), 195)
eq('economia 1 ampola = 0', economiaOferta(produto, 1), 0)
eq('economia 2 ampolas = R$ 9,99', economiaOferta(produto, 2), 9.99)
eq('economia 3 ampolas = R$ 19,98', economiaOferta(produto, 3), 19.98)
eq('quantidade fora da oferta não é vendável', qtdValida(produto, 4), false)
eq('opção inexistente = null', opcaoOferta(produto, 4), null)
eq('sem oferta: sem opções', ofertaDe(normal), null)
eq('sem oferta: qualquer quantidade vale', qtdValida(normal, 7), true)
eq('sem oferta: atacado 2 un = 2×50', valorLinha(normal, 2), 100)
eq('sem oferta: atacado 5 un = 5×40', valorLinha(normal, 5), 200)
eq('linha gravada com pacote', totalLinha({ preco_unit: 195, qtd: 2, preco_total: 389.99 }), 389.99)
eq('linha antiga sem total = preço×qtd', totalLinha({ preco_unit: 50, qtd: 3, preco_total: null }), 150)
const OPC = [{ qtd: 1, preco_total: 10 }, { qtd: 2, preco_total: 18 }, { qtd: 4, preco_total: 30 }]
eq('passo com oferta: 1 → 2', proximaQuantidade(OPC, 1, 1, 99), 2)
eq('passo com oferta: 2 → 4 (pula o 3, que não existe)', proximaQuantidade(OPC, 2, 1, 99), 4)
eq('passo com oferta: não passa do estoque', proximaQuantidade(OPC, 2, 1, 3), 2)
eq('passo com oferta: 4 → 2 → 1 → 0', [proximaQuantidade(OPC, 4, -1, 99), proximaQuantidade(OPC, 2, -1, 99), proximaQuantidade(OPC, 1, -1, 99)].join(','), '2,1,0')
eq('passo sem oferta: anda de 1 em 1', proximaQuantidade(null, 5, 1, 99), 6)
console.log(f?'FALHAS '+f:'TUDO OK'); process.exit(f?1:0)
