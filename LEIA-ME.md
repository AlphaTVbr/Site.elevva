# Elevva Pharma Shop: Fase 1

Catálogo PWA com carrinho, checkout por WhatsApp, painel do vendedor e painel ADM.
O backend é o **Convex** (banco, auth, rotinas, HTTP) e o site é publicado no **Cloudflare Workers**. (O Supabase foi aposentado.)

## Rodar agora (modo demonstração)

```bash
npm install
npm run dev
```

Abra http://localhost:5173. **Sem as chaves do Supabase o site roda em modo demonstração.** Nesse modo os dados ficam salvos só no navegador e as regras de estoque, reserva e permissão funcionam do mesmo jeito que no banco.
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
- **PK Assistente** (`/painel/pk`, só ADM; código em `convex/ia.ts` e `convex/lib/llm.ts`): chat com modelos gratuitos do OpenRouter que consulta produtos, pedidos, frete e vendas e **prepara** alterações (preços, inclusive em massa; edição e cadastro de produto com fotos enviadas no chat; criação e edição de categorias; a partir de prints, registrar venda já paga ou confirmar o pagamento de um pedido existente; e ainda status, rastreio, desconto e reserva de pedidos, metas, configurações básicas, feriados e centros de envio). Horário comercial, conteúdo do site, provedor de frete e equipe continuam só pela tela. Os prints enviados ao chat são apagados 1 dia depois (salvo os que viraram foto de produto). Nada muda sem o ADM tocar em Confirmar na prévia; a execução usa as mesmas funções do painel e fica no Histórico. Configurar uma vez: crie a chave em openrouter.ai/keys e rode `npx convex env set OPENROUTER_API_KEY <chave>` (e com `--prod` para produção). > **⚠ Privacidade: não use o modelo gratuito com dados reais de clientes.** Os prints e pedidos têm nome, telefone e endereço (dado pessoal, possivelmente de saúde), e o endpoint gratuito registra o uso e o provedor pode usá-lo para melhorar produtos. O padrão abaixo é **só para testes com dados fictícios**. Antes de usar com clientes de verdade, o responsável precisa **escolher e aprovar um modelo pago** (que aceite imagem e ferramentas, e cuja política de dados ele tenha conferido) e definir `OPENROUTER_MODEL` no Convex.
  O modelo padrão é `nvidia/nemotron-3.5-super-vl:free` (gratuito e multimodal: aceita imagem e ferramentas, confirmado na lista do OpenRouter em 28/11/2026; fica em `MODELO_PADRAO` em `convex/lib/llm.ts`, o único ponto de configuração). O `nvidia/nemotron-3.5-lightning:free` só lê texto, então não serve para prints. Para trocar o modelo, defina `OPENROUTER_MODEL`. Sem reserva configurada, só esse modelo é usado; se ele estiver lotado, a conversa mostra o aviso de limite. Para ter reserva, defina `OPENROUTER_MODELOS` com ids separados por vírgula: o sistema troca sozinho entre eles e guarda a lista de gratuitos por 6 h. Reserva só de texto, não ativa por padrão: o id `nvidia/nemotron-3-super-120b-a12b:free` **não existe** no OpenRouter (só a versão paga, sem `:free`); gratuitos de texto que existem: `nvidia/nemotron-3.5-lightning:free` e `nvidia/nemotron-3-ultra-550b-a55b:free`. Reserva se configura em `OPENROUTER_MODELOS`. O modelo que respondeu aparece embaixo de cada resposta. Limites do plano gratuito do OpenRouter: poucas dezenas de pedidos por dia sem créditos comprados (com créditos o limite diário sobe) e cada mensagem no chat pode usar de 2 a 6 pedidos; confira os valores atuais em openrouter.ai/docs. Nos modelos gratuitos o provedor pode registrar ou usar o conteúdo enviado (ajuste em openrouter.ai/settings/privacy).

## Regras implementadas
| Regra | Onde |
|---|---|
| Reserva de 4 h; quando vence vira "reserva expirada" e o estoque volta | `create_order`, `expire_reservations` (pg_cron a cada 5 min) |
| "Última unidade, reservada por outro cliente" + horário de liberação | `catalog_reservations()` e `StockTag` |
| Carrinho não reserva; só o pedido enviado reserva (não trava venda à toa) | checkout |
| Vendedor ou ADM pode estender a reserva por +4 h (fica registrado) | `extend_reservation` |
| Cancelado e reserva expirada devolvem o estoque | `set_order_status`, `restore_order_stock` |
| Preço sempre vem do banco: o vendedor não dá desconto | `create_order` |
| Desconto em % só pelo ADM, com registro | `apply_discount` + `audit_log` |
| Pagamento confirmado pelo vendedor vale na hora, com quem e quando | `confirm_payment` |
| Frete de motoboy e Sedex fica fora do total, do caixa e das metas | `orders.total` só tem produtos |
| Cliente recorrente: endereço mascarado (privacidade) | `lookup_customer` |
| Custo nunca vai para o cliente | tabela `product_costs` (só ADM) |
| Link do vendedor: 24 h, uso único, pré-preenchido ou livre | `order_links`, `/f/:token` |
| Remover vendedor bloqueia o login e preserva as vendas | Edge Function `admin-users` |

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
