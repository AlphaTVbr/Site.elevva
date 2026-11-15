-- =====================================================================
-- 02 · FUNÇÕES, TRIGGERS E REGRAS DE NEGÓCIO
-- Toda escrita sensível passa por funções SECURITY DEFINER que validam
-- permissão, preço e estoque no servidor.
-- =====================================================================

-- ---------- helpers de permissão ----------
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and ativo and removido_em is null);
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and ativo and removido_em is null);
$$;

create or replace function public.my_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nome from profiles where id = auth.uid()), 'sistema');
$$;

create or replace function public.log_action(p_acao text, p_entidade text, p_id text, p_antes jsonb, p_depois jsonb)
returns void language sql security definer set search_path = public as $$
  insert into audit_log (ator_id, ator_nome, acao, entidade, entidade_id, antes, depois)
  values (auth.uid(), my_name(), p_acao, p_entidade, p_id, p_antes, p_depois);
$$;
revoke execute on function public.log_action(text, text, text, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.only_digits(t text) returns text
language sql immutable as $$ select regexp_replace(coalesce(t, ''), '\D', '', 'g'); $$;

create or replace function public.money(v numeric) returns text
language sql immutable as $$ select 'R$ ' || replace(to_char(coalesce(v,0), 'FM999G999G990D00'), ',', '.'); $$;

-- ---------- novo usuário do Auth => profile inativo (ativado pelo ADM) ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, nome, email, role, ativo)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'nome', split_part(new.email, '@', 1)), new.email, 'vendedor', false)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- impede que um usuário se promova sozinho
create or replace function public.protect_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_admin() then
    if new.role is distinct from old.role or new.ativo is distinct from old.ativo
       or new.removido_em is distinct from old.removido_em then
      raise exception 'Sem permissão para alterar perfil';
    end if;
  end if;
  return new;
end $$;
create trigger protect_profile before update on public.profiles
for each row execute function public.protect_profile();

-- ---------- auditoria de preço / estoque / custo feitos manualmente ----------
create or replace function public.audit_product_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if coalesce(current_setting('app.ctx', true), '') = 'order' then
    return new; -- mudanças automáticas de pedido não são "ações manuais"
  end if;
  if new.preco_venda is distinct from old.preco_venda then
    perform log_action('alterar_preco', 'produto', new.id::text,
      jsonb_build_object('nome', old.nome, 'preco_venda', old.preco_venda),
      jsonb_build_object('nome', new.nome, 'preco_venda', new.preco_venda));
  end if;
  if new.estoque is distinct from old.estoque then
    perform log_action('alterar_estoque', 'produto', new.id::text,
      jsonb_build_object('nome', old.nome, 'estoque', old.estoque),
      jsonb_build_object('nome', new.nome, 'estoque', new.estoque));
    insert into stock_movements (product_id, delta, motivo, custo_unitario, user_id)
    values (new.id, new.estoque - old.estoque,
            case when new.estoque > old.estoque then 'entrada' else 'ajuste' end,
            (select custo from product_costs where product_id = new.id), auth.uid());
  end if;
  return new;
end $$;
create trigger audit_product before update on public.products
for each row execute function public.audit_product_change();

create or replace function public.audit_cost_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.custo is distinct from old.custo then
    perform log_action('alterar_custo', 'produto', new.product_id::text,
      jsonb_build_object('custo', old.custo), jsonb_build_object('custo', new.custo));
  end if;
  return new;
end $$;
create trigger audit_cost before insert or update on public.product_costs
for each row execute function public.audit_cost_change();

-- ---------- catálogo público ----------
create or replace function public.public_sellers()
returns table (id uuid, nome text, whatsapp text)
language sql stable security definer set search_path = public as $$
  select id, nome, whatsapp from profiles
  where role = 'vendedor' and ativo and removido_em is null order by nome;
$$;

-- Quantidade reservada por produto em pedidos ainda não pagos (para "última unidade reservada").
create or replace function public.catalog_reservations()
returns table (product_id uuid, qtd bigint, libera_em timestamptz)
language sql stable security definer set search_path = public as $$
  select oi.product_id, sum(oi.qtd), min(o.reservado_ate)
  from orders o join order_items oi on oi.order_id = o.id
  where o.status in ('recebido', 'aguardando_pagamento') and o.reservado_ate > now()
  group by oi.product_id;
$$;

-- Cliente recorrente: devolve dados MASCARADOS (quem digita um telefone alheio não vê o endereço).
create or replace function public.lookup_customer(p_telefone text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c customers;
begin
  select * into c from customers where telefone = only_digits(p_telefone);
  if not found then return jsonb_build_object('found', false); end if;
  return jsonb_build_object(
    'found', true,
    'nome', split_part(c.nome, ' ', 1),
    'endereco', left(coalesce(c.logradouro, ''), 8) || '••• nº ' ||
                case when length(coalesce(c.numero,'')) > 1 then left(c.numero, 1) || '••' else '••' end ||
                ' — ' || coalesce(c.bairro, '') || ', ' || coalesce(c.cidade, '') || '/' || coalesce(c.uf, ''),
    'cep', c.cep,
    'cidade', c.cidade,
    'uf', c.uf);
end $$;

create or replace function public.get_order_link(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l order_links; s profiles;
begin
  select * into l from order_links where token = p_token;
  if not found then return jsonb_build_object('valid', false, 'motivo', 'Link não encontrado'); end if;
  if l.usado_em is not null then return jsonb_build_object('valid', false, 'motivo', 'Este link já foi usado'); end if;
  if l.expira_em < now() then return jsonb_build_object('valid', false, 'motivo', 'Este link expirou (vale 24 horas)'); end if;
  select * into s from profiles where id = l.seller_id;
  return jsonb_build_object('valid', true, 'token', l.token, 'seller_id', s.id, 'seller_nome', s.nome,
    'seller_whatsapp', s.whatsapp, 'itens', l.itens_prefill, 'forma_pagamento', l.forma_pagamento_prefill,
    'parcelas', l.parcelas_prefill, 'expira_em', l.expira_em);
end $$;

-- ---------- estoque ----------
create or replace function public.restore_order_stock(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare it record;
begin
  perform set_config('app.ctx', 'order', true);
  for it in select product_id, qtd from order_items where order_id = p_order and product_id is not null loop
    update products set estoque = estoque + it.qtd where id = it.product_id;
    insert into stock_movements (product_id, delta, motivo, order_id, user_id)
    values (it.product_id, it.qtd, 'liberacao', p_order, auth.uid());
  end loop;
  perform set_config('app.ctx', '', true);
end $$;
revoke execute on function public.restore_order_stock(uuid) from public, anon, authenticated;

-- ---------- criação de pedido (site, link ou caixa do vendedor) ----------
-- p: { items:[{product_id,qtd}], cliente:{nome,telefone,cep,logradouro,bairro,cidade,uf,numero,complemento,referencia},
--      usar_endereco_salvo, forma_pagamento, parcelas, seller_id, entrega, distancia_km,
--      frete_sedex_valor, frete_sedex_servico, link_token, canal, observacao }
create or replace function public.create_order(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_canal order_channel := 'site';
  v_status order_status := 'recebido';
  v_seller uuid;
  v_link order_links;
  v_tel text := only_digits(p #>> '{cliente,telefone}');
  v_cli jsonb := coalesce(p -> 'cliente', '{}');
  v_cust customers;
  v_items jsonb := p -> 'items';
  v_forma pay_method := (p ->> 'forma_pagamento')::pay_method;
  v_parcelas int := greatest(1, coalesce((p ->> 'parcelas')::int, 1));
  v_order uuid;
  v_codigo text;
  v_sub numeric := 0;
  v_horas numeric;
  it jsonb; pr products; v_qtd int; v_custo numeric;
  v_names text := '';
  v_seller_nome text;
begin
  if v_items is null or jsonb_array_length(v_items) = 0 then raise exception 'Carrinho vazio'; end if;
  if length(v_tel) < 10 or length(v_tel) > 13 then raise exception 'Telefone inválido'; end if;

  -- origem do pedido
  if coalesce(p ->> 'canal', '') = 'vendedor' and is_staff() then
    v_canal := 'vendedor';
    v_status := 'aguardando_pagamento';
    v_seller := case when is_admin() and p ->> 'seller_id' is not null then (p ->> 'seller_id')::uuid else auth.uid() end;
  elsif p ->> 'link_token' is not null then
    select * into v_link from order_links where token = p ->> 'link_token' for update;
    if not found or v_link.usado_em is not null or v_link.expira_em < now() then
      raise exception 'Link de pedido inválido ou expirado';
    end if;
    v_canal := 'link';
    v_seller := v_link.seller_id;
    if v_link.itens_prefill is not null then v_items := v_link.itens_prefill; end if;
    if v_link.forma_pagamento_prefill is not null then v_forma := v_link.forma_pagamento_prefill; end if;
    if v_link.parcelas_prefill is not null then v_parcelas := v_link.parcelas_prefill; end if;
  else
    if p ->> 'seller_id' is not null and exists (select 1 from profiles where id = (p ->> 'seller_id')::uuid and ativo and removido_em is null) then
      v_seller := (p ->> 'seller_id')::uuid;
    end if;
  end if;
  if v_forma = 'pix' then v_parcelas := 1; end if;

  -- cliente (telefone identifica)
  select * into v_cust from customers where telefone = v_tel;
  if found and coalesce((p ->> 'usar_endereco_salvo')::boolean, false) then
    null; -- usa o endereço salvo sem expor ao navegador
  else
    if length(trim(coalesce(v_cli ->> 'nome', ''))) < 2 then raise exception 'Informe o nome'; end if;
    insert into customers (telefone, nome, cep, logradouro, bairro, cidade, uf, numero, complemento, referencia)
    values (v_tel, trim(v_cli ->> 'nome'), only_digits(v_cli ->> 'cep'), v_cli ->> 'logradouro', v_cli ->> 'bairro',
            v_cli ->> 'cidade', v_cli ->> 'uf', v_cli ->> 'numero', v_cli ->> 'complemento', v_cli ->> 'referencia')
    on conflict (telefone) do update set
      nome = excluded.nome, cep = excluded.cep, logradouro = excluded.logradouro, bairro = excluded.bairro,
      cidade = excluded.cidade, uf = excluded.uf, numero = excluded.numero, complemento = excluded.complemento,
      referencia = excluded.referencia, updated_at = now()
    returning * into v_cust;
  end if;

  select reserva_horas into v_horas from settings where id = 1;

  insert into orders (customer_id, cliente_nome, cliente_telefone, endereco, seller_id, canal, link_token, status,
                      forma_pagamento, parcelas, subtotal, total, entrega, distancia_km, frete_sedex_valor,
                      frete_sedex_servico, reservado_ate, observacao)
  values (v_cust.id, v_cust.nome, v_tel,
          jsonb_build_object('cep', v_cust.cep, 'logradouro', v_cust.logradouro, 'bairro', v_cust.bairro,
                             'cidade', v_cust.cidade, 'uf', v_cust.uf, 'numero', v_cust.numero,
                             'complemento', v_cust.complemento, 'referencia', v_cust.referencia),
          v_seller, v_canal, v_link.token, v_status, v_forma, v_parcelas, 0, 0,
          coalesce((p ->> 'entrega')::delivery_type, 'motoboy'), (p ->> 'distancia_km')::numeric,
          (p ->> 'frete_sedex_valor')::numeric, p ->> 'frete_sedex_servico',
          now() + make_interval(mins => (v_horas * 60)::int), p ->> 'observacao')
  returning id, codigo into v_order, v_codigo;

  -- itens: trava a linha do produto, valida e baixa estoque (reserva)
  perform set_config('app.ctx', 'order', true);
  for it in select * from jsonb_array_elements(v_items) loop
    v_qtd := (it ->> 'qtd')::int;
    if v_qtd is null or v_qtd < 1 then raise exception 'Quantidade inválida'; end if;
    select * into pr from products where id = (it ->> 'product_id')::uuid for update;
    if not found or not pr.ativo then raise exception 'Produto indisponível'; end if;
    if pr.estoque < v_qtd then
      raise exception 'ESTOQUE_INSUFICIENTE: % (disponível: %)', pr.nome, pr.estoque;
    end if;
    select custo into v_custo from product_costs where product_id = pr.id;
    update products set estoque = estoque - v_qtd where id = pr.id;
    insert into stock_movements (product_id, delta, motivo, custo_unitario, order_id, user_id)
    values (pr.id, -v_qtd, 'reserva', v_custo, v_order, auth.uid());
    insert into order_items (order_id, product_id, nome, qtd, preco_unit, custo_unit)
    values (v_order, pr.id, pr.nome, v_qtd, pr.preco_venda, coalesce(v_custo, 0));
    v_sub := v_sub + pr.preco_venda * v_qtd;
    v_names := v_names || case when v_names = '' then '' else ', ' end || v_qtd || 'x ' || pr.nome;
  end loop;
  perform set_config('app.ctx', '', true);

  update orders set subtotal = v_sub, total = v_sub where id = v_order;
  insert into order_status_history (order_id, de, para, user_id, nota) values (v_order, null, v_status, auth.uid(), v_canal::text);
  if v_link.token is not null then
    update order_links set usado_em = now(), order_id = v_order where token = v_link.token;
  end if;

  select nome into v_seller_nome from profiles where id = v_seller;
  insert into notifications_outbox (tipo, titulo, corpo, url, payload)
  values ('novo_pedido',
          case when v_canal = 'site' then '🛒 Compra no site #' || v_codigo else '💰 Venda nova #' || v_codigo end,
          coalesce(v_seller_nome, 'Sem vendedor') || ' · ' || v_names || ' · ' || money(v_sub) || ' · ' ||
            replace(v_status::text, '_', ' '),
          '/painel/pedidos?id=' || v_order,
          jsonb_build_object('order_id', v_order));

  return jsonb_build_object('id', v_order, 'codigo', v_codigo, 'total', v_sub, 'seller_id', v_seller,
                            'forma_pagamento', v_forma, 'parcelas', v_parcelas,
                            'reservado_ate', (select reservado_ate from orders where id = v_order),
                            'cliente', jsonb_build_object('nome', v_cust.nome)) ;
end $$;
grant execute on function public.create_order(jsonb) to anon, authenticated;

-- ---------- permissão sobre um pedido ----------
create or replace function public.can_manage_order(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or (is_staff() and exists (select 1 from orders where id = p_order and seller_id = auth.uid()));
$$;

-- ---------- mudança de status ----------
create or replace function public.set_order_status(p_order uuid, p_status order_status, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o orders; ok boolean;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  ok := case o.status
    when 'recebido'             then p_status in ('aguardando_pagamento', 'cancelado')
    when 'aguardando_pagamento' then p_status in ('cancelado')
    when 'pago'                 then p_status in ('aguardando_entrega', 'em_entrega', 'cancelado')
    when 'aguardando_entrega'   then p_status in ('em_entrega', 'cancelado')
    when 'em_entrega'           then p_status in ('entregue', 'cancelado')
    else false end;
  if not ok then raise exception 'Mudança de status não permitida: % → %', o.status, p_status; end if;

  if p_status = 'cancelado' then
    perform restore_order_stock(p_order);
    perform log_action('cancelar_pedido', 'pedido', o.codigo, jsonb_build_object('status', o.status), jsonb_build_object('status', p_status, 'nota', p_nota));
  end if;
  update orders set status = p_status, updated_at = now(),
    reservado_ate = case when p_status in ('cancelado') then null else reservado_ate end
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota) values (p_order, o.status, p_status, auth.uid(), p_nota);
end $$;

-- ---------- confirmação de pagamento (vendedor dono ou ADM; vale direto, fica registrado) ----------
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
end $$;

create or replace function public.extend_reservation(p_order uuid, p_horas numeric default 4)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_pagamento') then raise exception 'Só é possível estender reserva ativa'; end if;
  update orders set reservado_ate = greatest(coalesce(reservado_ate, now()), now()) + make_interval(mins => (p_horas * 60)::int),
                    aviso_expiracao_em = null, updated_at = now()
  where id = p_order;
  perform log_action('estender_reserva', 'pedido', o.codigo, jsonb_build_object('reservado_ate', o.reservado_ate),
    jsonb_build_object('horas', p_horas));
end $$;

create or replace function public.set_shipping_record(p_order uuid, p_valor numeric, p_meio text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  update orders set frete_combinado_valor = p_valor, frete_combinado_meio = nullif(trim(p_meio), ''), updated_at = now()
  where id = p_order;
end $$;

-- ---------- desconto: só ADM, pontual, registrado ----------
create or replace function public.apply_discount(p_order uuid, p_pct numeric)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not is_admin() then raise exception 'Apenas o ADM pode liberar desconto'; end if;
  if p_pct < 0 or p_pct > 100 then raise exception 'Percentual inválido'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_pagamento') then raise exception 'Desconto só antes do pagamento'; end if;
  update orders set desconto_pct = p_pct, desconto_por = auth.uid(), desconto_em = now(),
                    total = round(subtotal * (1 - p_pct / 100), 2), updated_at = now()
  where id = p_order;
  perform log_action('liberar_desconto', 'pedido', o.codigo,
    jsonb_build_object('desconto_pct', o.desconto_pct, 'total', o.total),
    jsonb_build_object('desconto_pct', p_pct, 'total', round(o.subtotal * (1 - p_pct / 100), 2)));
end $$;

-- ---------- link de pedido (24 h) ----------
create or replace function public.create_order_link(p_itens jsonb, p_forma pay_method, p_parcelas int)
returns text language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not is_staff() then raise exception 'Sem permissão'; end if;
  insert into order_links (seller_id, itens_prefill, forma_pagamento_prefill, parcelas_prefill)
  values (auth.uid(), case when p_itens is null or jsonb_array_length(p_itens) = 0 then null else p_itens end, p_forma, p_parcelas)
  returning token into t;
  return t;
end $$;

-- ---------- reservas: expiração + aviso (rodado pelo pg_cron) ----------
create or replace function public.expire_reservations()
returns int language plpgsql security definer set search_path = public as $$
declare o record; n int := 0;
begin
  -- aviso 30 min antes
  for o in select id, codigo, cliente_nome, total, reservado_ate from orders
           where status in ('recebido', 'aguardando_pagamento') and aviso_expiracao_em is null
             and reservado_ate between now() and now() + interval '30 minutes' loop
    update orders set aviso_expiracao_em = now() where id = o.id;
    insert into notifications_outbox (tipo, titulo, corpo, url, payload)
    values ('reserva_expirando', '⏳ Reserva expirando #' || o.codigo,
            o.cliente_nome || ' · ' || money(o.total) || ' · expira às ' ||
              to_char(o.reservado_ate at time zone 'America/Sao_Paulo', 'HH24:MI'),
            '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id));
  end loop;

  for o in select id, status from orders
           where status in ('recebido', 'aguardando_pagamento') and reservado_ate < now() for update skip locked loop
    perform restore_order_stock(o.id);
    update orders set status = 'reserva_expirada', updated_at = now() where id = o.id;
    insert into order_status_history (order_id, de, para, nota) values (o.id, o.status, 'reserva_expirada', 'expirou automaticamente');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.expire_reservations() from public, anon, authenticated;

-- ---------- dashboard ADM ----------
create or replace function public.dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := (now() at time zone 'America/Sao_Paulo')::date; r jsonb;
begin
  if not is_admin() then raise exception 'Sem permissão'; end if;
  select jsonb_build_object(
    'pedidos_hoje', count(*) filter (where status not in ('cancelado', 'reserva_expirada')),
    'vendido_hoje', coalesce(sum(total) filter (where status not in ('cancelado', 'reserva_expirada')), 0),
    'recebido_hoje', coalesce((select sum(pago_valor) from orders where (pago_em at time zone 'America/Sao_Paulo')::date = d), 0)
  ) into r
  from orders where (created_at at time zone 'America/Sao_Paulo')::date = d;
  r := r || jsonb_build_object('por_status',
    coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from orders group by status) s), '{}'::jsonb));
  return r;
end $$;

-- funções públicas
grant execute on function public.public_sellers() to anon, authenticated;
grant execute on function public.catalog_reservations() to anon, authenticated;
grant execute on function public.lookup_customer(text) to anon, authenticated;
grant execute on function public.get_order_link(text) to anon, authenticated;
