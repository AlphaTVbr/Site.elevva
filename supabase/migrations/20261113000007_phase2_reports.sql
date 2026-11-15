-- =====================================================================
-- 07 · FASE 2 — lucro, rankings, vendas por vendedor, metas, alertas,
--      resumo diário, conferência de caixa, push de pagamento confirmado
--      + preparação da Fase 3 (pagamentos no site)
--
-- Regras:
--  * Faturamento/lucro contam só pedidos PAGOS, pela DATA DO PAGAMENTO (fuso de São Paulo).
--  * Faturamento = produtos já com o desconto do ADM. Frete nunca entra.
--  * Vendedor vê só os próprios números (quantidade e faturamento). Custo e lucro: só ADM.
-- =====================================================================

-- ---------- ajustes de tabelas ----------
alter table public.sales_goals
  add column if not exists metrica text not null default 'faturamento' check (metrica in ('faturamento', 'quantidade')),
  add column if not exists notificada_em timestamptz,
  add column if not exists ativo boolean not null default true;

alter table public.settings
  add column if not exists resumo_diario_hora int not null default 21 check (resumo_diario_hora between 0 and 23),
  add column if not exists resumo_enviado_em date;

-- Fase 3 (não usado ainda): pagamentos feitos dentro do site, por gateway.
create table if not exists public.payments (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders (id) on delete cascade,
  provider     text not null,                 -- ex.: 'mercadopago', 'pagarme'
  metodo       public.pay_method not null,
  status       text not null default 'pendente' check (status in ('pendente', 'aprovado', 'recusado', 'estornado')),
  valor        numeric(12,2) not null,
  external_id  text,
  raw          jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.payments enable row level security;
create policy payments_admin on public.payments for select using (is_admin());

-- ---------- helpers ----------
create or replace function public.sp_date(t timestamptz) returns date
language sql immutable as $$ select (t at time zone 'America/Sao_Paulo')::date $$;

create or replace function public.is_paid(s order_status) returns boolean
language sql immutable as $$ select s in ('pago', 'aguardando_entrega', 'em_entrega', 'entregue') $$;

-- Linhas de venda (item a item) já com desconto rateado
create or replace view public.v_sales_lines with (security_invoker = true) as
select o.id as order_id, o.seller_id, o.pago_em, sp_date(o.pago_em) as dia, o.pago_forma, o.pago_valor,
       oi.product_id, oi.nome, oi.qtd,
       round(oi.preco_unit * oi.qtd * (1 - o.desconto_pct / 100), 2) as receita,
       round(oi.custo_unit * oi.qtd, 2) as custo
from orders o join order_items oi on oi.order_id = o.id
where is_paid(o.status) and o.pago_em is not null;

-- Escopo: ADM pode filtrar por vendedor; vendedor sempre vê só o próprio.
create or replace function public.report_scope(p_seller uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if is_admin() then return p_seller; end if;
  if is_staff() then return auth.uid(); end if;
  raise exception 'Sem permissão';
end $$;

-- ---------- 2.1 resumo / lucro por período ----------
create or replace function public.report_summary(p_from date, p_to date, p_seller uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_seller uuid := report_scope(p_seller); adm boolean := is_admin(); r jsonb; serie jsonb;
begin
  select jsonb_build_object(
    'pedidos', count(distinct order_id), 'itens', coalesce(sum(qtd), 0),
    'faturamento', coalesce(sum(receita), 0),
    'custo', case when adm then coalesce(sum(custo), 0) end,
    'lucro', case when adm then coalesce(sum(receita - custo), 0) end)
  into r
  from v_sales_lines where dia between p_from and p_to and (v_seller is null or seller_id = v_seller);

  select coalesce(jsonb_agg(jsonb_build_object('dia', d, 'faturamento', f, 'lucro', case when adm then l end) order by d), '[]')
  into serie
  from (select gs::date d,
               coalesce((select sum(receita) from v_sales_lines s where s.dia = gs::date and (v_seller is null or s.seller_id = v_seller)), 0) f,
               coalesce((select sum(receita - custo) from v_sales_lines s where s.dia = gs::date and (v_seller is null or s.seller_id = v_seller)), 0) l
        from generate_series(p_from, p_to, interval '1 day') gs) x;
  return r || jsonb_build_object('serie', serie);
end $$;

-- ---------- 2.1 lucro por produto + 2.2 ranking ----------
create or replace function public.report_products(p_from date, p_to date, p_seller uuid default null)
returns table (product_id uuid, nome text, qtd bigint, faturamento numeric, custo numeric, lucro numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_seller uuid := report_scope(p_seller); adm boolean := is_admin();
begin
  return query
  select s.product_id, max(s.nome), sum(s.qtd)::bigint, sum(s.receita),
         case when adm then sum(s.custo) end, case when adm then sum(s.receita - s.custo) end
  from v_sales_lines s
  where s.dia between p_from and p_to and (v_seller is null or s.seller_id = v_seller)
  group by s.product_id
  order by sum(s.qtd) desc, sum(s.receita) desc;
end $$;

-- ---------- 2.2 vendas por vendedor ----------
create or replace function public.report_sellers(p_from date, p_to date)
returns table (seller_id uuid, nome text, pedidos bigint, itens bigint, faturamento numeric, lucro numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_seller uuid := report_scope(null); adm boolean := is_admin();
begin
  return query
  select s.seller_id, coalesce(p.nome, 'Sem vendedor'), count(distinct s.order_id)::bigint, sum(s.qtd)::bigint,
         sum(s.receita), case when adm then sum(s.receita - s.custo) end
  from v_sales_lines s left join profiles p on p.id = s.seller_id
  where s.dia between p_from and p_to and (v_seller is null or s.seller_id = v_seller)
  group by s.seller_id, p.nome
  order by sum(s.receita) desc;
end $$;

-- ---------- 2.5 conferência de caixa (pagamentos confirmados no dia) ----------
create or replace function public.report_cash(p_day date)
returns table (seller_id uuid, vendedor text, forma pay_method, pagamentos bigint, valor_recebido numeric, confirmado_por text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  return query
  select o.seller_id, coalesce(s.nome, 'Sem vendedor'), o.pago_forma, count(*)::bigint, sum(o.pago_valor),
         string_agg(distinct c.nome, ', ')
  from orders o
  left join profiles s on s.id = o.seller_id
  left join profiles c on c.id = o.pago_por
  where o.pago_em is not null and sp_date(o.pago_em) = p_day and is_paid(o.status)
  group by o.seller_id, s.nome, o.pago_forma
  order by 2, 3;
end $$;

-- ---------- 2.3 metas ----------
create or replace function public.goal_end(g sales_goals) returns date
language sql immutable as $$
  select case g.periodo when 'dia' then g.inicio
                        when 'semana' then g.inicio + 6
                        else (date_trunc('month', g.inicio) + interval '1 month - 1 day')::date end;
$$;

create or replace function public.goal_realized(g sales_goals) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(case when g.metrica = 'quantidade' then sum(qtd) else sum(receita) end, 0)
  from v_sales_lines
  where dia between g.inicio and goal_end(g) and (g.seller_id is null or seller_id = g.seller_id);
$$;

create or replace function public.goals_progress(p_only_current boolean default true)
returns table (id uuid, seller_id uuid, vendedor text, periodo text, metrica text, inicio date, fim date,
               valor_meta numeric, realizado numeric, pct numeric)
language plpgsql stable security definer set search_path = public as $$
declare hoje date := sp_date(now());
begin
  if not is_staff() then raise exception 'Sem permissão'; end if;
  return query
  select g.id, g.seller_id, coalesce(p.nome, 'Loja (geral)'), g.periodo, g.metrica, g.inicio, goal_end(g),
         g.valor_meta, goal_realized(g), round(100 * goal_realized(g) / nullif(g.valor_meta, 0), 1)
  from sales_goals g left join profiles p on p.id = g.seller_id
  where g.ativo
    and (is_admin() or g.seller_id = auth.uid() or g.seller_id is null)
    and (not p_only_current or hoje between g.inicio and goal_end(g))
  order by g.inicio desc, g.seller_id nulls first;
end $$;

-- Ao confirmar pagamento: verifica metas e avisa "meta batida" uma única vez.
create or replace function public.check_goals() returns void
language plpgsql security definer set search_path = public as $$
declare g sales_goals; v numeric;
begin
  for g in select * from sales_goals where ativo and notificada_em is null and sp_date(now()) between inicio and goal_end(sales_goals.*) loop
    v := goal_realized(g);
    if v >= g.valor_meta then
      update sales_goals set notificada_em = now() where id = g.id;
      insert into notifications_outbox (tipo, titulo, corpo, url, payload)
      values ('meta_batida', '🏆 Meta batida!',
              coalesce((select nome from profiles where id = g.seller_id), 'Loja') || ' · meta ' || g.periodo || ' de ' ||
                case when g.metrica = 'quantidade' then g.valor_meta::int || ' itens' else money(g.valor_meta) end ||
                ' · realizado ' || case when g.metrica = 'quantidade' then v::int || ' itens' else money(v) end,
              '/painel/metas', jsonb_build_object('goal_id', g.id));
    end if;
  end loop;
end $$;
revoke execute on function public.check_goals() from public, anon, authenticated;

-- ---------- confirm_payment: + push "pagamento confirmado" + metas ----------
create or replace function public.confirm_payment(p_order uuid, p_valor numeric, p_forma pay_method)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_pagamento') then
    raise exception 'Pedido com status "%" não pode ser confirmado como pago', o.status;
  end if;
  if p_valor is null or p_valor <= 0 then raise exception 'Informe o valor recebido'; end if;
  update orders set status = 'pago', pago_valor = p_valor, pago_forma = p_forma, pago_por = auth.uid(),
                    pago_em = now(), reservado_ate = null, updated_at = now()
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, 'pago', auth.uid(), 'Recebido ' || money(p_valor) || ' via ' || p_forma);
  perform log_action('confirmar_pagamento', 'pedido', o.codigo,
    jsonb_build_object('status', o.status, 'total', o.total),
    jsonb_build_object('status', 'pago', 'valor_recebido', p_valor, 'forma', p_forma));
  insert into notifications_outbox (tipo, titulo, corpo, url, payload)
  values ('pagamento_confirmado', '✅ Pagamento confirmado #' || o.codigo,
          coalesce((select nome from profiles where id = o.seller_id), 'Sem vendedor') || ' · ' || money(p_valor) ||
            ' via ' || case p_forma when 'pix' then 'Pix' else 'crédito' end || ' · ok de ' || my_name(),
          '/painel/pedidos?id=' || p_order, jsonb_build_object('order_id', p_order));
  perform check_goals();
end $$;

-- ---------- 2.4 alerta de estoque baixo ----------
create or replace function public.low_stock_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ativo and new.estoque <= new.estoque_minimo and old.estoque > new.estoque_minimo then
    insert into notifications_outbox (tipo, titulo, corpo, url, payload)
    values ('estoque_baixo', '📦 Estoque baixo: ' || new.nome,
            'Restam ' || new.estoque || ' (mínimo ' || new.estoque_minimo || ')', '/painel/produtos',
            jsonb_build_object('product_id', new.id));
  end if;
  return null;
end $$;
create trigger low_stock after update of estoque on public.products
for each row execute function public.low_stock_alert();

-- ---------- 2.4 resumo do dia (pg_cron chama de hora em hora) ----------
create or replace function public.daily_summary_tick() returns void
language plpgsql security definer set search_path = public as $$
declare s settings; hoje date := sp_date(now()); f numeric; n int; l numeric;
begin
  select * into s from settings where id = 1;
  if extract(hour from now() at time zone 'America/Sao_Paulo') < s.resumo_diario_hora then return; end if;
  if s.resumo_enviado_em = hoje then return; end if;
  select coalesce(sum(receita), 0), count(distinct order_id), coalesce(sum(receita - custo), 0)
  into f, n, l from v_sales_lines where dia = hoje;
  insert into notifications_outbox (tipo, titulo, corpo, url)
  values ('total_dia', '📊 Resumo de hoje', n || ' pedido(s) pago(s) · ' || money(f) || ' · lucro ' || money(l), '/painel/relatorios');
  update settings set resumo_enviado_em = hoje where id = 1;
end $$;
revoke execute on function public.daily_summary_tick() from public, anon, authenticated;
select cron.schedule('daily-summary', '5 * * * *', $$ select public.daily_summary_tick(); $$);

grant execute on function public.report_summary(date, date, uuid) to authenticated;
grant execute on function public.report_products(date, date, uuid) to authenticated;
grant execute on function public.report_sellers(date, date) to authenticated;
grant execute on function public.report_cash(date) to authenticated;
grant execute on function public.goals_progress(boolean) to authenticated;

-- Vendedor pode ler metas dele e a geral (para a barra de progresso)
create policy goals_read_staff on public.sales_goals for select using (is_staff() and (seller_id = auth.uid() or seller_id is null));
