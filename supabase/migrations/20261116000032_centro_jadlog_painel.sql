-- Jadlog só aparece no "Novo pedido" do painel, e só para os centros marcados (hoje: RJ).
-- O site do cliente continua só com Sedex e motoboy, em qualquer centro.
alter table public.shipping_centers add column if not exists jadlog_painel boolean not null default false;
update public.shipping_centers set jadlog_painel = (uf = 'RJ');
