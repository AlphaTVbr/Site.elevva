-- =====================================================================
-- 12 · MÓDULO DE FRETE
-- Centros de envio (RJ/SP), cotação guardada no servidor, registro de erros,
-- frete do Sedex como repasse (fora de faturamento/lucro/ranking/metas).
-- =====================================================================

-- ---------- Centros de envio ----------
create table if not exists public.shipping_centers (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  cep text not null check (cep ~ '^\d{8}$'),
  logradouro text, numero text, complemento text, bairro text, cidade text, uf text,
  lat double precision, lng double precision,
  geocodificado_em timestamptz, geocode_fonte text,
  ativo boolean not null default true,
  ordem int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.shipping_centers enable row level security;
drop policy if exists shipping_centers_staff_read on public.shipping_centers;
create policy shipping_centers_staff_read on public.shipping_centers for select using (is_staff());
drop policy if exists shipping_centers_admin on public.shipping_centers;
create policy shipping_centers_admin on public.shipping_centers for all using (is_admin()) with check (is_admin());

-- ---------- Coordenadas de CEP (cache, só o servidor usa) ----------
create table if not exists public.cep_geocache (
  cep text primary key check (cep ~ '^\d{8}$'),
  lat double precision not null, lng double precision not null,
  fonte text not null, created_at timestamptz not null default now()
);
alter table public.cep_geocache enable row level security;

-- ---------- Cotações guardadas (cache + comprovante do valor no pedido) ----------
create table if not exists public.shipping_quotes (
  id uuid primary key default gen_random_uuid(),
  chave text not null,
  cep_destino text not null,
  itens_chave text not null,
  resultado jsonb not null,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null,            -- até quando serve de cache
  valido_ate timestamptz not null            -- até quando pode ser usada para fechar o pedido
);
create index if not exists shipping_quotes_chave_idx on public.shipping_quotes (chave, expira_em desc);
alter table public.shipping_quotes enable row level security;

-- ---------- Erros de frete (ADM consulta) ----------
create table if not exists public.shipping_errors (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  etapa text not null,
  cep text,
  centro_id uuid references public.shipping_centers(id) on delete set null,
  provedor text,
  mensagem text not null,
  detalhe jsonb,
  order_id uuid references public.orders(id) on delete set null
);
create index if not exists shipping_errors_created_idx on public.shipping_errors (created_at desc);
alter table public.shipping_errors enable row level security;
drop policy if exists shipping_errors_admin_read on public.shipping_errors;
create policy shipping_errors_admin_read on public.shipping_errors for select using (is_admin());
drop policy if exists shipping_errors_admin_delete on public.shipping_errors;
create policy shipping_errors_admin_delete on public.shipping_errors for delete using (is_admin());

-- ---------- Configurações ----------
alter table public.settings
  add column if not exists fator_rota numeric not null default 1.3 check (fator_rota >= 1 and fator_rota <= 3),
  add column if not exists cotacao_cache_min int not null default 10 check (cotacao_cache_min between 1 and 120),
  add column if not exists frete_provedor text not null default 'superfrete' check (frete_provedor in ('superfrete', 'melhorenvio')),
  add column if not exists frete_simular_falha text not null default 'nenhuma'
    check (frete_simular_falha in ('nenhuma', 'coordenadas', 'primeiro_centro', 'todos_centros'));
update public.settings set raio_motoboy_km = 40 where raio_motoboy_km is null;

-- ---------- Produtos: medidas passam a ser obrigatórias de verdade (sem valor "inventado") ----------
alter table public.products
  alter column peso_g drop not null, alter column peso_g drop default,
  alter column altura_cm drop not null, alter column altura_cm drop default,
  alter column largura_cm drop not null, alter column largura_cm drop default,
  alter column comprimento_cm drop not null, alter column comprimento_cm drop default;

create or replace function public.product_has_dims(p products) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p.peso_g, 0) > 0 and coalesce(p.altura_cm, 0) > 0 and coalesce(p.largura_cm, 0) > 0 and coalesce(p.comprimento_cm, 0) > 0
$$;

-- ---------- Pedidos ----------
alter table public.orders
  add column if not exists envio_centro_id uuid references public.shipping_centers(id) on delete set null,
  add column if not exists envio_centro_nome text,
  add column if not exists frete_sedex_prazo_dias int,
  add column if not exists frete_provedor text,
  add column if not exists frete_cotacao_id uuid,
  add column if not exists frete_cotacao jsonb,
  add column if not exists frete_pendente boolean not null default false,
  add column if not exists frete_pendente_motivo text,
  add column if not exists pago_produtos numeric,
  add column if not exists pago_frete numeric;
update public.orders set pago_produtos = pago_valor, pago_frete = 0 where pago_valor is not null and pago_produtos is null;

-- Estoque por centro no futuro: as movimentações já podem apontar o centro (hoje fica vazio, estoque é único).
alter table public.stock_movements add column if not exists center_id uuid references public.shipping_centers(id) on delete set null;

-- ---------- Chave canônica do carrinho: "produto:qtd,produto:qtd" em ordem ----------
create or replace function public.cart_key(p_items jsonb) returns text
language sql immutable set search_path = public as $$
  select coalesce(string_agg((x ->> 'product_id') || ':' || (x ->> 'qtd'), ',' order by x ->> 'product_id'), '')
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
$$;

-- ---------- create_order: frete vem da cotação guardada no servidor ----------
create or replace function public.create_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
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
  -- frete
  q shipping_quotes;
  r jsonb;
  v_entrega delivery_type := 'a_combinar';
  v_frete numeric; v_prazo int; v_serv text; v_prov text; v_km numeric;
  v_centro uuid; v_centro_nome text;
  v_pend boolean := false; v_motivo text;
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

  -- FRETE: só vale a cotação guardada no servidor, para o mesmo CEP e o mesmo carrinho, dentro da validade.
  if p ->> 'frete_cotacao_id' is not null then
    select * into q from shipping_quotes where id = (p ->> 'frete_cotacao_id')::uuid;
  end if;
  if q.id is null then
    v_pend := true; v_motivo := 'Pedido sem cotação de frete';
  elsif q.valido_ate < now() then
    v_pend := true; v_motivo := 'Cotação de frete vencida';
  elsif q.cep_destino <> only_digits(v_cust.cep) then
    v_pend := true; v_motivo := 'CEP do pedido diferente do CEP cotado';
  elsif q.itens_chave <> cart_key(v_items) then
    v_pend := true; v_motivo := 'Carrinho mudou depois da cotação';
  else
    r := q.resultado;
    v_entrega := coalesce((r ->> 'modalidade')::delivery_type, 'a_combinar');
    v_centro := nullif(r #>> '{centro,id}', '')::uuid;
    v_centro_nome := r #>> '{centro,nome}';
    v_km := (r ->> 'distancia_km')::numeric;
    if v_entrega = 'sedex' then
      v_frete := (r #>> '{sedex,valor}')::numeric;
      v_prazo := (r #>> '{sedex,prazo_dias}')::int;
      v_serv := r #>> '{sedex,servico}';
      v_prov := r #>> '{sedex,provedor}';
    elsif v_entrega = 'a_combinar' then
      v_pend := true; v_motivo := coalesce(r ->> 'motivo', 'Frete a combinar');
    end if;
  end if;
  if v_pend then v_entrega := 'a_combinar'; v_frete := null; end if;

  select reserva_horas into v_horas from settings where id = 1;
  insert into orders (customer_id, cliente_nome, cliente_telefone, endereco, seller_id, canal, link_token, status,
                      forma_pagamento, parcelas, subtotal, total, entrega, distancia_km, frete_sedex_valor,
                      frete_sedex_servico, frete_sedex_prazo_dias, frete_provedor, frete_cotacao_id, frete_cotacao,
                      envio_centro_id, envio_centro_nome, frete_pendente, frete_pendente_motivo,
                      reservado_ate, observacao)
  values (v_cust.id, v_cust.nome, v_tel,
          jsonb_build_object('cep', v_cust.cep, 'logradouro', v_cust.logradouro, 'bairro', v_cust.bairro,
                             'cidade', v_cust.cidade, 'uf', v_cust.uf, 'numero', v_cust.numero,
                             'complemento', v_cust.complemento, 'referencia', v_cust.referencia),
          v_seller, v_canal, v_link.token, v_status, v_forma, v_parcelas, 0, 0,
          v_entrega, v_km, v_frete, v_serv, v_prazo, v_prov, q.id, q.resultado,
          v_centro, v_centro_nome, v_pend, v_motivo,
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
    insert into stock_movements (product_id, delta, motivo, custo_unitario, order_id, user_id, center_id)
    values (pr.id, -v_qtd, 'reserva', v_custo, v_order, auth.uid(), null);
    insert into order_items (order_id, product_id, nome, qtd, preco_unit, custo_unit)
    values (v_order, pr.id, pr.nome, v_qtd, v_preco, coalesce(v_custo, 0));
    v_sub := v_sub + v_preco * v_qtd;
    v_names := v_names || case when v_names = '' then '' else ', ' end || v_qtd || 'x ' || pr.nome;
  end loop;
  perform set_config('app.ctx', '', true);

  -- total = produtos + frete do Sedex (repasse). Motoboy nunca soma.
  update orders set subtotal = v_sub, total = v_sub + coalesce(v_frete, 0) where id = v_order;
  insert into order_status_history (order_id, de, para, user_id, nota) values (v_order, null, v_status, auth.uid(), v_canal::text);
  if v_pend then
    insert into shipping_errors (etapa, cep, mensagem, order_id, detalhe)
    values ('pedido', only_digits(v_cust.cep), 'Pedido com frete pendente: ' || v_motivo, v_order,
            jsonb_build_object('codigo', v_codigo, 'cotacao_id', q.id));
  end if;
  if v_link.token is not null then
    update order_links set usado_em = now(), order_id = v_order where token = v_link.token;
  end if;
  select nome into v_seller_nome from profiles where id = v_seller;
  insert into notifications_outbox (tipo, titulo, corpo, url, payload)
  values ('novo_pedido',
          case when v_canal = 'site' then '🛒 Compra no site #' || v_codigo else '💰 Nova venda #' || v_codigo end,
          coalesce(v_seller_nome, 'Sem vendedor') || ' · ' || v_names || ' · ' || fmt_brl(v_sub) || ' · ' ||
            case v_entrega when 'sedex' then 'Sedex ' || fmt_brl(v_frete) when 'motoboy' then 'Motoboy' else 'Frete a combinar' end ||
            ' · ' || status_label(v_status),
          '/painel/pedidos?id=' || v_order,
          jsonb_build_object('order_id', v_order));
  return jsonb_build_object('id', v_order, 'codigo', v_codigo, 'total', v_sub + coalesce(v_frete, 0), 'subtotal', v_sub,
                            'seller_id', v_seller, 'forma_pagamento', v_forma, 'parcelas', v_parcelas,
                            'reservado_ate', (select reservado_ate from orders where id = v_order),
                            'entrega', v_entrega, 'frete_pendente', v_pend,
                            'cliente', jsonb_build_object('nome', v_cust.nome));
end $function$;

-- ---------- Desconto: só sobre os produtos; o frete continua somado ----------
create or replace function public.apply_discount(p_order uuid, p_pct numeric)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_total numeric;
begin
  if not is_admin() then raise exception 'Apenas o ADM pode liberar desconto'; end if;
  if p_pct < 0 or p_pct > 100 then raise exception 'Percentual inválido'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_pagamento') then raise exception 'Desconto só antes do pagamento'; end if;
  v_total := round(o.subtotal * (1 - p_pct / 100), 2) + coalesce(o.frete_sedex_valor, 0);
  update orders set desconto_pct = p_pct, desconto_por = auth.uid(), desconto_em = now(), total = v_total, updated_at = now()
  where id = p_order;
  perform log_action('liberar_desconto', 'pedido', o.codigo,
    jsonb_build_object('desconto_pct', o.desconto_pct, 'total', o.total),
    jsonb_build_object('desconto_pct', p_pct, 'total', v_total));
end $function$;

-- ---------- Pagamento: valor total recebido é separado em produtos e frete ----------
create or replace function public.confirm_payment(p_order uuid, p_valor numeric, p_forma pay_method)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_frete numeric; v_prod numeric; v_novo order_status;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_pagamento') then
    raise exception 'Pedido com status "%" não pode ser confirmado como pago', o.status;
  end if;
  if p_valor is null or p_valor <= 0 then raise exception 'Informe o valor recebido'; end if;
  v_frete := case when o.entrega = 'sedex' then least(coalesce(o.frete_sedex_valor, 0), p_valor) else 0 end;
  v_prod := p_valor - v_frete;
  -- motoboy (e frete pendente) passam por "Aguardando combinar entrega"; Sedex fica "Pago" até postar.
  v_novo := case when o.entrega = 'sedex' then 'pago' else 'aguardando_entrega' end;
  update orders set status = v_novo, pago_valor = p_valor, pago_produtos = v_prod, pago_frete = v_frete,
                    pago_forma = p_forma, pago_por = auth.uid(), pago_em = now(), reservado_ate = null, updated_at = now()
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, v_novo, auth.uid(),
          'Recebido ' || fmt_brl(p_valor) || ' via ' || p_forma ||
          case when v_frete > 0 then ' (produtos ' || fmt_brl(v_prod) || ' + frete ' || fmt_brl(v_frete) || ')' else '' end);
  perform log_action('confirmar_pagamento', 'pedido', o.codigo,
    jsonb_build_object('status', o.status, 'total', o.total),
    jsonb_build_object('status', v_novo, 'valor_recebido', p_valor, 'produtos', v_prod, 'frete', v_frete, 'forma', p_forma));
  insert into notifications_outbox (tipo, titulo, corpo, url, payload)
  values ('pagamento_confirmado', '✅ Pagamento confirmado #' || o.codigo,
          coalesce((select nome from profiles where id = o.seller_id), 'Sem vendedor') || ' · ' || fmt_brl(v_prod) ||
            case when v_frete > 0 then ' + frete ' || fmt_brl(v_frete) else '' end ||
            ' via ' || case p_forma when 'pix' then 'Pix' else 'crédito' end || ' · ok de ' || my_name(),
          '/painel/pedidos?id=' || p_order, jsonb_build_object('order_id', p_order));
  perform check_goals();
end $function$;

-- ---------- Marcar o frete pendente como resolvido ----------
create or replace function public.resolve_shipping_pending(p_order uuid)
returns void language plpgsql security definer set search_path = public as $function$
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  update orders set frete_pendente = false, updated_at = now() where id = p_order;
end $function$;

-- ---------- Caixa do dia: produtos separados do frete (repasse) ----------
drop function if exists public.report_cash(date);
create function public.report_cash(p_day date)
returns table(seller_id uuid, vendedor text, forma pay_method, pagamentos bigint, valor_recebido numeric, frete_repasse numeric, confirmado_por text)
language plpgsql stable security definer set search_path = public as $function$
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  return query
  select o.seller_id, coalesce(s.nome, 'Sem vendedor'), o.pago_forma, count(*)::bigint,
         sum(coalesce(o.pago_produtos, o.pago_valor)), sum(coalesce(o.pago_frete, 0)),
         string_agg(distinct c.nome, ', ')
  from orders o
  left join profiles s on s.id = o.seller_id
  left join profiles c on c.id = o.pago_por
  where o.pago_em is not null and sp_date(o.pago_em) = p_day and is_paid(o.status)
  group by o.seller_id, s.nome, o.pago_forma
  order by 2, 3;
end $function$;

-- ---------- Dashboard: só produtos; frete e alertas à parte ----------
create or replace function public.dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare d date := (now() at time zone 'America/Sao_Paulo')::date; r jsonb;
begin
  if not is_admin() then raise exception 'Sem permissão'; end if;
  select jsonb_build_object(
    'pedidos_hoje', count(*) filter (where status not in ('cancelado', 'reserva_expirada')),
    'vendido_hoje', coalesce(sum(total - coalesce(frete_sedex_valor, 0)) filter (where status not in ('cancelado', 'reserva_expirada')), 0),
    'recebido_hoje', coalesce((select sum(coalesce(pago_produtos, pago_valor)) from orders where sp_date(pago_em) = d), 0),
    'frete_hoje', coalesce((select sum(coalesce(pago_frete, 0)) from orders where sp_date(pago_em) = d), 0)
  ) into r
  from orders where (created_at at time zone 'America/Sao_Paulo')::date = d;
  r := r || jsonb_build_object(
    'por_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from orders group by status) s), '{}'::jsonb),
    'frete_pendentes', (select count(*) from orders where frete_pendente and status not in ('cancelado', 'reserva_expirada', 'entregue')),
    'produtos_sem_medidas', (select count(*) from products p where p.ativo and not product_has_dims(p)),
    'erros_frete_24h', (select count(*) from shipping_errors where created_at > now() - interval '24 hours'));
  return r;
end $function$;

-- ---------- Permissões ----------
revoke all on function public.report_cash(date) from public, anon;
grant execute on function public.report_cash(date) to authenticated;
revoke all on function public.resolve_shipping_pending(uuid) from public, anon;
grant execute on function public.resolve_shipping_pending(uuid) to authenticated;
revoke all on function public.cart_key(jsonb) from public, anon;
revoke all on function public.product_has_dims(products) from public, anon;
grant execute on function public.product_has_dims(products) to authenticated;
