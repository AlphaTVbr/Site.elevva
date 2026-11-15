-- =====================================================================
-- 14 · ATRIBUIÇÃO POR CENTRO, HORÁRIO COMERCIAL, LIBERAÇÃO DE ENVIO
-- (a 13 só adicionou os status 'em_atendimento' e 'enviado')
-- =====================================================================

-- ---------- Usuários: ADM que também vende, ausência ----------
alter table public.profiles
  add column if not exists vende boolean not null default false,
  add column if not exists ausente boolean not null default false,
  add column if not exists ausente_desde timestamptz;
update public.profiles set vende = true where role = 'vendedor' and not vende;

create or replace function public.profiles_default_vende() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.role = 'vendedor' then new.vende := true; end if;
  return new;
end $$;
drop trigger if exists trg_profiles_default_vende on public.profiles;
create trigger trg_profiles_default_vende before insert on public.profiles for each row execute function public.profiles_default_vende();

-- ---------- Centros: responsável, substituta, raio próprio ----------
alter table public.shipping_centers
  add column if not exists responsavel_id uuid references public.profiles(id) on delete set null,
  add column if not exists substituta_id uuid references public.profiles(id) on delete set null,
  add column if not exists raio_motoboy_km numeric not null default 40 check (raio_motoboy_km > 0 and raio_motoboy_km <= 500);

create or replace function public.shipping_centers_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.responsavel_id is not null and not exists (select 1 from profiles where id = new.responsavel_id and role = 'admin') then
    raise exception 'A responsável do centro precisa ser uma ADM';
  end if;
  if new.substituta_id is not null then
    if not exists (select 1 from profiles where id = new.substituta_id and role = 'admin') then
      raise exception 'A substituta do centro precisa ser uma ADM';
    end if;
    if new.substituta_id = new.responsavel_id then raise exception 'A substituta precisa ser outra pessoa'; end if;
  end if;
  if tg_op = 'UPDATE' and (new.responsavel_id is distinct from old.responsavel_id or new.substituta_id is distinct from old.substituta_id) then
    perform log_action('alterar_responsavel_centro', 'centro', new.nome,
      jsonb_build_object('responsavel', (select nome from profiles where id = old.responsavel_id), 'substituta', (select nome from profiles where id = old.substituta_id)),
      jsonb_build_object('responsavel', (select nome from profiles where id = new.responsavel_id), 'substituta', (select nome from profiles where id = new.substituta_id)));
  end if;
  return new;
end $$;
drop trigger if exists trg_shipping_centers_check on public.shipping_centers;
create trigger trg_shipping_centers_check before insert or update on public.shipping_centers for each row execute function public.shipping_centers_check();

-- ---------- Configurações: horário comercial, centro padrão, push, mensagem ----------
alter table public.settings
  add column if not exists horario_comercial jsonb not null default
    '{"1":{"abre":"09:00","fecha":"18:00"},"2":{"abre":"09:00","fecha":"18:00"},"3":{"abre":"09:00","fecha":"18:00"},"4":{"abre":"09:00","fecha":"18:00"},"5":{"abre":"09:00","fecha":"18:00"}}'::jsonb,
  add column if not exists centro_padrao_id uuid references public.shipping_centers(id) on delete set null,
  add column if not exists push_fora_horario boolean not null default true,
  add column if not exists frete_preco_teste boolean not null default false,
  add column if not exists mensagem_contato text not null default
    E'Olá, {nome}! Aqui é {atendente}, da Elevva Pharma Shop. Recebemos o seu pedido #{pedido}:\n\n{itens}\n\nProdutos: {produtos}\nFrete: {frete}\nTotal: {total}\nPagamento: {pagamento}\nEntrega: {endereco}\n\nPosso confirmar os dados para seguirmos com o pagamento?';

create or replace function public.settings_log_horario() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.horario_comercial is distinct from old.horario_comercial then
    perform log_action('alterar_horario_comercial', 'configuracoes', 'horario', old.horario_comercial, new.horario_comercial);
  end if;
  return new;
end $$;
drop trigger if exists trg_settings_log_horario on public.settings;
create trigger trg_settings_log_horario after update on public.settings for each row execute function public.settings_log_horario();

-- Feriados e dias fechados
create table if not exists public.business_closures (
  dia date primary key,
  descricao text not null default 'Fechado',
  created_at timestamptz not null default now()
);
alter table public.business_closures enable row level security;
drop policy if exists business_closures_read on public.business_closures;
create policy business_closures_read on public.business_closures for select using (true);
drop policy if exists business_closures_admin on public.business_closures;
create policy business_closures_admin on public.business_closures for all using (is_admin()) with check (is_admin());

create or replace function public.business_closures_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform log_action('alterar_horario_comercial', 'feriado', old.dia::text, to_jsonb(old), null);
    return old;
  end if;
  perform log_action('alterar_horario_comercial', 'feriado', new.dia::text, null, to_jsonb(new));
  return new;
end $$;
drop trigger if exists trg_business_closures_log on public.business_closures;
create trigger trg_business_closures_log after insert or delete on public.business_closures for each row execute function public.business_closures_log();

-- ---------- Funções de horário comercial (fuso America/Sao_Paulo) ----------
-- Janela de atendimento de um dia (nulo se fechado)
create or replace function public.biz_window(d date, out abre timestamptz, out fecha timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare h jsonb;
begin
  if exists (select 1 from business_closures where dia = d) then return; end if;
  select horario_comercial -> extract(isodow from d)::text into h from settings where id = 1;
  if h is null or coalesce(h ->> 'abre', '') = '' or coalesce(h ->> 'fecha', '') = '' then return; end if;
  abre := (d::timestamp + (h ->> 'abre')::time) at time zone 'America/Sao_Paulo';
  fecha := (d::timestamp + (h ->> 'fecha')::time) at time zone 'America/Sao_Paulo';
  if fecha <= abre then abre := null; fecha := null; end if;
end $$;

-- Está aberto agora?
create or replace function public.biz_is_open(p_at timestamptz default now()) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare w record;
begin
  select * into w from biz_window((p_at at time zone 'America/Sao_Paulo')::date);
  return w.abre is not null and p_at >= w.abre and p_at < w.fecha;
end $$;

-- Próximo momento de atendimento (o próprio instante, se já estiver aberto)
create or replace function public.biz_next_open(p_from timestamptz default now()) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare d date := (p_from at time zone 'America/Sao_Paulo')::date; w record; i int;
begin
  for i in 0..60 loop
    select * into w from biz_window(d + i);
    if w.abre is not null and p_from < w.fecha then return greatest(p_from, w.abre); end if;
  end loop;
  return p_from; -- sem horário configurado: considera aberto
end $$;

-- Soma minutos contando só o horário comercial
create or replace function public.biz_add_minutes(p_from timestamptz, p_min numeric) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare d date := (p_from at time zone 'America/Sao_Paulo')::date; w record; i int; ini timestamptz; livre numeric; resta numeric := p_min;
begin
  if p_min <= 0 then return p_from; end if;
  for i in 0..120 loop
    select * into w from biz_window(d + i);
    if w.abre is null then continue; end if;
    ini := greatest(p_from, w.abre);
    if ini >= w.fecha then continue; end if;
    livre := extract(epoch from (w.fecha - ini)) / 60;
    if resta <= livre then return ini + make_interval(secs => resta * 60); end if;
    resta := resta - livre;
  end loop;
  return p_from + make_interval(secs => p_min * 60); -- sem horário configurado: tempo corrido
end $$;

-- Minutos de horário comercial entre dois instantes
create or replace function public.biz_minutes_between(a timestamptz, b timestamptz) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare d date; w record; total numeric := 0;
begin
  if a is null or b is null or b <= a then return 0; end if;
  d := (a at time zone 'America/Sao_Paulo')::date;
  while d <= (b at time zone 'America/Sao_Paulo')::date and d < (a at time zone 'America/Sao_Paulo')::date + 400 loop
    select * into w from biz_window(d);
    if w.abre is not null then
      total := total + greatest(0, extract(epoch from (least(b, w.fecha) - greatest(a, w.abre))) / 60);
    end if;
    d := d + 1;
  end loop;
  return round(total, 1);
end $$;

-- ---------- Pedidos: atribuição, primeiro contato, liberação de envio ----------
alter table public.orders
  add column if not exists responsavel_id uuid references public.profiles(id) on delete set null,
  add column if not exists atribuicao_motivo text,
  add column if not exists atribuido_em timestamptz,
  add column if not exists atribuido_por uuid references public.profiles(id) on delete set null,
  add column if not exists primeiro_contato_em timestamptz,
  add column if not exists primeiro_contato_por uuid references public.profiles(id) on delete set null,
  add column if not exists rastreio text,
  add column if not exists envio_liberado_em timestamptz,
  add column if not exists envio_liberado_por uuid references public.profiles(id) on delete set null;
create index if not exists orders_responsavel_idx on public.orders (responsavel_id, status);
update public.orders set responsavel_id = seller_id, atribuicao_motivo = 'vendedor_do_pedido', atribuido_em = created_at
where responsavel_id is null and seller_id is not null;

-- Push direcionado
alter table public.notifications_outbox
  add column if not exists destinatario_id uuid references public.profiles(id) on delete cascade,
  add column if not exists excluir_id uuid references public.profiles(id) on delete set null,
  add column if not exists urgente boolean not null default false,
  add column if not exists enviar_apos timestamptz;

-- ---------- Status e permissões ----------
create or replace function public.is_paid(s order_status) returns boolean
language sql immutable set search_path = public as $$ select s in ('pago', 'aguardando_entrega', 'em_entrega', 'enviado', 'entregue') $$;

create or replace function public.status_label(s order_status) returns text
language sql immutable set search_path = public as $$
  select case s
    when 'recebido' then 'Pedido recebido'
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

create or replace function public.can_manage_order(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or (is_staff() and exists (select 1 from orders where id = p_order and (seller_id = auth.uid() or responsavel_id = auth.uid())));
$$;

drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select
  using (is_admin() or (is_staff() and (seller_id = auth.uid() or responsavel_id = auth.uid())));

-- Quem pode liberar o envio: responsável do centro, ou a substituta enquanto a responsável estiver ausente
create or replace function public.can_release(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from orders o
    join shipping_centers c on c.id = o.envio_centro_id
    left join profiles r on r.id = c.responsavel_id
    where o.id = p_order and is_staff()
      and (c.responsavel_id = auth.uid() or (c.substituta_id = auth.uid() and coalesce(r.ausente, true))));
$$;

-- Pessoa que atende um centro agora
create or replace function public.center_assignee(p_center uuid, out user_id uuid, out motivo text)
language plpgsql stable security definer set search_path = public as $$
declare c shipping_centers; r profiles; s profiles;
begin
  select * into c from shipping_centers where id = p_center;
  if c.id is null then motivo := 'sem_responsavel'; return; end if;
  select * into r from profiles where id = c.responsavel_id and ativo and removido_em is null;
  if r.id is not null and not r.ausente then user_id := r.id; motivo := 'responsavel'; return; end if;
  select * into s from profiles where id = c.substituta_id and ativo and removido_em is null;
  if s.id is not null and not s.ausente then user_id := s.id; motivo := 'substituta_ausencia'; return; end if;
  motivo := 'sem_responsavel';
end $$;

create or replace function public.motivo_label(m text) returns text
language sql immutable set search_path = public as $$
  select case m
    when 'motoboy_mais_proximo' then 'Motoboy: centro mais próximo'
    when 'sedex_mais_barato' then 'Sedex: centro mais barato'
    when 'frete_a_definir' then 'Frete a definir: centro mais próximo ou padrão'
    when 'substituta_ausencia' then 'Substituta (responsável ausente)'
    when 'sem_responsavel' then 'Sem responsável'
    when 'reatribuicao_manual' then 'Reatribuição manual'
    when 'vendedor_do_pedido' then 'Vendedor que lançou o pedido'
    else coalesce(m, '') end;
$$;

-- ---------- create_order: pedido do site é atribuído pelo centro ----------
create or replace function public.create_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_canal order_channel := 'site';
  v_status order_status := 'em_atendimento';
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
  q shipping_quotes;
  r jsonb;
  v_entrega delivery_type := 'a_combinar';
  v_frete numeric; v_prazo int; v_serv text; v_prov text; v_km numeric;
  v_centro uuid; v_centro_nome text;
  v_pend boolean := false; v_motivo text;
  v_resp uuid; v_resp_nome text; v_atr text; a record;
  v_total numeric; v_desc_entrega text; v_aberto boolean := biz_is_open(now()); v_push_fora boolean; v_apos timestamptz;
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
    v_centro := nullif(r #>> '{centro,id}', '')::uuid;
    v_km := (r ->> 'distancia_km')::numeric;
    if v_entrega = 'sedex' then
      v_frete := (r #>> '{sedex,valor}')::numeric;
      v_prazo := (r #>> '{sedex,prazo_dias}')::int;
      v_serv := r #>> '{sedex,servico}';
      v_prov := r #>> '{sedex,provedor}';
    elsif v_entrega = 'a_combinar' then
      v_pend := true; v_motivo := coalesce(r ->> 'motivo', 'Frete a definir');
    end if;
  end if;
  if v_pend then v_entrega := 'a_combinar'; v_frete := null; end if;
  -- centro: o da cotação (se ativo); senão o padrão configurado
  if v_centro is null or not exists (select 1 from shipping_centers where id = v_centro and ativo) then
    select centro_padrao_id into v_centro from settings where id = 1;
    if v_centro is not null and not exists (select 1 from shipping_centers where id = v_centro and ativo) then v_centro := null; end if;
  end if;
  select nome into v_centro_nome from shipping_centers where id = v_centro;

  -- ATRIBUIÇÃO: site → pessoa do centro; painel e link → quem lançou/gerou
  if v_canal = 'site' then
    select * into a from center_assignee(v_centro);
    v_resp := a.user_id;
    v_atr := case
      when a.motivo = 'sem_responsavel' then 'sem_responsavel'
      when a.motivo = 'substituta_ausencia' then 'substituta_ausencia'
      when v_entrega = 'motoboy' then 'motoboy_mais_proximo'
      when v_entrega = 'sedex' then 'sedex_mais_barato'
      else 'frete_a_definir' end;
    v_seller := v_resp; -- a venda do site conta para quem atende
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
          v_resp, v_atr, now(),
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
  select nome into v_resp_nome from profiles where id = v_resp;
  perform log_action('atribuicao_automatica', 'pedido', v_codigo, null,
    jsonb_build_object('responsavel', v_resp_nome, 'centro', v_centro_nome, 'modalidade', v_entrega, 'motivo', motivo_label(v_atr)));

  -- PUSH
  v_desc_entrega := case v_entrega when 'sedex' then 'via Sedex' when 'motoboy' then 'via motoboy' else 'frete a definir' end;
  v_apos := case when not v_aberto and not v_push_fora then biz_next_open(now()) end;
  if v_canal = 'site' then
    if v_resp is null then
      insert into notifications_outbox (tipo, titulo, corpo, url, payload, urgente)
      values ('pedido_sem_responsavel', '🚨 URGENTE · Pedido sem responsável #' || v_codigo,
              coalesce('sai de ' || v_centro_nome || ' ', '') || v_desc_entrega || ' · ' || fmt_brl(v_total) || ' · atribua alguém agora',
              '/painel/pedidos?id=' || v_order, jsonb_build_object('order_id', v_order), true);
    else
      insert into notifications_outbox (tipo, titulo, corpo, url, payload, destinatario_id, enviar_apos)
      values ('novo_pedido_seu', '🛍️ Novo pedido para você #' || v_codigo,
              coalesce('sai de ' || v_centro_nome || ' ', '') || v_desc_entrega || ' · ' || fmt_brl(v_total),
              '/painel/pedidos?id=' || v_order, jsonb_build_object('order_id', v_order), v_resp, v_apos);
      insert into notifications_outbox (tipo, titulo, corpo, url, payload, excluir_id, enviar_apos)
      values ('novo_pedido', '🛒 Novo pedido no site #' || v_codigo,
              coalesce('sai de ' || v_centro_nome || ' ', '') || v_desc_entrega || ' · responsável: ' || v_resp_nome || ' · ' || fmt_brl(v_total),
              '/painel/pedidos?id=' || v_order, jsonb_build_object('order_id', v_order), v_resp, v_apos);
    end if;
  else
    select nome into v_seller_nome from profiles where id = v_seller;
    insert into notifications_outbox (tipo, titulo, corpo, url, payload, enviar_apos)
    values ('novo_pedido', '💰 Nova venda #' || v_codigo,
            coalesce(v_seller_nome, 'Sem vendedor') || ' · ' || v_names || ' · ' || fmt_brl(v_total) || ' · ' ||
              coalesce('sai de ' || v_centro_nome || ' ', '') || v_desc_entrega,
            '/painel/pedidos?id=' || v_order, jsonb_build_object('order_id', v_order), v_apos);
  end if;

  return jsonb_build_object('id', v_order, 'codigo', v_codigo, 'total', v_total, 'subtotal', v_sub,
                            'seller_id', v_seller, 'forma_pagamento', v_forma, 'parcelas', v_parcelas,
                            'reservado_ate', (select reservado_ate from orders where id = v_order),
                            'entrega', v_entrega, 'frete_pendente', v_pend,
                            'frete_valor', v_frete, 'frete_prazo_dias', v_prazo, 'status', v_status,
                            'cliente', jsonb_build_object('nome', v_cust.nome));
end $function$;

-- ---------- Pagamento: de "em atendimento"/"recebido"/"aguardando pagamento" para "pago" ----------
create or replace function public.confirm_payment(p_order uuid, p_valor numeric, p_forma pay_method)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_frete numeric; v_prod numeric;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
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

-- ---------- Mudanças de status (entrega só pela "Liberar envio") ----------
create or replace function public.set_order_status(p_order uuid, p_status order_status, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; ok boolean;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  if p_status in ('em_entrega', 'enviado') then raise exception 'Use "Liberar envio": só a responsável do centro pode liberar'; end if;
  select * into o from orders where id = p_order for update;
  ok := case o.status
    when 'recebido'             then p_status in ('aguardando_pagamento', 'cancelado')
    when 'em_atendimento'       then p_status in ('aguardando_pagamento', 'cancelado')
    when 'aguardando_pagamento' then p_status in ('cancelado')
    when 'pago'                 then p_status in ('cancelado')
    when 'aguardando_entrega'   then p_status in ('cancelado')
    when 'em_entrega'           then p_status in ('entregue', 'cancelado')
    when 'enviado'              then p_status in ('entregue', 'cancelado')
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

-- ---------- Liberar envio ----------
create or replace function public.release_shipment(p_order uuid, p_rastreio text default null)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders; v_novo order_status;
begin
  select * into o from orders where id = p_order for update;
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  if o.envio_centro_id is null then raise exception 'Defina o centro de envio do pedido antes de liberar'; end if;
  if not can_release(p_order) then
    raise exception 'Só a responsável do centro % (ou a substituta, quando ela estiver ausente) pode liberar este envio', coalesce(o.envio_centro_nome, '');
  end if;
  if o.status not in ('pago', 'aguardando_entrega') then raise exception 'O envio só pode ser liberado com o pagamento confirmado'; end if;
  v_novo := case when o.entrega = 'sedex' then 'enviado' else 'em_entrega' end;
  update orders set status = v_novo, rastreio = nullif(trim(coalesce(p_rastreio, '')), ''),
                    envio_liberado_em = now(), envio_liberado_por = auth.uid(), updated_at = now()
  where id = p_order;
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, v_novo, auth.uid(), 'Envio liberado' || coalesce(' · rastreio ' || nullif(trim(coalesce(p_rastreio, '')), ''), ''));
  perform log_action('liberar_envio', 'pedido', o.codigo, jsonb_build_object('status', o.status),
    jsonb_build_object('status', v_novo, 'centro', o.envio_centro_nome, 'rastreio', p_rastreio));
end $function$;

create or replace function public.set_tracking(p_order uuid, p_rastreio text)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders;
begin
  select * into o from orders where id = p_order;
  if not (can_release(p_order) or is_admin()) then raise exception 'Sem permissão'; end if;
  update orders set rastreio = nullif(trim(coalesce(p_rastreio, '')), ''), updated_at = now() where id = p_order;
  perform log_action('informar_rastreio', 'pedido', o.codigo, jsonb_build_object('rastreio', o.rastreio), jsonb_build_object('rastreio', p_rastreio));
end $function$;

-- ---------- Reatribuição manual (ADM) ----------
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
    atribuicao_motivo = 'reatribuicao_manual', atribuido_em = now(), atribuido_por = auth.uid(), updated_at = now()
  where id = p_order;
  perform log_action(case when p_center is not null and p_center is distinct from o.envio_centro_id then 'trocar_centro' else 'reatribuir_pedido' end,
    'pedido', o.codigo,
    jsonb_build_object('responsavel', (select nome from profiles where id = o.responsavel_id), 'centro', o.envio_centro_nome),
    jsonb_build_object('responsavel', v_user_nome, 'centro', v_centro_nome, 'motivo', p_motivo));
  insert into order_status_history (order_id, de, para, user_id, nota)
  values (p_order, o.status, o.status, auth.uid(), 'Reatribuído para ' || coalesce(v_user_nome, 'ninguém') || ' · ' || coalesce(v_centro_nome, 'sem centro') || ' · ' || p_motivo);
  if p_user is not null then
    insert into notifications_outbox (tipo, titulo, corpo, url, payload, destinatario_id)
    values ('pedido_reatribuido', '🔁 Pedido #' || o.codigo || ' agora é seu',
            coalesce('sai de ' || v_centro_nome || ' · ', '') || fmt_brl(o.total) || ' · ' || p_motivo,
            '/painel/pedidos?id=' || p_order, jsonb_build_object('order_id', p_order), p_user);
  end if;
end $function$;

-- ---------- Primeiro contato (botão "Chamar no WhatsApp") ----------
create or replace function public.register_first_contact(p_order uuid)
returns void language plpgsql security definer set search_path = public as $function$
declare o orders;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order for update;
  if o.primeiro_contato_em is not null then return; end if;
  update orders set primeiro_contato_em = now(), primeiro_contato_por = auth.uid(), updated_at = now() where id = p_order;
  perform log_action('primeiro_contato', 'pedido', o.codigo, null,
    jsonb_build_object('quando', now(), 'minutos_comerciais', biz_minutes_between(o.created_at, now())));
end $function$;

-- ---------- Ausência ----------
create or replace function public.set_absent(p_user uuid, p_ausente boolean)
returns void language plpgsql security definer set search_path = public as $function$
declare pr profiles;
begin
  if not (is_admin() or (is_staff() and p_user = auth.uid())) then raise exception 'Sem permissão'; end if;
  select * into pr from profiles where id = p_user for update;
  if pr.id is null then raise exception 'Usuário não encontrado'; end if;
  update profiles set ausente = p_ausente, ausente_desde = case when p_ausente then now() end where id = p_user;
  perform log_action(case when p_ausente then 'marcar_ausencia' else 'desmarcar_ausencia' end, 'usuario', pr.nome,
    jsonb_build_object('ausente', pr.ausente), jsonb_build_object('ausente', p_ausente));
end $function$;

create or replace function public.set_vende(p_user uuid, p_vende boolean)
returns void language plpgsql security definer set search_path = public as $function$
declare pr profiles;
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  select * into pr from profiles where id = p_user;
  update profiles set vende = p_vende where id = p_user;
  perform log_action('alterar_papel', 'usuario', pr.nome, jsonb_build_object('vende', pr.vende), jsonb_build_object('vende', p_vende));
end $function$;

-- ---------- Reservas: status novo + horário comercial + aviso 30 min antes ----------
create or replace function public.catalog_reservations()
returns table(product_id uuid, qtd bigint, libera_em timestamptz)
language sql stable security definer set search_path = public as $$
  select oi.product_id, sum(oi.qtd), min(o.reservado_ate)
  from orders o join order_items oi on oi.order_id = o.id
  where o.status in ('recebido', 'em_atendimento', 'aguardando_pagamento') and o.reservado_ate > now()
  group by oi.product_id;
$$;

create or replace function public.expire_reservations() returns integer
language plpgsql security definer set search_path = public as $function$
declare o record; n int := 0;
begin
  for o in select id, codigo, cliente_nome, total, reservado_ate, responsavel_id from orders
           where status in ('recebido', 'em_atendimento', 'aguardando_pagamento') and aviso_expiracao_em is null
             and reservado_ate between now() and now() + interval '30 minutes' loop
    update orders set aviso_expiracao_em = now() where id = o.id;
    -- todas as ADMs
    insert into notifications_outbox (tipo, titulo, corpo, url, payload)
    values ('reserva_expirando', '⏳ Reserva expirando #' || o.codigo,
            o.cliente_nome || ' · ' || fmt_brl(o.total) || ' · vence às ' ||
              to_char(o.reservado_ate at time zone 'America/Sao_Paulo', 'HH24:MI') ||
              coalesce(' · responsável: ' || (select nome from profiles where id = o.responsavel_id), ''),
            '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id));
    -- a responsável, se não for ADM (as ADMs já recebem acima)
    if o.responsavel_id is not null and not exists (select 1 from profiles where id = o.responsavel_id and role = 'admin') then
      insert into notifications_outbox (tipo, titulo, corpo, url, payload, destinatario_id)
      values ('reserva_expirando', '⏳ Sua reserva vence em 30 min #' || o.codigo,
              o.cliente_nome || ' · ' || fmt_brl(o.total) || ' · vence às ' || to_char(o.reservado_ate at time zone 'America/Sao_Paulo', 'HH24:MI'),
              '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id), o.responsavel_id);
    end if;
  end loop;
  for o in select id, status from orders
           where status in ('recebido', 'em_atendimento', 'aguardando_pagamento') and reservado_ate < now() for update skip locked loop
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
  if o.status not in ('recebido', 'em_atendimento', 'aguardando_pagamento') then raise exception 'Só é possível estender reserva ativa'; end if;
  update orders set reservado_ate = biz_add_minutes(greatest(coalesce(reservado_ate, now()), now()), p_horas * 60),
                    aviso_expiracao_em = null, updated_at = now()
  where id = p_order;
  perform log_action('estender_reserva', 'pedido', o.codigo, jsonb_build_object('reservado_ate', o.reservado_ate),
    jsonb_build_object('horas', p_horas));
end $function$;

-- ---------- Vendedores públicos e ranking separado por canal ----------
create or replace function public.public_sellers()
returns table(id uuid, nome text, whatsapp text)
language sql stable security definer set search_path = public as $$
  select id, nome, whatsapp from profiles where vende and ativo and removido_em is null order by nome;
$$;

drop function if exists public.report_sellers(date, date);
create function public.report_sellers(p_from date, p_to date)
returns table(seller_id uuid, nome text, pedidos bigint, itens bigint, faturamento numeric, lucro numeric,
              pedidos_site bigint, faturamento_site numeric, pedidos_outros bigint, faturamento_outros numeric)
language plpgsql stable security definer set search_path = public as $function$
declare v_seller uuid := report_scope(null); adm boolean := is_admin();
begin
  return query
  select s.seller_id, coalesce(p.nome, 'Sem vendedor'), count(distinct s.order_id)::bigint, sum(s.qtd)::bigint,
         sum(s.receita), case when adm then sum(s.receita - s.custo) end,
         count(distinct s.order_id) filter (where o.canal = 'site')::bigint, coalesce(sum(s.receita) filter (where o.canal = 'site'), 0),
         count(distinct s.order_id) filter (where o.canal <> 'site')::bigint, coalesce(sum(s.receita) filter (where o.canal <> 'site'), 0)
  from v_sales_lines s join orders o on o.id = s.order_id left join profiles p on p.id = s.seller_id
  where s.dia between p_from and p_to and (v_seller is null or s.seller_id = v_seller)
  group by s.seller_id, p.nome
  order by sum(s.receita) desc;
end $function$;

-- ---------- Indicadores de atendimento (dashboard) ----------
create or replace function public.dashboard_service(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $function$
declare r jsonb;
begin
  if not is_admin() then raise exception 'Sem permissão'; end if;
  with base as (
    select o.* from orders o where sp_date(o.created_at) between p_from and p_to and o.status not in ('cancelado', 'reserva_expirada')
  )
  select jsonb_build_object(
    'por_centro', coalesce((select jsonb_agg(jsonb_build_object('centro', coalesce(envio_centro_nome, 'Sem centro'), 'pedidos', n) order by n desc)
                            from (select envio_centro_nome, count(*) n from base group by 1) x), '[]'::jsonb),
    'por_modalidade', coalesce((select jsonb_agg(jsonb_build_object('modalidade', entrega, 'pedidos', n) order by n desc)
                                from (select entrega, count(*) n from base group by 1) x), '[]'::jsonb),
    'primeiro_contato', coalesce((select jsonb_agg(jsonb_build_object('responsavel', nome, 'pedidos', n, 'media_min', media, 'sem_contato', pend) order by media nulls last)
                                  from (select coalesce(p.nome, 'Sem responsável') nome, count(*) n,
                                               round(avg(biz_minutes_between(b.created_at, b.primeiro_contato_em)) filter (where b.primeiro_contato_em is not null), 1) media,
                                               count(*) filter (where b.primeiro_contato_em is null) pend
                                        from base b left join profiles p on p.id = b.responsavel_id
                                        where b.canal = 'site' group by 1) x), '[]'::jsonb),
    'sem_responsavel', (select count(*) from orders where canal = 'site' and responsavel_id is null and status not in ('cancelado', 'reserva_expirada', 'entregue')),
    'sem_rastreio', (select count(*) from orders where status = 'enviado' and rastreio is null)
  ) into r;
  return r;
end $function$;

-- ---------- Permissões das funções ----------
do $$
declare f text;
begin
  foreach f in array array[
    'release_shipment(uuid,text)', 'set_tracking(uuid,text)', 'reassign_order(uuid,uuid,uuid,text)', 'register_first_contact(uuid)',
    'set_absent(uuid,boolean)', 'set_vende(uuid,boolean)', 'report_sellers(date,date)', 'dashboard_service(date,date)', 'can_release(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['center_assignee(uuid)', 'biz_minutes_between(timestamptz,timestamptz)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
  end loop;
  -- tela de agradecimento (pública) consulta o horário
  foreach f in array array['biz_next_open(timestamptz)', 'biz_is_open(timestamptz)'] loop
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
