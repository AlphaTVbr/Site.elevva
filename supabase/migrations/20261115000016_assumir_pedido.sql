-- =====================================================================
-- 16 · ASSUMIR PEDIDO (substitui a atribuição automática do site)
-- (a 15 adicionou o status 'aguardando_atendimento')
--  • pedido do site entra "aguardando atendimento", sem responsável e sem centro sugerido (Sedex)
--  • "Assumir pedido": quem tocar primeiro vira responsável (venda conta para ela)
--  • quem assumiu escolhe o centro (Sedex); motoboy tem centro fixo (o do raio)
--  • qualquer ADM libera o envio; lembrete se ninguém assumir em N min de horário comercial
-- =====================================================================

alter table public.settings
  add column if not exists lembrete_assumir_min int not null default 15 check (lembrete_assumir_min between 1 and 240);

alter table public.orders
  add column if not exists assumido_em timestamptz,
  add column if not exists lembrete_assumir_em timestamptz,
  add column if not exists frete_centro_valor numeric,     -- quanto custa o Sedex do centro escolhido
  add column if not exists frete_diferenca numeric;        -- custo do centro escolhido − frete pago pelo cliente (se > 0)

-- Status
create or replace function public.status_label(s order_status) returns text
language sql immutable set search_path = public as $$
  select case s
    when 'recebido' then 'Pedido recebido'
    when 'aguardando_atendimento' then 'Aguardando atendimento'
    when 'em_atendimento' then 'Em atendimento'
    when 'aguardando_pagamento' then 'Aguardando pagamento'
    when 'pago' then 'Pago'
    when 'aguardando_entrega' then 'Aguardando combinar entrega'
    when 'em_entrega' then 'Em entrega'
    when 'enviado' then 'Enviado'
    when 'entregue' then 'Entregue'
    when 'cancelado' then 'Cancelado'
    when 'reserva_expirada' then 'Reserva expirada'
  end;
$$;

create or replace function public.motivo_label(m text) returns text
language sql immutable set search_path = public as $$
  select case m
    when 'assumiu' then 'Assumiu o pedido'
    when 'reatribuicao_manual' then 'Reatribuição manual'
    when 'vendedor_do_pedido' then 'Vendedor que lançou o pedido'
    else coalesce(m, '') end;
$$;

-- Equipe pode ver pedidos do site esperando atendimento (para assumir)
drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select
  using (is_admin() or (is_staff() and (seller_id = auth.uid() or responsavel_id = auth.uid()
         or (canal = 'site' and status = 'aguardando_atendimento' and responsavel_id is null))));

-- Liberar envio: qualquer ADM (ou quem atende o pedido)
create or replace function public.can_release(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (select 1 from orders where id = p_order and responsavel_id = auth.uid() and is_staff());
$$;

-- ---------- create_order: site entra "aguardando atendimento", sem responsável ----------
create or replace function public.create_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_canal order_channel := 'site';
  v_status order_status := 'aguardando_atendimento';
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
  v_lista text := '';
  v_seller_nome text;
  q shipping_quotes;
  r jsonb;
  v_entrega delivery_type := 'a_combinar';
  v_frete numeric; v_prazo int; v_serv text; v_prov text; v_km numeric;
  v_centro uuid; v_centro_nome text;
  v_pend boolean := false; v_motivo text;
  v_resp uuid; v_atr text;
  v_total numeric; v_desc_entrega text; v_push_fora boolean; v_apos timestamptz;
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
    v_status := 'recebido';
    v_seller := v_link.seller_id;
    if v_link.itens_prefill is not null then v_items := v_link.itens_prefill; end if;
    if v_link.forma_pagamento_prefill is not null then v_forma := v_link.forma_pagamento_prefill; end if;
    if v_link.parcelas_prefill is not null then v_parcelas := v_link.parcelas_prefill; end if;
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

  -- FRETE: só vale a cotação guardada no servidor (mesmo CEP, mesmo carrinho, dentro da validade)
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
    v_km := (r ->> 'distancia_km')::numeric;
    if v_entrega = 'motoboy' then
      v_centro := nullif(r #>> '{centro,id}', '')::uuid;     -- motoboy: centro fixo (o do raio)
    elsif v_entrega = 'sedex' then
      v_frete := (r #>> '{sedex,valor}')::numeric;          -- o que o cliente paga (a cotação mais viável)
      v_prazo := (r #>> '{sedex,prazo_dias}')::int;
      v_serv := r #>> '{sedex,servico}';
      v_prov := r #>> '{sedex,provedor}';
      -- Sedex: centro NÃO é sugerido; quem assumir escolhe
    else
      v_pend := true; v_motivo := coalesce(r ->> 'motivo', 'Frete a definir');
    end if;
  end if;
  if v_pend then v_entrega := 'a_combinar'; v_frete := null; v_centro := null; end if;
  select nome into v_centro_nome from shipping_centers where id = v_centro;

  if v_canal = 'site' then
    v_resp := null; v_atr := null; v_seller := null; -- ninguém ainda: quem assumir vira a responsável
  else
    v_resp := v_seller; v_atr := 'vendedor_do_pedido';
  end if;

  select reserva_horas, push_fora_horario into v_horas, v_push_fora from settings where id = 1;
  insert into orders (customer_id, cliente_nome, cliente_telefone, endereco, seller_id, canal, link_token, status,
                      forma_pagamento, parcelas, subtotal, total, entrega, distancia_km, frete_sedex_valor,
                      frete_sedex_servico, frete_sedex_prazo_dias, frete_provedor, frete_cotacao_id, frete_cotacao,
                      envio_centro_id, envio_centro_nome, frete_pendente, frete_pendente_motivo,
                      responsavel_id, atribuicao_motivo, atribuido_em,
                      reservado_ate, observacao)
  values (v_cust.id, v_cust.nome, v_tel,
          jsonb_build_object('cep', v_cust.cep, 'logradouro', v_cust.logradouro, 'bairro', v_cust.bairro,
                             'cidade', v_cust.cidade, 'uf', v_cust.uf, 'numero', v_cust.numero,
                             'complemento', v_cust.complemento, 'referencia', v_cust.referencia),
          v_seller, v_canal, v_link.token, v_status, v_forma, v_parcelas, 0, 0,
          v_entrega, v_km, v_frete, v_serv, v_prazo, v_prov, q.id, q.resultado,
          v_centro, v_centro_nome, v_pend, v_motivo,
          v_resp, v_atr, case when v_resp is not null then now() end,
          biz_add_minutes(now(), v_horas * 60), p ->> 'observacao')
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

  v_total := v_sub + coalesce(v_frete, 0);
  update orders set subtotal = v_sub, total = v_total where id = v_order;
  insert into order_status_history (order_id, de, para, user_id, nota) values (v_order, null, v_status, auth.uid(), v_canal::text);
  if v_pend then
    insert into shipping_errors (etapa, cep, mensagem, order_id, detalhe)
    values ('pedido', only_digits(v_cust.cep), 'Pedido com frete a definir: ' || v_motivo, v_order,
            jsonb_build_object('codigo', v_codigo, 'cotacao_id', q.id));
  end if;
  if v_link.token is not null then
    update order_links set usado_em = now(), order_id = v_order where token = v_link.token;
  end if;

  -- PUSH: um aviso para todas as ADMs, sem responsável e sem sugestão de centro
  v_desc_entrega := case v_entrega when 'sedex' then 'Sedex' when 'motoboy' then 'Motoboy' else 'Frete a definir' end;
  v_apos := case when not biz_is_open(now()) and not v_push_fora then biz_next_open(now()) end;
  if v_canal = 'site' then
    insert into notifications_outbox (tipo, titulo, corpo, url, payload, enviar_apos)
    values ('novo_pedido', '🛒 Site · ' || fmt_brl(v_total) || ' · #' || v_codigo,
            'Aguardando atendimento · ' || v_desc_entrega || ' · ' || case v_forma when 'pix' then 'Pix' else 'Crédito' end || E'\n' || v_names,
            '/painel/pedidos?id=' || v_order, jsonb_build_object('order_id', v_order), v_apos);
  else
    select nome into v_seller_nome from profiles where id = v_seller;
    insert into notifications_outbox (tipo, titulo, corpo, url, payload, enviar_apos)
    values ('novo_pedido', '💰 Nova venda #' || v_codigo,
            coalesce(v_seller_nome, 'Sem vendedor') || ' · ' || v_names || ' · ' || fmt_brl(v_total) || ' · ' || v_desc_entrega,
            '/painel/pedidos?id=' || v_order, jsonb_build_object('order_id', v_order), v_apos);
  end if;

  return jsonb_build_object('id', v_order, 'codigo', v_codigo, 'total', v_total, 'subtotal', v_sub,
                            'seller_id', v_seller, 'forma_pagamento', v_forma, 'parcelas', v_parcelas,
                            'reservado_ate', (select reservado_ate from orders where id = v_order),
                            'entrega', v_entrega, 'frete_pendente', v_pend,
                            'frete_valor', v_frete, 'frete_prazo_dias', v_prazo, 'status', v_status,
                            'cliente', jsonb_build_object('nome', v_cust.nome));
end $function$;

-- ---------- Assumir pedido (quem tocar primeiro) ----------
create or replace function public.assume_order(p_order uuid)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; me profiles; quem text;
begin
  select * into me from profiles where id = auth.uid() and ativo and removido_em is null;
  if me.id is null or not (me.role = 'admin' or me.vende) then raise exception 'Sem permissão para assumir pedidos'; end if;
  update orders set responsavel_id = me.id, seller_id = me.id, status = 'em_atendimento',
                    atribuicao_motivo = 'assumiu', atribuido_em = now(), atribuido_por = me.id, assumido_em = now(), updated_at = now()
  where id = p_order and status = 'aguardando_atendimento' and responsavel_id is null
  returning * into o;
  if o.id is null then
    select p.nome into quem from orders x left join profiles p on p.id = x.responsavel_id where x.id = p_order;
    raise exception 'Este pedido já foi assumido%', coalesce(' por ' || quem, '');
  end if;
  insert into order_status_history (order_id, de, para, user_id, nota) values (o.id, 'aguardando_atendimento', 'em_atendimento', me.id, 'Assumido por ' || me.nome);
  perform log_action('assumir_pedido', 'pedido', o.codigo, null, jsonb_build_object('responsavel', me.nome));
  insert into notifications_outbox (tipo, titulo, corpo, url, payload, excluir_id)
  values ('pedido_assumido', '👤 #' || o.codigo || ' assumido por ' || me.nome, fmt_brl(o.total) || ' · ' || o.cliente_nome,
          '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id), me.id);
end $function$;

-- ---------- Escolher o centro de envio (Sedex) ----------
create or replace function public.choose_center(p_order uuid, p_center uuid)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare o orders; c shipping_centers; v_custo numeric; v_dif numeric; cot jsonb;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  if not (is_admin() or o.responsavel_id = auth.uid()) then raise exception 'Só quem atende o pedido (ou uma ADM) escolhe o centro'; end if;
  if o.status in ('aguardando_atendimento') then raise exception 'Assuma o pedido antes de escolher o centro'; end if;
  if o.status in ('em_entrega', 'enviado', 'entregue', 'cancelado', 'reserva_expirada') then raise exception 'O envio já foi liberado ou o pedido foi encerrado'; end if;
  if o.entrega = 'motoboy' and o.envio_centro_id is not null and not is_admin() then
    raise exception 'Motoboy: o centro é o do raio do cliente';
  end if;
  select * into c from shipping_centers where id = p_center;
  if c.id is null then raise exception 'Centro inválido'; end if;
  -- custo do Sedex desse centro, pela cotação guardada no pedido
  select x into cot from jsonb_array_elements(coalesce(o.frete_cotacao -> 'cotacoes', '[]'::jsonb)) x where x ->> 'centro_id' = p_center::text limit 1;
  v_custo := (cot ->> 'valor')::numeric;
  v_dif := case when o.entrega = 'sedex' and v_custo is not null then greatest(0, v_custo - coalesce(o.frete_sedex_valor, 0)) end;
  update orders set envio_centro_id = c.id, envio_centro_nome = c.nome, frete_centro_valor = v_custo, frete_diferenca = v_dif, updated_at = now()
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, o.status, auth.uid(), 'Centro de envio: ' || c.nome ||
          coalesce(' · Sedex ' || fmt_brl(v_custo), '') || case when coalesce(v_dif, 0) > 0 then ' · diferença ' || fmt_brl(v_dif) || ' a mais que o cliente pagou' else '' end);
  perform log_action('escolher_centro', 'pedido', o.codigo, jsonb_build_object('centro', o.envio_centro_nome),
    jsonb_build_object('centro', c.nome, 'custo_centro', v_custo, 'frete_pago', o.frete_sedex_valor, 'diferenca', v_dif));
  return jsonb_build_object('custo', v_custo, 'diferenca', v_dif);
end $function$;

-- ---------- Liberar envio: qualquer ADM, com centro definido e pagamento confirmado ----------
create or replace function public.release_shipment(p_order uuid, p_rastreio text default null)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_novo order_status;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  if not can_release(p_order) then raise exception 'Sem permissão para liberar este envio'; end if;
  if o.envio_centro_id is null then raise exception 'Escolha o centro de envio antes de liberar'; end if;
  if o.status not in ('pago', 'aguardando_entrega') then raise exception 'O envio só pode ser liberado com o pagamento confirmado'; end if;
  v_novo := case when o.entrega = 'sedex' then 'enviado' else 'em_entrega' end;
  update orders set status = v_novo, rastreio = nullif(trim(coalesce(p_rastreio, '')), ''),
                    envio_liberado_em = now(), envio_liberado_por = auth.uid(), updated_at = now()
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, v_novo, auth.uid(), 'Envio liberado · ' || o.envio_centro_nome || coalesce(' · rastreio ' || nullif(trim(coalesce(p_rastreio, '')), ''), ''));
  perform log_action('liberar_envio', 'pedido', o.codigo, jsonb_build_object('status', o.status),
    jsonb_build_object('status', v_novo, 'centro', o.envio_centro_nome, 'rastreio', p_rastreio));
end $function$;

-- ---------- Status manuais e pagamento ----------
create or replace function public.set_order_status(p_order uuid, p_status order_status, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; ok boolean;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  if p_status in ('em_entrega', 'enviado') then raise exception 'Use "Liberar envio"'; end if;
  select * into o from orders where id = p_order for update;
  ok := case o.status
    when 'recebido'               then p_status in ('aguardando_pagamento', 'cancelado')
    when 'aguardando_atendimento' then p_status in ('cancelado')
    when 'em_atendimento'         then p_status in ('aguardando_pagamento', 'cancelado')
    when 'aguardando_pagamento'   then p_status in ('cancelado')
    when 'pago'                   then p_status in ('cancelado')
    when 'aguardando_entrega'     then p_status in ('cancelado')
    when 'em_entrega'             then p_status in ('entregue', 'cancelado')
    when 'enviado'                then p_status in ('entregue', 'cancelado')
    else false end;
  if not ok then raise exception 'Mudança de status não permitida: % → %', status_label(o.status), status_label(p_status); end if;
  if p_status = 'cancelado' then
    perform restore_order_stock(p_order);
    perform log_action('cancelar_pedido', 'pedido', o.codigo, jsonb_build_object('status', o.status), jsonb_build_object('status', p_status, 'nota', p_nota));
  end if;
  update orders set status = p_status, updated_at = now(),
    reservado_ate = case when p_status in ('cancelado') then null else reservado_ate end
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota) values (p_order, o.status, p_status, auth.uid(), p_nota);
end $function$;

create or replace function public.confirm_payment(p_order uuid, p_valor numeric, p_forma pay_method)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_frete numeric; v_prod numeric;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  if o.status = 'aguardando_atendimento' then raise exception 'Assuma o pedido antes de confirmar o pagamento'; end if;
  if o.status not in ('recebido', 'em_atendimento', 'aguardando_pagamento') then
    raise exception 'Pedido com status "%" não pode ser confirmado como pago', status_label(o.status);
  end if;
  if p_valor is null or p_valor <= 0 then raise exception 'Informe o valor recebido'; end if;
  v_frete := case when o.entrega = 'sedex' then least(coalesce(o.frete_sedex_valor, 0), p_valor) else 0 end;
  v_prod := p_valor - v_frete;
  update orders set status = 'pago', pago_valor = p_valor, pago_produtos = v_prod, pago_frete = v_frete,
                    pago_forma = p_forma, pago_por = auth.uid(), pago_em = now(), reservado_ate = null, updated_at = now()
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, 'pago', auth.uid(),
          'Recebido ' || fmt_brl(p_valor) || ' via ' || p_forma ||
          case when v_frete > 0 then ' (produtos ' || fmt_brl(v_prod) || ' + frete ' || fmt_brl(v_frete) || ')' else '' end);
  perform log_action('confirmar_pagamento', 'pedido', o.codigo,
    jsonb_build_object('status', o.status, 'total', o.total),
    jsonb_build_object('status', 'pago', 'valor_recebido', p_valor, 'produtos', v_prod, 'frete', v_frete, 'forma', p_forma));
  insert into notifications_outbox (tipo, titulo, corpo, url, payload)
  values ('pagamento_confirmado', '✅ Pagamento confirmado #' || o.codigo,
          coalesce((select nome from profiles where id = o.seller_id), 'Sem vendedor') || ' · ' || fmt_brl(v_prod) ||
            case when v_frete > 0 then ' + frete ' || fmt_brl(v_frete) else '' end ||
            ' via ' || case p_forma when 'pix' then 'Pix' else 'crédito' end || ' · ok de ' || my_name(),
          '/painel/pedidos?id=' || p_order, jsonb_build_object('order_id', p_order));
  perform check_goals();
end $function$;

-- Reatribuir: se o pedido ainda esperava atendimento, passa a "em atendimento"
create or replace function public.reassign_order(p_order uuid, p_user uuid, p_center uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_centro_nome text; v_user_nome text;
begin
  if not is_admin() then raise exception 'Só ADM pode reatribuir pedidos'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Informe o motivo da reatribuição'; end if;
  select * into o from orders where id = p_order for update;
  if p_user is not null and not exists (select 1 from profiles where id = p_user and ativo and removido_em is null) then
    raise exception 'Usuário inválido ou inativo';
  end if;
  if p_center is not null and not exists (select 1 from shipping_centers where id = p_center) then raise exception 'Centro inválido'; end if;
  select nome into v_centro_nome from shipping_centers where id = coalesce(p_center, o.envio_centro_id);
  select nome into v_user_nome from profiles where id = p_user;
  update orders set
    responsavel_id = p_user,
    seller_id = case when o.canal = 'site' then p_user else o.seller_id end,
    envio_centro_id = coalesce(p_center, o.envio_centro_id),
    envio_centro_nome = v_centro_nome,
    status = case when o.status = 'aguardando_atendimento' and p_user is not null then 'em_atendimento'
                  when o.status = 'em_atendimento' and p_user is null and o.canal = 'site' then 'aguardando_atendimento'
                  else o.status end,
    atribuicao_motivo = 'reatribuicao_manual', atribuido_em = now(), atribuido_por = auth.uid(), updated_at = now()
  where id = p_order;
  perform log_action(case when p_center is not null and p_center is distinct from o.envio_centro_id then 'trocar_centro' else 'reatribuir_pedido' end,
    'pedido', o.codigo,
    jsonb_build_object('responsavel', (select nome from profiles where id = o.responsavel_id), 'centro', o.envio_centro_nome),
    jsonb_build_object('responsavel', v_user_nome, 'centro', v_centro_nome, 'motivo', p_motivo));
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, (select status from orders where id = p_order), auth.uid(),
          'Reatribuído para ' || coalesce(v_user_nome, 'ninguém') || coalesce(' · ' || v_centro_nome, '') || ' · ' || p_motivo);
  if p_user is not null then
    insert into notifications_outbox (tipo, titulo, corpo, url, payload, destinatario_id)
    values ('pedido_reatribuido', '🔁 Pedido #' || o.codigo || ' agora é seu', fmt_brl(o.total) || ' · ' || p_motivo,
            '/painel/pedidos?id=' || p_order, jsonb_build_object('order_id', p_order), p_user);
  end if;
end $function$;

-- ---------- Reservas: inclui "aguardando atendimento" ----------
create or replace function public.catalog_reservations()
returns table(product_id uuid, qtd bigint, libera_em timestamptz)
language sql stable security definer set search_path = public as $$
  select oi.product_id, sum(oi.qtd), min(o.reservado_ate)
  from orders o join order_items oi on oi.order_id = o.id
  where o.status in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento') and o.reservado_ate > now()
  group by oi.product_id;
$$;

create or replace function public.expire_reservations() returns integer
language plpgsql security definer set search_path = public as $function$
declare o record; n int := 0; v_min int;
begin
  -- lembrete: pedido do site sem ninguém assumir há N minutos de horário comercial
  select lembrete_assumir_min into v_min from settings where id = 1;
  for o in select id, codigo, total, created_at from orders
           where status = 'aguardando_atendimento' and responsavel_id is null and lembrete_assumir_em is null loop
    if biz_minutes_between(o.created_at, now()) >= coalesce(v_min, 15) then
      update orders set lembrete_assumir_em = now() where id = o.id;
      insert into notifications_outbox (tipo, titulo, corpo, url, payload)
      values ('lembrete_assumir', '⏰ #' || o.codigo || ' aguardando atendimento há ' || coalesce(v_min, 15) || ' min',
              'Site · ' || fmt_brl(o.total) || ' · toque para assumir', '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id));
    end if;
  end loop;
  -- reserva vencendo em 30 min
  for o in select id, codigo, cliente_nome, total, reservado_ate, responsavel_id from orders
           where status in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento') and aviso_expiracao_em is null
             and reservado_ate between now() and now() + interval '30 minutes' loop
    update orders set aviso_expiracao_em = now() where id = o.id;
    insert into notifications_outbox (tipo, titulo, corpo, url, payload)
    values ('reserva_expirando', '⏳ Reserva expirando #' || o.codigo,
            o.cliente_nome || ' · ' || fmt_brl(o.total) || ' · vence às ' ||
              to_char(o.reservado_ate at time zone 'America/Sao_Paulo', 'HH24:MI') ||
              coalesce(' · responsável: ' || (select nome from profiles where id = o.responsavel_id), ''),
            '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id));
    if o.responsavel_id is not null and not exists (select 1 from profiles where id = o.responsavel_id and role = 'admin') then
      insert into notifications_outbox (tipo, titulo, corpo, url, payload, destinatario_id)
      values ('reserva_expirando', '⏳ Sua reserva vence em 30 min #' || o.codigo,
              o.cliente_nome || ' · ' || fmt_brl(o.total) || ' · vence às ' || to_char(o.reservado_ate at time zone 'America/Sao_Paulo', 'HH24:MI'),
              '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id), o.responsavel_id);
    end if;
  end loop;
  for o in select id, status from orders
           where status in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento') and reservado_ate < now() for update skip locked loop
    perform restore_order_stock(o.id);
    update orders set status = 'reserva_expirada', updated_at = now() where id = o.id;
    insert into order_status_history (order_id, de, para, nota) values (o.id, o.status, 'reserva_expirada', 'expirou automaticamente');
    n := n + 1;
  end loop;
  return n;
end $function$;

create or replace function public.extend_reservation(p_order uuid, p_horas numeric default 4)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento') then raise exception 'Só é possível estender reserva ativa'; end if;
  update orders set reservado_ate = biz_add_minutes(greatest(coalesce(reservado_ate, now()), now()), p_horas * 60),
                    aviso_expiracao_em = null, updated_at = now()
  where id = p_order;
  perform log_action('estender_reserva', 'pedido', o.codigo, jsonb_build_object('reservado_ate', o.reservado_ate), jsonb_build_object('horas', p_horas));
end $function$;

-- Dashboard de atendimento: "sem responsável" vira "aguardando atendimento"; pedidos por centro só com centro escolhido
create or replace function public.dashboard_service(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare r jsonb;
begin
  if not is_admin() then raise exception 'Sem permissão'; end if;
  with base as (
    select o.* from orders o where sp_date(o.created_at) between p_from and p_to and o.status not in ('cancelado', 'reserva_expirada')
  )
  select jsonb_build_object(
    'por_centro', coalesce((select jsonb_agg(jsonb_build_object('centro', coalesce(envio_centro_nome, 'Centro não escolhido'), 'pedidos', n) order by n desc)
                            from (select envio_centro_nome, count(*) n from base group by 1) x), '[]'::jsonb),
    'por_modalidade', coalesce((select jsonb_agg(jsonb_build_object('modalidade', entrega, 'pedidos', n) order by n desc)
                                from (select entrega, count(*) n from base group by 1) x), '[]'::jsonb),
    'primeiro_contato', coalesce((select jsonb_agg(jsonb_build_object('responsavel', nome, 'pedidos', n, 'media_min', media, 'sem_contato', pend) order by media nulls last)
                                  from (select coalesce(p.nome, 'Aguardando atendimento') nome, count(*) n,
                                               round(avg(biz_minutes_between(b.created_at, b.primeiro_contato_em)) filter (where b.primeiro_contato_em is not null), 1) media,
                                               count(*) filter (where b.primeiro_contato_em is null) pend
                                        from base b left join profiles p on p.id = b.responsavel_id
                                        where b.canal = 'site' group by 1) x), '[]'::jsonb),
    'sem_responsavel', (select count(*) from orders where status = 'aguardando_atendimento'),
    'sem_rastreio', (select count(*) from orders where status = 'enviado' and rastreio is null),
    'diferenca_frete', coalesce((select sum(frete_diferenca) from base where frete_diferenca > 0), 0)
  ) into r;
  return r;
end $function$;

revoke all on function public.assume_order(uuid) from public, anon;
grant execute on function public.assume_order(uuid) to authenticated;
revoke all on function public.choose_center(uuid, uuid) from public, anon;
grant execute on function public.choose_center(uuid, uuid) to authenticated;

-- lembrete de "ninguém assumiu" precisa de precisão de minuto
select cron.schedule('expire-reservations', '* * * * *', $$ select public.expire_reservations(); $$);
