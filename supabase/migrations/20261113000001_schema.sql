-- =====================================================================
-- 01 · ESQUEMA
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

create type public.user_role     as enum ('admin', 'vendedor');
create type public.order_status  as enum ('recebido', 'aguardando_pagamento', 'pago', 'aguardando_entrega',
                                          'em_entrega', 'entregue', 'cancelado', 'reserva_expirada');
create type public.pay_method    as enum ('pix', 'credito');
create type public.delivery_type as enum ('motoboy', 'sedex');
create type public.order_channel as enum ('site', 'vendedor', 'link');

-- Configurações da loja (linha única, id = 1). Nada secreto aqui: anon pode ler.
create table public.settings (
  id               int primary key default 1 check (id = 1),
  nome_loja        text not null default 'Elevva Pharma Shop',
  whatsapp_loja    text not null default '',
  origem_cep       text not null default '',
  origem_cidade    text not null default '',
  origem_uf        text not null default '',
  origem_lat       double precision,
  origem_lng       double precision,
  raio_motoboy_km  numeric not null default 40,
  reserva_horas    numeric not null default 4,
  max_parcelas     int not null default 12,
  updated_at       timestamptz not null default now()
);
insert into public.settings (id) values (1);

-- Usuários internos (ADM e vendedores). Removido = soft delete (histórico de vendas é preservado).
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nome        text not null default '',
  email       text,
  role        public.user_role not null default 'vendedor',
  whatsapp    text,
  ativo       boolean not null default false,
  removido_em timestamptz,
  created_at  timestamptz not null default now()
);

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null,
  slug       text not null unique,
  icone      text not null default 'package',
  ordem      int not null default 0,
  ativo      boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  id             uuid primary key default gen_random_uuid(),
  category_id    uuid references public.categories (id) on delete set null,
  nome           text not null,
  slug           text not null unique,
  descricao      text not null default '',
  preco_venda    numeric(12,2) not null check (preco_venda >= 0),
  estoque        int not null default 0 check (estoque >= 0),   -- disponível para venda
  ativo          boolean not null default true,
  destaque       boolean not null default false,
  ordem          int not null default 0,
  cor            text not null default '#8b5cf6',                 -- cor do visual placeholder
  peso_g         int not null default 300,
  altura_cm      numeric not null default 10,
  largura_cm     numeric not null default 15,
  comprimento_cm numeric not null default 20,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index on public.products (category_id);

-- Custo separado para nunca chegar ao cliente (RLS só ADM).
create table public.product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  custo      numeric(12,2) not null default 0 check (custo >= 0),
  updated_at timestamptz not null default now()
);

create table public.product_images (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid not null references public.products (id) on delete cascade,
  url          text not null,
  storage_path text,
  ordem        int not null default 0
);
create index on public.product_images (product_id);

create table public.stock_movements (
  id             bigint generated always as identity primary key,
  product_id     uuid not null references public.products (id) on delete cascade,
  delta          int not null,
  motivo         text not null check (motivo in ('entrada', 'ajuste', 'reserva', 'liberacao')),
  custo_unitario numeric(12,2),
  order_id       uuid,
  user_id        uuid,
  created_at     timestamptz not null default now()
);
create index on public.stock_movements (product_id, created_at desc);

create table public.customers (
  id          uuid primary key default gen_random_uuid(),
  telefone    text not null unique,         -- só dígitos, com DDD
  nome        text not null,
  cep         text,
  logradouro  text,
  bairro      text,
  cidade      text,
  uf          text,
  numero      text,
  complemento text,
  referencia  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.order_links (
  token                   text primary key default encode(extensions.gen_random_bytes(12), 'hex'),
  seller_id               uuid not null references public.profiles (id),
  itens_prefill           jsonb,                -- [{product_id, qtd}] ou null = cliente escolhe
  forma_pagamento_prefill public.pay_method,
  parcelas_prefill        int,
  expira_em               timestamptz not null default now() + interval '24 hours',
  usado_em                timestamptz,
  order_id                uuid,
  created_at              timestamptz not null default now()
);
create index on public.order_links (seller_id, created_at desc);

create table public.orders (
  id                     uuid primary key default gen_random_uuid(),
  codigo                 text not null unique default upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 6)),
  customer_id            uuid references public.customers (id),
  cliente_nome           text not null,
  cliente_telefone       text not null,
  endereco               jsonb not null default '{}',   -- cópia do endereço no momento do pedido
  seller_id              uuid references public.profiles (id),
  canal                  public.order_channel not null,
  link_token             text references public.order_links (token),
  status                 public.order_status not null default 'recebido',
  forma_pagamento        public.pay_method not null,
  parcelas               int not null default 1 check (parcelas between 1 and 24),
  subtotal               numeric(12,2) not null,
  desconto_pct           numeric(5,2) not null default 0 check (desconto_pct between 0 and 100),
  desconto_por           uuid references public.profiles (id),
  desconto_em            timestamptz,
  total                  numeric(12,2) not null,        -- faturamento (produtos - desconto). Frete NÃO entra.
  entrega                public.delivery_type not null default 'motoboy',
  distancia_km           numeric,
  frete_sedex_valor      numeric(12,2),                 -- informativo, pago pelo cliente, fora do caixa
  frete_sedex_servico    text,
  frete_combinado_valor  numeric(12,2),                 -- só registro (motoboy/99/Uber), não soma em nada
  frete_combinado_meio   text,
  reservado_ate          timestamptz,
  aviso_expiracao_em     timestamptz,
  pago_valor             numeric(12,2),
  pago_forma             public.pay_method,
  pago_por               uuid references public.profiles (id),
  pago_em                timestamptz,
  observacao             text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index on public.orders (seller_id, created_at desc);
create index on public.orders (status);
create index on public.orders (created_at desc);
alter table public.order_links add constraint order_links_order_fk foreign key (order_id) references public.orders (id);

create table public.order_items (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  nome       text not null,
  qtd        int not null check (qtd > 0),
  preco_unit numeric(12,2) not null,
  custo_unit numeric(12,2) not null default 0
);
create index on public.order_items (order_id);
create index on public.order_items (product_id);

create table public.order_status_history (
  id         bigint generated always as identity primary key,
  order_id   uuid not null references public.orders (id) on delete cascade,
  de         public.order_status,
  para       public.order_status not null,
  user_id    uuid,
  nota       text,
  created_at timestamptz not null default now()
);
create index on public.order_status_history (order_id);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  ator_id     uuid,
  ator_nome   text,
  acao        text not null,
  entidade    text not null,
  entidade_id text,
  antes       jsonb,
  depois      jsonb,
  created_at  timestamptz not null default now()
);
create index on public.audit_log (created_at desc);

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

-- Fila de notificações. Tipos da Fase 1: novo_pedido, reserva_expirando.
-- Fase 2 (estrutura pronta): estoque_baixo, meta_batida, total_dia.
create table public.notifications_outbox (
  id         bigint generated always as identity primary key,
  tipo       text not null,
  titulo     text not null,
  corpo      text not null,
  url        text default '/painel/dashboard',
  payload    jsonb,
  enviado_em timestamptz,
  erro       text,
  created_at timestamptz not null default now()
);
create index on public.notifications_outbox (enviado_em) where enviado_em is null;

-- Fase 2: metas (só estrutura).
create table public.sales_goals (
  id         uuid primary key default gen_random_uuid(),
  seller_id  uuid references public.profiles (id),   -- null = meta da loja
  periodo    text not null check (periodo in ('dia', 'semana', 'mes')),
  inicio     date not null,
  valor_meta numeric(12,2) not null,
  created_at timestamptz not null default now()
);

-- Fase 2: limite de alerta de estoque baixo por produto.
alter table public.products add column estoque_minimo int not null default 1;
