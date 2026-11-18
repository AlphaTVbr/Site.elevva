# Testes de navegador (end-to-end)

Rodam em **modo demonstração**: o site usa dados guardados só no navegador, sem tocar no Supabase de verdade.
Cobrem a loja, o painel, a Rifinha (reserva, Pix, relógio de 5 minutos, expiração, sorteio, painel do ADM),
a lista misteriosa, o ocultar saldo e a acessibilidade (axe). O CEP é simulado, então não dependem de internet.

## Como rodar
```bash
npm install --no-save playwright axe-core   # uma vez (não altera o package.json)
npx playwright install chromium             # uma vez, se ainda não tiver o navegador
bash tests/e2e/rodar.sh                     # todos
bash tests/e2e/rodar.sh relogio             # só os que têm "relogio" no nome
```
Cada arquivo imprime `OK` / `FALHA` por verificação e um `TOTAL`. Capturas de tela e saídas ficam em
`$E2E_OUT` (padrão: pasta temporária do sistema).

## Observações
- `rifinha-expiracao*` e `rifinha-relogio` usam o relógio simulado do Playwright (`clock`) para pular os 5 minutos.
- `sorteio-qa-geral` (testes A17/A18 do sorteio) pode falhar de vez em quando se a máquina estiver muito ocupada
  (depende de tempo de animação). Se falhar na bateria inteira, rode sozinho: `bash tests/e2e/rodar.sh sorteio-qa`.
- Testes de banco (funções do Supabase) não estão aqui: foram feitos com SQL em transação desfeita.
