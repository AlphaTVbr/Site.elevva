-- =====================================================================
-- 05 · PREÇO POR QUANTIDADE ("A partir de 3 unidades: R$ X cada")
-- Continua sendo preço fixo definido pelo ADM — o vendedor não escolhe.
-- =====================================================================
alter table public.products
  add column qtd_atacado   int check (qtd_atacado is null or qtd_atacado >= 2),
  add column preco_atacado numeric(12,2) check (preco_atacado is null or preco_atacado >= 0),
  add column apresentacao  text;   -- ex.: "Caixa com 4 unidades" (aparece no card e nos detalhes)

create or replace function public.unit_price(p products, q int) returns numeric
language sql immutable as $$
  select case when p.qtd_atacado is not null and p.preco_atacado is not null and q >= p.qtd_atacado
              then p.preco_atacado else p.preco_venda end;
$$;

-- create_order passa a usar unit_price(). Recriamos só o trecho de itens via função auxiliar.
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
  it jsonb; pr products; v_qtd int; v_custo numeric; v_preco numeric;
  v_names text := '';
  v_seller_nome text;
begin
  if v_items is null or jsonb_array_length(v_items) = 0 then raise exception 'Carrinho vazio'; end if;
  if length(v_tel) < 10 or length(v_tel) > 13 then raise exception 'Telefone inválido'; end if;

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

  select * into v_cust from customers where telefone = v_tel;
  if found and coalesce((p ->> 'usar_endereco_salvo')::boolean, false) then
    null;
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

  perform set_config('app.ctx', 'order', true);
  for it in select * from jsonb_array_elements(v_items) loop
    v_qtd := (it ->> 'qtd')::int;
    if v_qtd is null or v_qtd < 1 then raise exception 'Quantidade inválida'; end if;
    select * into pr from products where id = (it ->> 'product_id')::uuid for update;
    if not found or not pr.ativo then raise exception 'Produto indisponível'; end if;
    if pr.estoque < v_qtd then
      raise exception 'ESTOQUE_INSUFICIENTE: % (disponível: %)', pr.nome, pr.estoque;
    end if;
    v_preco := unit_price(pr, v_qtd);
    select custo into v_custo from product_costs where product_id = pr.id;
    update products set estoque = estoque - v_qtd where id = pr.id;
    insert into stock_movements (product_id, delta, motivo, custo_unitario, order_id, user_id)
    values (pr.id, -v_qtd, 'reserva', v_custo, v_order, auth.uid());
    insert into order_items (order_id, product_id, nome, qtd, preco_unit, custo_unit)
    values (v_order, pr.id, pr.nome, v_qtd, v_preco, coalesce(v_custo, 0));
    v_sub := v_sub + v_preco * v_qtd;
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
                            'cliente', jsonb_build_object('nome', v_cust.nome));
end $$;
grant execute on function public.create_order(jsonb) to anon, authenticated;

-- auditoria também para o preço por quantidade
create or replace function public.audit_wholesale_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.ctx', true), '') <> 'order'
     and (new.preco_atacado is distinct from old.preco_atacado or new.qtd_atacado is distinct from old.qtd_atacado) then
    perform log_action('alterar_preco', 'produto', new.id::text,
      jsonb_build_object('nome', old.nome, 'preco_venda', old.preco_venda, 'qtd_atacado', old.qtd_atacado, 'preco_atacado', old.preco_atacado),
      jsonb_build_object('nome', new.nome, 'preco_venda', new.preco_venda, 'qtd_atacado', new.qtd_atacado, 'preco_atacado', new.preco_atacado));
  end if;
  return new;
end $$;
create trigger audit_wholesale before update on public.products
for each row execute function public.audit_wholesale_change();
