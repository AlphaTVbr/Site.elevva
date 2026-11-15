-- Telefone brasileiro normalizado: o preenchimento automático do iPhone manda "+55 21 9…" (e às vezes "0 21…").
-- Sem isso o cliente recorrente não era reconhecido e ficava cadastrado duas vezes.
create or replace function public.br_phone(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when d ~ '^55\d{10,11}$' then substr(d, 3)
    when d ~ '^0\d{10,11}$' then substr(d, 2)
    else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- junta cadastros duplicados (55 + número) no cadastro sem o 55
do $$ declare r record; v_alvo uuid; begin
  for r in select id, telefone from customers where telefone ~ '^(55|0)\d{10,11}$' loop
    select id into v_alvo from customers where telefone = br_phone(r.telefone);
    if v_alvo is null then
      update customers set telefone = br_phone(r.telefone) where id = r.id;
      update orders set cliente_telefone = br_phone(r.telefone) where customer_id = r.id;
    else
      update orders set customer_id = v_alvo, cliente_telefone = br_phone(r.telefone) where customer_id = r.id;
      delete from customers where id = r.id;
    end if;
  end loop;
end $$;
update orders set cliente_telefone = br_phone(cliente_telefone) where cliente_telefone ~ '^(55|0)\d{10,11}$';

-- create_order e lookup_customer passam a usar o telefone normalizado
do $$ declare d text := pg_get_functiondef('public.create_order(jsonb)'::regprocedure); begin
  if position('only_digits(p #>> ''{cliente,telefone}'')' in d) = 0 then raise exception 'create_order mudou: revisar'; end if;
  execute replace(d, 'only_digits(p #>> ''{cliente,telefone}'')', 'br_phone(p #>> ''{cliente,telefone}'')');
end $$;

create or replace function public.lookup_customer(p_telefone text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare c customers;
begin
  -- 30 consultas a cada 10 min por IP (operadora de celular divide IP entre muitos clientes)
  if not is_staff() and not rl_hit('lookup:' || req_ip(), 30, 600) then
    return jsonb_build_object('found', false);
  end if;
  select * into c from customers where telefone = br_phone(p_telefone);
  if not found then return jsonb_build_object('found', false); end if;
  return jsonb_build_object(
    'found', true,
    'nome', split_part(c.nome, ' ', 1),
    'endereco', coalesce(nullif(c.bairro, ''), 'Endereço salvo') || ', ' || coalesce(c.cidade, '') || '/' || coalesce(c.uf, '') || ' — CEP ' || left(coalesce(c.cep, ''), 3) || '••-•••',
    'cep', c.cep,
    'cidade', c.cidade,
    'uf', c.uf);
end $$;

-- limite por IP mais folgado (IP compartilhado de operadora); a trava principal é por telefone
create or replace function public.orders_guard_publico() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_abertos int;
begin
  if new.canal = 'vendedor' or is_staff() then return new; end if;
  select count(*) into v_abertos from orders
   where cliente_telefone = new.cliente_telefone
     and status in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento');
  if v_abertos >= 3 then
    raise exception 'Você já tem pedidos em aberto com este telefone. Fale com a loja pelo WhatsApp para finalizar.';
  end if;
  if not rl_hit('pedido:' || req_ip(), 20, 3600) then
    raise exception 'Muitos pedidos em pouco tempo. Tente de novo em alguns minutos ou fale com a loja pelo WhatsApp.';
  end if;
  return new;
end $$;
