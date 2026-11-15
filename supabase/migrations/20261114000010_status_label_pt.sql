-- =====================================================================
-- 10 · STATUS POR EXTENSO NOS AVISOS DE PUSH ("Aguardando pagamento")
-- =====================================================================
create or replace function public.status_label(s public.order_status) returns text
language sql immutable set search_path = public as $$
  select case s
    when 'recebido' then 'Pedido recebido'
    when 'aguardando_pagamento' then 'Aguardando pagamento'
    when 'pago' then 'Pago'
    when 'aguardando_entrega' then 'Aguardando combinar entrega'
    when 'em_entrega' then 'Em entrega / enviado'
    when 'entregue' then 'Entregue'
    when 'cancelado' then 'Cancelado'
    when 'reserva_expirada' then 'Reserva expirada'
  end;
$$;

do $$
declare def text;
begin
  def := pg_get_functiondef('public.create_order(jsonb)'::regprocedure);
  def := replace(def, 'replace(v_status::text, ''_'', '' '')', 'status_label(v_status)');
  execute def;
end $$;
