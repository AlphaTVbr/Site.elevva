-- =====================================================================
-- 04 · STORAGE, REALTIME E TAREFAS AGENDADAS
-- =====================================================================

-- Fotos dos produtos: leitura pública, escrita só ADM
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do nothing;

create policy "product images admin insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and public.is_admin());
create policy "product images admin update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and public.is_admin());
create policy "product images admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and public.is_admin());

-- Realtime nos painéis (RLS continua valendo)
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.products;

-- Agendamentos
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Expira reservas vencidas (estoque volta sozinho) e gera aviso de "reserva expirando"
select cron.schedule('expire-reservations', '*/5 * * * *', $$ select public.expire_reservations(); $$);

-- Dispara a Edge Function de push a cada minuto (se houver itens na fila).
-- Requer os segredos no Vault: project_url e cron_secret (veja o LEIA-ME).
select cron.schedule('push-admins', '* * * * *', $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/notify-admins',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body    := '{}'::jsonb)
  where exists (select 1 from public.notifications_outbox where enviado_em is null);
$$);
