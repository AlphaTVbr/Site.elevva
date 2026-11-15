-- "Novo pedido" do ADM no painel: cotação com pacote fixo → registrar já pago (sem reserva de 4 h) → etiqueta → mensagem.
-- Site e link do vendedor não mudam.

-- 1) Pacote fixo do "Novo pedido" do ADM (editável em Configurações). Valores iniciais = 1 unidade atual.
alter table public.settings
  add column if not exists pacote_peso_g int not null default 300,
  add column if not exists pacote_altura_cm numeric(6,1) not null default 9,
  add column if not exists pacote_largura_cm numeric(6,1) not null default 8,
  add column if not exists pacote_comprimento_cm numeric(6,1) not null default 13;

-- 2) create_order: na cotação do painel (modalidade 'opcoes') o pacote é fixo, então não exige que o
--    carrinho seja igual ao da cotação. Site e link continuam conferindo o carrinho como hoje.
do $mig$
declare d text;
  v text := E'  elsif q.itens_chave <> cart_key(v_items) then';
  n text := E'  elsif coalesce(q.resultado ->> ''modalidade'', '''') <> ''opcoes'' and q.itens_chave <> cart_key(v_items) then';
begin
  d := pg_get_functiondef('public.create_order(jsonb)'::regprocedure);
  if position(n in d) > 0 then return; end if;
  if position(v in d) = 0 then raise exception 'create_order mudou: trecho esperado não encontrado'; end if;
  execute replace(d, v, n);
end $mig$;

-- 3) Registrar pedido do painel (ADM), tudo numa transação, reaproveitando as funções existentes
create or replace function public.registrar_pedido_painel(
  p jsonb, p_valor numeric, p_forma pay_method,
  p_frete_combinado numeric default null, p_frete_meio text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; o orders; v_pct numeric;
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  r := create_order(p || jsonb_build_object('canal', 'vendedor'));            -- cria e baixa o estoque
  select * into o from orders where id = (r->>'id')::uuid;
  if p_valor < o.total then                                                     -- valor menor = desconto (só nos produtos)
    v_pct := round((o.total - p_valor) / nullif(o.subtotal, 0) * 100, 4);
    perform apply_discount(o.id, least(v_pct, 100));
  end if;
  perform confirm_payment(o.id, p_valor, p_forma);                             -- pago, sem reserva, histórico, push, metas
  if o.entrega = 'motoboy' then
    update orders set status = 'aguardando_entrega', updated_at = now() where id = o.id;
    insert into order_status_history (order_id, de, para, user_id, nota)
      values (o.id, 'pago', 'aguardando_entrega', auth.uid(), 'Motoboy: combinar a entrega');
    if p_frete_combinado is not null or nullif(trim(p_frete_meio), '') is not null then
      perform set_shipping_record(o.id, p_frete_combinado, p_frete_meio);       -- fora do caixa
    end if;
  end if;
  perform log_action('pedido_registrado_painel', 'pedido', o.codigo, null,
    jsonb_build_object('valor', p_valor, 'forma', p_forma, 'entrega', o.entrega));
  return r || jsonb_build_object('status', (select status from orders where id = o.id));
end $$;

-- 4) Registrar a abertura da mensagem de rastreio (quem abriu e quando; não o envio)
create or replace function public.registrar_mensagem_rastreio(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not can_manage_order(p_order) then raise exception 'Sem permissão'; end if;
  select * into o from orders where id = p_order;
  if o.rastreio is null then raise exception 'O pedido ainda não tem código de rastreio'; end if;
  insert into order_status_history (order_id, de, para, user_id, nota)
    values (o.id, o.status, o.status, auth.uid(), 'Mensagem de rastreio aberta no WhatsApp');
  perform log_action('mensagem_rastreio_aberta', 'pedido', o.codigo, null, jsonb_build_object('rastreio', o.rastreio));
end $$;

revoke all on function public.registrar_pedido_painel(jsonb, numeric, pay_method, numeric, text) from public, anon;
grant execute on function public.registrar_pedido_painel(jsonb, numeric, pay_method, numeric, text) to authenticated;
revoke all on function public.registrar_mensagem_rastreio(uuid) from public, anon;
grant execute on function public.registrar_mensagem_rastreio(uuid) to authenticated;
