-- Correção: expire_reservations() (tarefa agendada de 1 em 1 minuto) falhava com
--   record "o" has no field "cliente_nome"
-- sempre que havia um pedido "aguardando_atendimento" sem responsável há mais do tempo do lembrete.
-- O primeiro laço não buscava cliente_nome, mas o corpo usava o.cliente_nome. Como o erro derrubava a função inteira,
-- o lembrete de assumir o pedido, o aviso de reserva expirando e a liberação de reservas vencidas (com devolução de estoque) paravam.
-- Única mudança: cliente_nome entra na lista de colunas do primeiro laço.
create or replace function public.expire_reservations()
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare o record; n int := 0; v_min int;
begin
  select lembrete_assumir_min into v_min from settings where id = 1;
  for o in select id, codigo, cliente_nome, total, created_at from orders
           where status = 'aguardando_atendimento' and responsavel_id is null and lembrete_assumir_em is null loop
    if biz_minutes_between(o.created_at, now()) >= coalesce(v_min, 15) then
      update orders set lembrete_assumir_em = now() where id = o.id;
      insert into notifications_outbox (tipo, titulo, corpo, url, payload)
      values ('lembrete_assumir', '⏰ Pedido de ' || split_part(o.cliente_nome, ' ', 1) || ' aguardando há ' || coalesce(v_min, 15) || ' min',
              'Site · ' || fmt_brl(o.total) || ' · toque para assumir', '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id));
    end if;
  end loop;
  for o in select id, codigo, cliente_nome, total, reservado_ate, responsavel_id from orders
           where status in ('recebido', 'aguardando_atendimento', 'em_atendimento', 'aguardando_pagamento') and aviso_expiracao_em is null
             and reservado_ate between now() and now() + interval '30 minutes' loop
    update orders set aviso_expiracao_em = now() where id = o.id;
    insert into notifications_outbox (tipo, titulo, corpo, url, payload)
    values ('reserva_expirando', '⏳ Reserva expirando · ' || split_part(o.cliente_nome, ' ', 1),
            o.cliente_nome || ' · ' || fmt_brl(o.total) || ' · vence às ' ||
              to_char(o.reservado_ate at time zone 'America/Sao_Paulo', 'HH24:MI') ||
              coalesce(' · responsável: ' || (select nome from profiles where id = o.responsavel_id), ''),
            '/painel/pedidos?id=' || o.id, jsonb_build_object('order_id', o.id));
    if o.responsavel_id is not null and not exists (select 1 from profiles where id = o.responsavel_id and role = 'admin') then
      insert into notifications_outbox (tipo, titulo, corpo, url, payload, destinatario_id)
      values ('reserva_expirando', '⏳ Reserva vence em 30 min · ' || split_part(o.cliente_nome, ' ', 1),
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
