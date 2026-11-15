-- Pedido Jadlog só pode sair de centro que envia Jadlog (hoje: RJ). Evita "Jadlog saindo de SP".
do $mig$
declare d text;
  v text := E'  if c.id is null then raise exception ''Centro inválido''; end if;';
  n text := E'  if c.id is null then raise exception ''Centro inválido''; end if;\n'
         || E'  if o.entrega = ''sedex'' and o.frete_sedex_servico = ''Jadlog'' and not c.jadlog_painel then\n'
         || E'    raise exception ''O centro % não envia Jadlog. Escolha um centro com Jadlog ou refaça o frete do pedido.'', c.nome;\n'
         || E'  end if;';
begin
  d := pg_get_functiondef('public.choose_center(uuid,uuid)'::regprocedure);
  if position('não envia Jadlog' in d) > 0 then return; end if;
  if position(v in d) = 0 then raise exception 'choose_center mudou: trecho esperado não encontrado'; end if;
  execute replace(d, v, n);
end $mig$;
