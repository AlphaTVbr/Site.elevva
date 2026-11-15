-- QA 3: endurecimento (a parte de settings ficou na 029, para aplicar depois)

-- 2) Estender reserva: entre 0,5 e 48 h por vez
create or replace function public.extend_reservation(p_order uuid, p_horas numeric default 4)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  if p_horas is null or p_horas < 0.5 or p_horas > 48 then raise exception 'Informe entre 0,5 e 48 horas'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento') then raise exception 'Só é possível estender reserva ativa'; end if;
  update orders set reservado_ate = biz_add_minutes(greatest(coalesce(reservado_ate, now()), now()), p_horas * 60),
                    aviso_expiracao_em = null, updated_at = now()
  where id = p_order;
  perform log_action('estender_reserva', 'pedido', o.codigo, jsonb_build_object('reservado_ate', o.reservado_ate), jsonb_build_object('horas', p_horas));
end $$;

-- 3) Frete combinado: sem valor negativo/absurdo
create or replace function public.set_shipping_record(p_order uuid, p_valor numeric, p_meio text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  if p_valor is not null and (p_valor < 0 or p_valor > 10000) then raise exception 'Valor de frete inválido'; end if;
  update orders set frete_combinado_valor = round(p_valor, 2), frete_combinado_meio = nullif(left(trim(p_meio), 60), ''), updated_at = now()
  where id = p_order;
end $$;

-- 4) Função interna: não precisa ser chamada pelo app
revoke execute on function public.center_assignee(uuid) from authenticated, anon, public;

-- 5) Textos vindos do site com tamanho limitado (evita lixo gigante no banco)
create or replace function public.limitar_textos_publicos() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'orders' then
    new.observacao := left(new.observacao, 1000);
    new.cliente_nome := left(new.cliente_nome, 120);
  else
    new.nome := left(new.nome, 120);
    new.logradouro := left(new.logradouro, 200); new.bairro := left(new.bairro, 120); new.cidade := left(new.cidade, 120);
    new.uf := left(new.uf, 2); new.numero := left(new.numero, 30);
    new.complemento := left(new.complemento, 200); new.referencia := left(new.referencia, 300);
  end if;
  return new;
end $$;
drop trigger if exists orders_limitar_textos on public.orders;
create trigger orders_limitar_textos before insert or update of observacao, cliente_nome on public.orders
  for each row execute function public.limitar_textos_publicos();
drop trigger if exists customers_limitar_textos on public.customers;
create trigger customers_limitar_textos before insert or update on public.customers
  for each row execute function public.limitar_textos_publicos();

-- 6) Índices de FK que faltavam (ações no grupo)
create index if not exists arremate_vendas_product_id_idx on public.arremate_vendas (product_id);
create index if not exists arremate_vendas_criado_por_idx on public.arremate_vendas (criado_por);
create index if not exists arremate_folhas_criado_por_idx on public.arremate_folhas (criado_por);
create index if not exists arremate_folhas_confirmada_por_idx on public.arremate_folhas (confirmada_por);
create index if not exists arremate_dinamicas_criado_por_idx on public.arremate_dinamicas (criado_por);
