# Elevva Pharma Shop: Fase 1

Catálogo PWA com carrinho, checkout por WhatsApp, painel do vendedor e painel ADM.
O backend é o **Convex** (banco, auth, rotinas, HTTP) e o site é publicado no **Cloudflare Workers**. (O Supabase foi aposentado.)

## Rodar agora (modo demonstração)

```bash
npm install
npm run dev
```

Abra http://localhost:5173. **Sem as variáveis do Convex (`VITE_CONVEX_URL` e `VITE_CONVEX_SITE_URL`) o site roda em modo demonstração.** Nesse modo os dados ficam salvos só no navegador e as regras de estoque, reserva e permissão funcionam do mesmo jeito que no banco.
Para entrar no painel, vá em `/login` e clique em **Ana (ADM)**, **Bruno** ou **Carla**. A senha de todos é `demo1234`.

### Roteiro de teste
1. Adicione o *Retinol Night Cream* (tem 1 unidade) ao carrinho e finalize com o CEP 01001-000. O endereço é preenchido sozinho e aparece "Motoboy disponível".
2. Escolha o vendedor e envie. O pedido é salvo e o WhatsApp abre com a mensagem pronta.
3. Abra o produto de novo. Agora ele mostra **"Última unidade, reservada por outro cliente"** e o horário em que a reserva vence.
4. Faça um segundo pedido com o mesmo telefone. Os dados aparecem mascarados com a opção "Usar este endereço".
5. Entre como **Bruno**, abra o pedido e confirme o pagamento. Ele aparece em *Histórico* no ADM.
6. Entre como **Carla**. Ela não vê o pedido do Bruno.
7. Como vendedor, gere um link em **Links** e abra numa aba anônima. Como ADM, teste o **desconto** num pedido aguardando pagamento.

## Stack atual (atualizado em 26/11/2026)
- Front: React + Vite + TypeScript (PWA). Backend: pasta `convex/` (`schema.ts`, `loja.ts`, `admin.ts`, `pedidos.ts`, `rifinha.ts`, `sorteio.ts`, `relatorios.ts`, `etiqueta.ts`, `frete.ts`, `crons.ts`…).
- Variáveis públicas de build em `.env.production` (`VITE_CONVEX_URL`, `VITE_CONVEX_SITE_URL`, `VITE_VAPID_PUBLIC_KEY`). Segredos ficam no painel do Convex, nunca no git.
- Comandos: `npm run dev`, `npm run typecheck`, `npm run build`, `npm run deploy` (publica as funções no Convex, faz o build e publica no Cloudflare, nessa ordem).
- Backup diário do Convex (dados + fotos) no GitHub: `.github/workflows/backup.yml`. Testes: `testes.yml`.
- Notificações push só para ADM (VAPID).
- **PK Assistente** (`/painel/pk`, só ADM; código em `convex/ia.ts`): chat com o Gemini que consulta produtos, pedidos, frete e vendas e **prepara** alterações (preços, inclusive em massa; edição e cadastro de produto com fotos enviadas no chat; criação e edição de categorias; a partir de prints, registrar venda já paga ou confirmar o pagamento de um pedido existente; e ainda status, rastreio, desconto e reserva de pedidos, metas, configurações básicas, feriados e centros de envio). Horário comercial, conteúdo do site, provedor de frete e equipe continuam só pela tela. Os prints enviados ao chat são apagados 1 dia depois (salvo os que viraram foto de produto). Nada muda sem o ADM tocar em Confirmar na prévia; a execução usa as mesmas funções do painel e fica no Histórico. Configurar uma vez: crie a chave em aistudio.google.com e rode `npx convex env set --prod GEMINI_API_KEY <chave>` (o backend é publicado pelo workflow `deploy-convex` ou com `npm run deploy`). Opcional: `GEMINI_MODEL` (padrão `gemini-flash-lite-latest`, apelido do Google que sempre aponta para o Flash-Lite atual: responde em poucos segundos, e a aposentadoria de uma versão não derruba o assistente); a versão que respondeu aparece embaixo de cada resposta. Se o modelo principal estiver sobrecarregado (503), demorar mais de 30 s, estourar o limite (429) ou não existir mais (404), o assistente tenta sozinho o modelo reserva `gemini-flash-latest` (o Flash completo) (`GEMINI_MODEL_RESERVA` troca o reserva; `off` desliga). Para ficar rápido, o assistente pede ao Gemini raciocínio interno `low`; `GEMINI_THINKING` muda isso (`medium`, `high`, ou `off` para o padrão do modelo). Cada resposta registra no log do Convex o tempo gasto (modelo × ferramentas) e quais ferramentas usou, sem o conteúdo. Se o assistente disser "indisponível", o código e a mensagem do Google ficam no log do Convex (Logs, função `ia:conversar`), sem o conteúdo da conversa.
  > **⚠ Privacidade:** no plano gratuito do Gemini o Google pode usar o conteúdo enviado para treinar modelos, inclusive prints com nome, telefone e endereço de clientes. Para evitar, ative o faturamento na mesma chave no Google AI Studio (sem mudar código).

### Motoboy com preço da Uber (Uber Direct)
Quando o CEP está no raio do motoboy de um centro, o sistema cota na hora na **Uber Direct** (API de entregas da Uber; **só cotação**, nunca chama o entregador) e cobra **preço da Uber + margem**. A margem (Configurações › Frete, padrão 15 %) cobre a variação do preço, que muda ao longo do dia. O valor entra no total do pedido, como o Sedex, e fica fora de metas e lucro.
- **Validade:** a Uber garante o preço por ~15 min. O site e o painel recotam sozinhos 1 min antes de vencer; se o preço subir, o cliente vê "O valor do motoboy foi atualizado: R$ X → R$ Y" e confirma de novo. O pedido aceita a cotação até 10 min depois do vencimento; depois disso o frete fica "a definir".
- **Cache:** a cotação da Uber fica guardada por CEP + centro (padrão 5 min, Configurações › "Guardar cotação Uber por") e o token da API, até 1 dia antes de vencer.
- **Configurar uma vez:** crie a conta em direct.uber.com (Uber Direct, Brasil), pegue em Developer o *Client ID*, o *Client Secret* e o *Customer ID* e rode `npx convex env set --prod UBER_CLIENT_ID <id>`, `... UBER_CLIENT_SECRET <segredo>`, `... UBER_CUSTOMER_ID <customer>`. Os centros precisam de latitude/longitude (Centros de envio).
- **Sem as variáveis**, ou se a Uber não atender o trecho, o motoboy continua disponível "a combinar" como antes (as falhas aparecem nos erros de frete, etapa `uber`). O **modo de teste** de frete simula o preço (R$ 8 + R$ 2/km, com margem) sem chamar a Uber; o modo demonstração também.
- O ADM vê no pedido o preço bruto que a Uber cotou; o cliente e o vendedor veem só o valor cobrado.

## Regras implementadas
| Regra | Onde |
|---|---|
| Reserva de 4 h; quando vence vira "reserva expirada" e o estoque volta | `loja.criarPedidoInterno`, `rotinas.reservas` (a cada 1 min) |
| "Última unidade, reservada por outro cliente" + horário de liberação | `loja.reservas` e `StockTag` |
| Carrinho não reserva; só o pedido enviado reserva (não trava venda à toa) | checkout |
| Vendedor ou ADM pode estender a reserva por +4 h (fica registrado) | `pedidos.estenderReserva` |
| Cancelado e reserva expirada devolvem o estoque | `pedidos.definirStatus`, `devolverEstoque` |
| Preço sempre vem do banco: o vendedor não dá desconto | `precoDaLinha` (`convex/lib/regras.ts`) |
| Oferta progressiva (3 pacotes em um produto: a quantidade escolhida define o preço total; cada unidade sai mais barata que a opção anterior) | `precoDaLinha` (`convex/lib/regras.ts`), validação em `salvarProduto`, editor no painel (Produtos) |
| Desconto em % só pelo ADM, com registro | `pedidos.aplicarDesconto` + Histórico |
| Pagamento confirmado pelo vendedor vale na hora, com quem e quando | `pedidos.confirmarPagamento` |
| Frete fica fora do caixa e das metas (o total do pedido soma o Sedex e o motoboy com preço Uber; motoboy sem preço é combinado à parte) | `totalDoPedido`, `dividirPagamento` (`convex/lib/pedido.ts`) |
| Motoboy com preço da Uber em tempo real: preço Uber + margem (padrão 15 %, arredonda para cima a R$ 0,50); cotação vale até o vencimento da Uber (~15 min, +10 min de folga no pedido); o site recota sozinho antes de vencer e avisa se o preço subiu | `convex/lib/uber.ts`, `frete.cotar`/`frete.opcoes`, `loja.freteDaCotacao`, `CheckoutForm` |
| Cliente recorrente: endereço mascarado (privacidade) | rota `/loja/cliente` (`convex/http.ts`) |
| Custo nunca vai para o cliente | tabela `product_costs` (só ADM) |
| Link do vendedor: 24 h, uso único, pré-preenchido ou livre | `pedidos.criarLink`, `/f/:token` |
| Remover vendedor bloqueia o login e preserva as vendas | `equipe.remover` |

## Fase 2: gestão e indicadores
| Tela | O que tem |
|---|---|
| **Relatórios** (ADM) | Faturamento, custo, lucro bruto e margem por período (hoje, 7 dias, 30 dias, mês, mês passado ou personalizado); gráfico por dia; lucro por produto e ranking dos mais vendidos; vendas por vendedor; filtro por vendedor; exportação em CSV e Excel |
| **Meus números** (vendedor) | Pedidos, itens, faturamento, ticket médio e os produtos mais vendidos **dele**, sem custo nem lucro; metas dele e da loja |
| **Caixa do dia** (ADM) | Pagamentos confirmados no dia, por vendedor e forma de pagamento, com quem deu o ok; exportação em CSV e Excel |
| **Metas** (ADM) | Meta da loja ou de um vendedor, por dia, semana ou mês, em R$ ou em itens; barra de progresso (também no Dashboard) |
| **Push novos** (só ADM) | Pagamento confirmado · Meta batida (uma vez por meta) · Estoque baixo (limite mínimo por produto, no cadastro) · Resumo do dia (horário em Configurações; padrão 21h) |
| **Histórico** | Filtro por usuário e por tipo de ação |

Regras dos números: contam só pedidos **pagos**, pela **data do pagamento** (horário de Brasília). O faturamento já desconta os descontos do ADM, e o frete nunca entra.

A Fase 3 já está preparada: existe a tabela `payments`, vazia, para um pagamento dentro do site (Pix e cartão com confirmação automática) entrar sem mudar os pedidos.

## Decisões tomadas (dá para mudar)
- A mensagem de WhatsApp vai para o **vendedor escolhido**. Se o cliente escolher "Ninguém ainda", vai para o WhatsApp da loja.
- O raio de 40 km é medido em **linha reta** a partir das coordenadas do CEP (BrasilAPI ou OpenStreetMap, ambos grátis). Se não houver coordenadas, vale a regra "mesma cidade = motoboy".
- No crédito, o site mostra só o número de parcelas e o aviso de que as taxas ficam com o comprador. O valor é combinado no WhatsApp.
- "Pedido recebido" é o pedido que chegou pelo site ou por link e ainda não foi conferido. Depois que o vendedor confere, vira "aguardando pagamento". Pedido lançado no caixa já entra como "aguardando pagamento".
