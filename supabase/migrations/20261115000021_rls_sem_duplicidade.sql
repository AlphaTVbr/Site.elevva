-- Uma só regra de LEITURA por tabela (antes a regra "ADM pode tudo" também valia para leitura e o banco
-- avaliava as duas a cada consulta). O ADM continua lendo tudo pela regra de leitura; escrever segue só para ADM.
do $$
declare t record;
begin
  for t in select * from (values
    ('business_closures', 'business_closures_admin'),
    ('categories',        'categories_admin'),
    ('product_images',    'images_admin'),
    ('products',          'products_admin'),
    ('sales_goals',       'goals_admin'),
    ('shipping_centers',  'shipping_centers_admin')
  ) v(tabela, politica)
  loop
    execute format('drop policy if exists %I on public.%I', t.politica, t.tabela);
    execute format('create policy %I on public.%I for insert with check ((select is_admin()))', t.politica || '_ins', t.tabela);
    execute format('create policy %I on public.%I for update using ((select is_admin())) with check ((select is_admin()))', t.politica || '_upd', t.tabela);
    execute format('create policy %I on public.%I for delete using ((select is_admin()))', t.politica || '_del', t.tabela);
  end loop;
end $$;

-- leitura: as que dependiam da regra "ADM pode tudo" passam a incluir o ADM explicitamente
drop policy if exists goals_read_staff on public.sales_goals;
create policy goals_read_staff on public.sales_goals for select using (
  (select is_admin()) or ((select is_staff()) and (seller_id = (select auth.uid()) or seller_id is null)));

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories for select using (ativo or (select is_admin()));

drop policy if exists products_read on public.products;
create policy products_read on public.products for select using (ativo or (select is_staff()));

drop policy if exists shipping_centers_staff_read on public.shipping_centers;
create policy shipping_centers_staff_read on public.shipping_centers for select using ((select is_staff()));
