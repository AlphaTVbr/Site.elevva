-- Etiqueta SuperFrete gerada direto no painel (Edge Function "etiqueta").
-- A etiqueta exige CPF/CNPJ do destinatário: guardado no cliente (reaproveita nos próximos pedidos) e no pedido.
alter table public.customers add column if not exists documento text;
alter table public.orders add column if not exists cliente_documento text;

alter table public.orders add column if not exists etiqueta_id text;            -- id da etiqueta no SuperFrete
alter table public.orders add column if not exists etiqueta_status text;        -- pending | released | posted | delivered | canceled
alter table public.orders add column if not exists etiqueta_servico text;       -- Sedex | Jadlog
alter table public.orders add column if not exists etiqueta_valor numeric(12,2);
alter table public.orders add column if not exists etiqueta_gerada_em timestamptz;
alter table public.orders add column if not exists etiqueta_gerada_por uuid references public.profiles(id) on delete set null;
alter table public.orders add column if not exists etiqueta_erro text;
create index if not exists orders_etiqueta_gerada_por_idx on public.orders (etiqueta_gerada_por);

-- O navegador não escreve nesses campos: só a Edge Function (service role). Equipe só lê pelo RLS de orders.
comment on column public.orders.etiqueta_id is 'Gerado pela Edge Function etiqueta (SuperFrete); não editar à mão';
