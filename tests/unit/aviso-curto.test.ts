// Aviso curto da barra de baixo do checkout (precisa caber numa linha do celular).
import { curta } from '../../src/lib/avisoCurto'
let f = 0
const ok = (n: string, c: boolean, x = '') => { if (!c) f++; console.log(c ? 'OK ' : 'FALHA', n, c ? '' : x) }
const casos: [string, string][] = [
  ['Confira o telefone: DDD + número (celular começa com 9).', 'Confira o telefone'],
  ['Informe seu nome completo.', 'Informe seu nome completo'],
  ['Informe o CEP com 8 números.', 'Informe o CEP com 8 números'],
  ['Informe o número da casa (ou "s/n").', 'Informe o número da casa (ou "s/n")'],
  ['Aguarde um instante: calculando o frete.', 'Calculando o frete…'],
  ['Aguarde um instante: buscando o endereço do CEP.', 'Buscando o endereço do CEP…'],
  ['O CEP do endereço (01001-000) é diferente do CEP cotado (20040-020). Volte à cotação ou corrija o CEP.', 'CEP diferente do cotado'],
  ['CEP inválido. Confira os números.', 'CEP inválido. Confira os números'],
]
for (const [entra, sai] of casos) ok(`"${entra.slice(0, 30)}…" → "${sai}"`, curta(entra) === sai, curta(entra))
ok('nenhum aviso curto passa de 40 letras', casos.every(([e]) => curta(e).length <= 40), casos.map(([e]) => curta(e).length).join(','))
console.log(f ? `aviso-curto: ${f} FALHA(S)` : 'aviso-curto: TUDO OK'); if (f) process.exit(1)
