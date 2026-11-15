-- QA: endurecimento de segurança, limites de uso, RLS, índices e limpeza.

-- ===================== limites de uso (rate limit) =====================
create table if not exists public.rate_limits (
  chave text not null,
  janela timestamptz not null,
  n int not null default 0,
  primary key (chave, janela)
);
alter table public.rate_limits enable row level security; -- só o servidor usa

-- IP de quem chama (PostgREST repassa os cabeçalhos da requisição)
create or replace function public.req_ip() returns text
language sql stable set search_path = public as $$
  select coalesce(
    nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
    nullif(trim(split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1)), ''),
    'desconhecido')
$$;

-- conta uma tentativa; devolve true enquanto estiver dentro do limite
create or replace function public.rl_hit(p_chave text, p_limite int, p_janela_seg int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_j timestamptz := to_timestamp(floor(extract(epoch from now()) / p_janela_seg) * p_janela_seg); v_n int;
begin
  insert into rate_limits (chave, janela, n) values (p_chave, v_j, 1)
  on conflict (chave, janela) do update set n = rate_limits.n + 1
  returning n into v_n;
  return v_n <= p_limite;
end $$;
revoke all on function public.rl_hit(text, int, int) from public, anon, authenticated;
revoke all on function public.req_ip() from public, anon, authenticated;

-- ===================== cliente recorrente: menos dados + limite =====================
create or replace function public.lookup_customer(p_telefone text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare c customers;
begin
  -- 8 consultas a cada 10 min por IP: impede varrer telefones em sequência
  if not is_staff() and not rl_hit('lookup:' || req_ip(), 8, 600) then
    return jsonb_build_object('found', false);
  end if;
  select * into c from customers where telefone = only_digits(p_telefone);
  if not found then return jsonb_build_object('found', false); end if;
  return jsonb_build_object(
    'found', true,
    'nome', split_part(c.nome, ' ', 1),
    -- sem rua nem número: só o suficiente para a pessoa reconhecer o próprio endereço
    'endereco', 'CEP ' || left(coalesce(c.cep, ''), 3) || '••-••• — ' || coalesce(c.bairro, '') || ', ' || coalesce(c.cidade, '') || '/' || coalesce(c.uf, ''),
    'cep', c.cep,
    'cidade', c.cidade,
    'uf', c.uf);
end $$;

-- ===================== pedidos públicos: limite por telefone e por IP =====================
create or replace function public.orders_guard_publico() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_abertos int;
begin
  if new.canal = 'vendedor' or is_staff() then return new; end if;
  select count(*) into v_abertos from orders
   where cliente_telefone = new.cliente_telefone
     and status in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento');
  if v_abertos >= 3 then
    raise exception 'Você já tem pedidos em aberto. Fale com a loja pelo WhatsApp para finalizar.';
  end if;
  if not rl_hit('pedido:' || req_ip(), 6, 3600) then
    raise exception 'Muitos pedidos em pouco tempo. Tente de novo mais tarde ou fale com a loja pelo WhatsApp.';
  end if;
  return new;
end $$;
revoke all on function public.orders_guard_publico() from public, anon, authenticated;
drop trigger if exists orders_guard_publico on public.orders;
create trigger orders_guard_publico before insert on public.orders
  for each row execute function public.orders_guard_publico();

-- ===================== funções internas fora do alcance público =====================
-- (biz_is_open / biz_next_open continuam públicas: a página de obrigado mostra o horário)
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('business_closures_log', 'settings_log_horario', 'shipping_centers_check',
                                                       'biz_window', 'biz_add_minutes', 'biz_minutes_between')
  loop execute format('revoke execute on function %s from public, anon', f); end loop;
end $$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('business_closures_log', 'settings_log_horario', 'shipping_centers_check')
  loop execute format('revoke execute on function %s from authenticated', f); end loop;
end $$;

-- ===================== RLS: quem assumiu o pedido também vê itens/cliente/histórico =====================
-- e (select ...) para o Postgres calcular o usuário uma vez por consulta, não por linha
drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select using (
  (select is_admin()) or ((select is_staff()) and (
    seller_id = (select auth.uid()) or responsavel_id = (select auth.uid())
    or (canal = 'site' and status = 'aguardando_atendimento' and responsavel_id is null))));

drop policy if exists items_read on public.order_items;
create policy items_read on public.order_items for select using (exists (
  select 1 from orders o where o.id = order_items.order_id and ((select is_admin()) or ((select is_staff()) and (
    o.seller_id = (select auth.uid()) or o.responsavel_id = (select auth.uid())
    or (o.canal = 'site' and o.status = 'aguardando_atendimento' and o.responsavel_id is null))))));

drop policy if exists history_read on public.order_status_history;
create policy history_read on public.order_status_history for select using (exists (
  select 1 from orders o where o.id = order_status_history.order_id and ((select is_admin()) or ((select is_staff()) and (
    o.seller_id = (select auth.uid()) or o.responsavel_id = (select auth.uid()))))));

drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select using (
  (select is_admin()) or ((select is_staff()) and exists (
    select 1 from orders o where o.customer_id = customers.id
      and (o.seller_id = (select auth.uid()) or o.responsavel_id = (select auth.uid())))));

drop policy if exists links_read on public.order_links;
create policy links_read on public.order_links for select using (
  (select is_admin()) or ((select is_staff()) and seller_id = (select auth.uid())));

drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles for select using (id = (select auth.uid()) or (select is_admin()));

drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select is_admin()));

drop policy if exists goals_read_staff on public.sales_goals;
create policy goals_read_staff on public.sales_goals for select using (
  (select is_staff()) and (seller_id = (select auth.uid()) or seller_id is null));

-- ===================== índices nas chaves estrangeiras sem índice =====================
do $$ declare r record; begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col, c.conrelid::regclass::text as tname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_class cl on cl.oid = c.conrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where c.contype = 'f' and n.nspname = 'public' and array_length(c.conkey, 1) = 1
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
  loop
    execute format('create index if not exists %I on %s (%I)', 'idx_' || replace(r.tname, 'public.', '') || '_' || r.col, r.tbl, r.col);
  end loop;
end $$;

-- ===================== limpeza diária =====================
create or replace function public.housekeeping() returns void
language sql security definer set search_path = public as $$
  delete from shipping_quotes where coalesce(valido_ate, expira_em, criado_em) < now() - interval '30 days';
  delete from notifications_outbox where created_at < now() - interval '30 days' and (enviado_em is not null or erro is not null);
  delete from shipping_errors where created_at < now() - interval '90 days';
  delete from rate_limits where janela < now() - interval '2 days';
$$;
revoke all on function public.housekeeping() from public, anon, authenticated;
select cron.unschedule('housekeeping') where exists (select 1 from cron.job where jobname = 'housekeeping');
select cron.schedule('housekeeping', '30 6 * * *', 'select public.housekeeping()'); -- 03:30 em Brasília
