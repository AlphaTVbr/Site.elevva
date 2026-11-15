-- =====================================================================
-- 03 · ROW LEVEL SECURITY
-- anon: só lê catálogo e configurações; cria pedido via create_order().
-- vendedor: só os próprios pedidos/links. ADM: tudo.
-- =====================================================================
alter table public.settings             enable row level security;
alter table public.profiles             enable row level security;
alter table public.categories           enable row level security;
alter table public.products             enable row level security;
alter table public.product_costs        enable row level security;
alter table public.product_images       enable row level security;
alter table public.stock_movements      enable row level security;
alter table public.customers            enable row level security;
alter table public.order_links          enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.order_status_history enable row level security;
alter table public.audit_log            enable row level security;
alter table public.push_subscriptions   enable row level security;
alter table public.notifications_outbox enable row level security;
alter table public.sales_goals          enable row level security;

-- settings
create policy settings_read  on public.settings for select using (true);
create policy settings_admin on public.settings for update using (is_admin()) with check (is_admin());

-- profiles
create policy profiles_self  on public.profiles for select using (id = auth.uid() or is_admin());
create policy profiles_admin on public.profiles for update using (is_admin()) with check (is_admin());

-- catálogo
create policy categories_read  on public.categories for select using (ativo or is_admin());
create policy categories_admin on public.categories for all using (is_admin()) with check (is_admin());
create policy products_read    on public.products for select using (ativo or is_staff());
create policy products_admin   on public.products for all using (is_admin()) with check (is_admin());
create policy images_read      on public.product_images for select using (true);
create policy images_admin     on public.product_images for all using (is_admin()) with check (is_admin());
create policy costs_admin      on public.product_costs for all using (is_admin()) with check (is_admin());
create policy movements_admin  on public.stock_movements for select using (is_admin());

-- clientes: vendedor vê os clientes dos próprios pedidos
create policy customers_read on public.customers for select using (
  is_admin() or exists (select 1 from orders o where o.customer_id = customers.id and o.seller_id = auth.uid()));

-- pedidos (escrita só via funções)
create policy orders_read on public.orders for select using (is_admin() or (is_staff() and seller_id = auth.uid()));
create policy items_read  on public.order_items for select using (
  exists (select 1 from orders o where o.id = order_items.order_id and (is_admin() or (is_staff() and o.seller_id = auth.uid()))));
create policy history_read on public.order_status_history for select using (
  exists (select 1 from orders o where o.id = order_status_history.order_id and (is_admin() or (is_staff() and o.seller_id = auth.uid()))));
create policy links_read on public.order_links for select using (is_admin() or (is_staff() and seller_id = auth.uid()));

-- auditoria, metas
create policy audit_admin on public.audit_log for select using (is_admin());
create policy goals_admin on public.sales_goals for all using (is_admin()) with check (is_admin());

-- push: só ADM registra o próprio dispositivo
create policy push_own on public.push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid() and is_admin());

-- notifications_outbox: sem políticas => só service_role (Edge Function) acessa.
