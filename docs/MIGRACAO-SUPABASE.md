# Roteiro: migrar o Supabase para um projeto novo (site fora do ar)

## Situação (24/11/2026)
- Projeto antigo **elevva-pharma** (`zhbjwllazdfnxwotaafz`, org *claudecode* `etspqhsojgvqxzdsjwrd`, sa-east-1, plano Free)
  está **restrito** pelo Supabase: `exceed_cached_egress_quota` → API REST/Auth/Storage respondem **402**.
  O SQL pela API de gerenciamento (MCP `execute_sql`) **continua funcionando** no projeto antigo: é por aí que se leem os dados.
- Causa: fotos de produto (~420 KB cada) servidas em tamanho original. **Já corrigido** na `main` (commit 0f7f8aa):
  fotos passam pela Image Optimization da Vercel (`src/lib/imagem.ts`, `src/components/Foto.tsx`, `vercel.json > images`).
- O dono não consegue pagar o Pro (só tem cartão de débito). Decisão: migrar para um projeto **novo e gratuito**
  na organização **"Elevação"** (criada pelo dono). Projeto vazio *claude* (`abemzwpwbkidxfizqyua`) foi **pausado** para liberar a vaga.
- O projeto novo deve se chamar `elevva`, região **sa-east-1**.

## O que copiar (inventário do projeto antigo)
- 34 tabelas em `public`, 98 funções em `public`, extensões: pgcrypto, uuid-ossp, pg_cron, pg_net, supabase_vault, pg_stat_statements.
- 4 usuários em `auth.users` (+ `auth.identities`): copiar com o **mesmo id e `encrypted_password`** (senhas continuam valendo).
- Vault: `project_url`, `cron_secret`, `vapid_public_key`, `vapid_private_key`, `vapid_subject`
  (ler em `vault.decrypted_secrets` no antigo; `project_url` passa a ser a URL do projeto NOVO).
- pg_cron: `daily-summary`, `push-admins` (chama `notify-admins` via pg_net com `project_url`/`cron_secret` do vault),
  `expire-reservations`, `housekeeping`, `rifinha-expirar`.
- Edge Functions (código em `supabase/functions/`): `shipping-quote` (verify_jwt=false), `admin-users` (false),
  `notify-admins` (false), `arremate-ler` (true), `etiqueta` (true).
- Secrets das Edge Functions (o DONO cola no painel do projeto novo, Edge Functions > Secrets; ninguém lê do antigo):
  `SUPERFRETE_TOKEN` (essencial p/ Sedex), `SUPERFRETE_USER_AGENT`, `MELHOR_ENVIO_TOKEN`, `MELHOR_ENVIO_USER_AGENT`,
  `ANTHROPIC_API_KEY` (leitura de folhas), `CRON_SECRET` (= valor do vault `cron_secret`), `VAPID_*` (= vault).
  `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` já existem por padrão.
- Storage: buckets `product-images` (40 fotos, 16 MB, público), `avatars` (1), `arremates` (privado).
  **As fotos não dá para baixar agora** (Storage do antigo dá 402). Copiar quando a restrição cair (~14/12)
  ou o dono reenvia pelo painel. Sem foto, o site mostra o "holograma" do produto (funciona).

## Passos
1. Esquema: aplicar `supabase/migrations/*.sql` em ordem no projeto novo **ou** (mais fiel) extrair do antigo
   (`pg_get_functiondef`, colunas/constraints/índices/policies/grants) — há migrações aplicadas fora do repositório
   (58 registradas vs 51 arquivos). Ao final, **comparar** antigo × novo: lista de tabelas/colunas, `md5(pg_get_functiondef)`
   de cada função, policies, grants de execução (anon/authenticated), triggers, buckets.
2. Dados: tabela a tabela, `select json_agg(t) from public.<tabela> t` no antigo →
   `insert ... select * from json_populate_recordset(null::public.<tabela>, $json)` no novo, em ordem de FKs
   (ou `set session_replication_role = replica` durante a carga). Depois acertar as sequences (`setval`).
   Inclui `auth.users`/`auth.identities` primeiro. Conferir contagem de linhas de todas as tabelas.
3. Vault + pg_cron no novo (com `project_url` novo).
4. Edge Functions: deploy das 5, mesmo `verify_jwt`. Pedir ao dono os secrets (formulário/painel, nunca no chat).
5. Storage: criar os buckets e policies iguais. Fotos: depois.
6. Vercel (projeto `prj_Do2WGLXa03lqkKGuv72c1CxaAHiT`, time `team_w2CmeuzEIKJ1Eb0xI46qaOA9`):
   trocar `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` (Production/Preview) e **redeploy**.
   Trocar o hostname em `vercel.json > images.remotePatterns` e o teste `tests/unit/foto-otimizada.test.ts`
   para o ref NOVO, e reapontar `product_images.url` (UPDATE trocando o host antigo pelo novo quando as fotos forem copiadas).
7. Teste de ponta a ponta no site real: catálogo, cotação de frete (Sedex/motoboy), pedido, Rifinha (reservar/expirar),
   Lista misteriosa, login no painel, push. Conferir advisors (security/performance) do projeto novo.
8. Pausar o antigo só depois de tudo conferido (fica como cópia; não apagar).
