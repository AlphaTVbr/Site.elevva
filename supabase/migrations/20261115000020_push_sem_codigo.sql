-- Notificações push sem o código do pedido (o nome do cliente identifica o pedido).
-- Troca só os títulos dentro das funções, conferindo que cada trecho existe.
do $$
declare
  trocas text[][] := array[
    ['create_order(jsonb)',           $a$'🛒 Site · ' || fmt_brl(v_total) || ' · #' || v_codigo$a$,      $b$'🛒 Novo pedido no site · ' || fmt_brl(v_total)$b$],
    ['create_order(jsonb)',           $a$'💰 Nova venda #' || v_codigo$a$,                                  $b$'💰 Nova venda · ' || split_part(v_cust.nome, ' ', 1)$b$],
    ['expire_reservations()',         $a$'⏰ #' || o.codigo || ' aguardando atendimento há '$a$,           $b$'⏰ Pedido de ' || split_part(o.cliente_nome, ' ', 1) || ' aguardando há '$b$],
    ['expire_reservations()',         $a$'⏳ Reserva expirando #' || o.codigo$a$,                           $b$'⏳ Reserva expirando · ' || split_part(o.cliente_nome, ' ', 1)$b$],
    ['expire_reservations()',         $a$'⏳ Sua reserva vence em 30 min #' || o.codigo$a$,                 $b$'⏳ Reserva vence em 30 min · ' || split_part(o.cliente_nome, ' ', 1)$b$],
    ['confirm_payment(uuid,numeric,pay_method)', $a$'✅ Pagamento confirmado #' || o.codigo$a$,             $b$'✅ Pagamento confirmado · ' || split_part(o.cliente_nome, ' ', 1)$b$],
    ['reassign_order(uuid,uuid,uuid,text)',      $a$'🔁 Pedido #' || o.codigo || ' agora é seu'$a$,         $b$'🔁 Pedido de ' || split_part(o.cliente_nome, ' ', 1) || ' agora é seu'$b$],
    ['assume_order(uuid)',            $a$'👤 #' || o.codigo || ' assumido por ' || me.nome$a$,            $b$'👤 Pedido de ' || split_part(o.cliente_nome, ' ', 1) || ' assumido por ' || me.nome$b$]
  ];
  i int; fn text; d text; atual text := '';
begin
  for i in 1 .. array_length(trocas, 1) loop
    fn := 'public.' || trocas[i][1];
    if fn <> atual then
      if atual <> '' then execute d; end if;
      atual := fn; d := pg_get_functiondef(fn::regprocedure);
    end if;
    if position(trocas[i][2] in d) = 0 then raise exception 'Trecho não encontrado em %: %', fn, trocas[i][2]; end if;
    d := replace(d, trocas[i][2], trocas[i][3]);
  end loop;
  execute d;
end $$;
