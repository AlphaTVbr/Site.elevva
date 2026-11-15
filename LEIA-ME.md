# Elevva Pharma Shop: Fase 1

Catálogo PWA com carrinho, checkout que envia o pedido pelo WhatsApp, painel do vendedor (caixa e links de pedido) e painel ADM.
O backend é o Supabase: Postgres, Auth, Realtime, Storage, pg_cron e Edge Functions.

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

## Site publicado
- Loja: **https://elevva-pharma.vercel.app**
- Painel: **https://elevva-pharma.vercel.app/login**
- Projeto Vercel: `alphatvbrs-projects/elevva-pharma`. Para publicar uma nova versão, na pasta do projeto:
  `npx vercel deploy --prod --build-env VITE_SUPABASE_URL=... --build-env VITE_SUPABASE_ANON_KEY=... --build-env VITE_VAPID_PUBLIC_KEY=...`
  (os valores estão no `.env.local`; o `.vercelignore` impede que `secrets.local.txt` e `.env*` sejam enviados).

## Situação atual (14/11/2026)
O projeto Supabase **elevva-pharma** (`zhbjwllazdfnxwotaafz`, região São Paulo, plano grátis) já está criado e configurado:
os 7 arquivos do banco foram aplicados, os produtos de exemplo foram carregados, as 3 Edge Functions foram publicadas,
o Vault tem `project_url`, `cron_secret` e as chaves VAPID (o push lê de lá via `public.push_config()`, então
**não é preciso** cadastrar secrets nas Edge Functions), e o `.env.local` aponta para ele.
O usuário ADM já existe e está ativo. Falta só desativar o cadastro público (Authentication › Sign In / Providers) e
preencher WhatsApp e CEP da loja em Painel › Configurações.

## Colocar em produção com o Supabase

### 1. Criar o projeto
1. Crie uma conta em https://supabase.com e um projeto na região **South America (São Paulo)**.
2. Vá em **Authentication › Sign In / Providers** e **desative "Allow new users to sign up"**. Só o ADM cria contas.
3. Vá em **Project Settings › API** e copie a **Project URL** e a **anon/publishable key**.

### 2. Criar o banco
No **SQL Editor**, rode os arquivos abaixo nesta ordem:
1. `supabase/migrations/20261113000001_schema.sql`
2. `supabase/migrations/20261113000002_functions.sql`
3. `supabase/migrations/20261113000003_rls.sql`
4. `supabase/migrations/20261113000004_storage_realtime_cron.sql`
5. `supabase/migrations/20261113000005_quantity_price.sql` (preço por quantidade e apresentação)
6. `supabase/migrations/20261113000006_site_content.sql` (conteúdo editável do site)
7. `supabase/migrations/20261113000007_phase2_reports.sql` (Fase 2: relatórios, metas, alertas, resumo diário, push de pagamento confirmado)
8. `supabase/migrations/20261114000008_delivery_a_combinar.sql` (entrega "a combinar" enquanto não há CEP de origem)
9. `supabase/migrations/20261114000009_brl_format.sql` (valores em R$ 1.234,50 nos avisos)
10. `supabase/migrations/20261114000010_status_label_pt.sql` (status por extenso nos avisos)
11. `supabase/migrations/20261114000011_titulo_nova_venda.sql` (título "Nova venda" no push)
12. `supabase/seed.sql` (produtos de exemplo, opcional)

Ícones do app e imagem de pré-visualização de links: `node scripts/gen-icons.mjs` (a partir de `brand/elevva-logo.png`).

Outra opção é usar a CLI: `npx supabase login`, depois `npx supabase link --project-ref SEU_REF` e por fim `npx supabase db push`.

### 3. Criar o primeiro ADM
1. Vá em **Authentication › Users › Add user**, informe e-mail e senha e marque *Auto Confirm*.
2. No SQL Editor, rode:
   ```sql
   update public.profiles set role = 'admin', ativo = true, nome = 'Seu Nome' where email = 'seu@email.com';
   ```
3. Os vendedores (até 4) você cria pelo próprio painel, em **Equipe**.

### 4. Edge Functions
```bash
npx supabase functions deploy admin-users
npx supabase functions deploy shipping-quote
npx supabase functions deploy notify-admins
```
Em **Edge Functions › Secrets**, cadastre os valores que estão no arquivo `secrets.local.txt`. Esse arquivo foi gerado para você, **não compartilhe e não suba para o Git**:
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (troque para `mailto:seu-email`), `CRON_SECRET`
- Para o Sedex: `MELHOR_ENVIO_TOKEN` e `MELHOR_ENVIO_USER_AGENT` (por exemplo `Nexus (seu-email)`). Para testar antes no sandbox, adicione também `MELHOR_ENVIO_SANDBOX=true`.

Para o pg_cron chamar o push, rode no SQL Editor:
```sql
select vault.create_secret('https://SEU-REF.supabase.co', 'project_url');
select vault.create_secret('O_MESMO_CRON_SECRET_DO_ARQUIVO', 'cron_secret');
```

### 5. Frete por Sedex (Melhor Envio)
1. Crie uma conta em https://melhorenvio.com.br. Para testar, use antes o sandbox em https://sandbox.melhorenvio.com.br.
2. Vá em **Configurações › Tokens › Gerar token**, marque o escopo `shipping-calculate` e coloque o token no secret `MELHOR_ENVIO_TOKEN`.
3. No painel ADM, em **Configurações**, informe o **CEP de origem**. Ele serve para o raio de 40 km e para a cotação.
4. Cadastre **peso e dimensões** de cada produto, na tela do produto, em "Peso e dimensões".
Enquanto o token não estiver configurado, o checkout mostra "O valor do Sedex será cotado e informado pelo WhatsApp".

### 6. Front-end
Edite o `.env.local`, que já tem a chave pública de push. Descomente e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`.
Para publicar na **Vercel**: importe o projeto, cadastre as mesmas 3 variáveis `VITE_*` e faça o deploy. O build roda com `npm run build` e a saída fica em `dist`.
Adicione um `vercel.json` com rewrite para o SPA, se necessário: `{ "rewrites": [{ "source": "/(.*)", "destination": "/" }] }`.

### 7. Backup diário
**Opção grátis (já configurada):** suba o projeto para o GitHub e cadastre o secret `SUPABASE_DB_URL`. O valor é a connection string do *Session pooler*, que fica em Project Settings › Database. O workflow `.github/workflows/backup.yml` roda todo dia às 03:00 e guarda o dump por 30 dias.
**Opção paga:** o plano Pro do Supabase (US$ 25/mês) tem backup diário automático e restauração em um clique.

## Notificações push (só ADM)
- Funcionam **apenas com o app instalado na tela inicial** e aberto pelo ícone. Abra o painel e ative em **Configurações** ou no **Dashboard**.
- Avisos enviados: venda nova (vendedor, produtos, valor e status), compra feita no site e reserva expirando (30 min antes).
- ⚠️ **Teste no iPhone.** É preciso ter **iOS 16.4 ou mais recente**, adicionar à Tela de Início pelo **Safari** e abrir pelo ícone antes de tocar em "Ativar". No navegador comum o iPhone não recebe push.
- A estrutura da Fase 2 (estoque baixo, metas e total do dia) já existe: tabela `notifications_outbox` com novos `tipo`, `products.estoque_minimo` e `sales_goals`.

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
