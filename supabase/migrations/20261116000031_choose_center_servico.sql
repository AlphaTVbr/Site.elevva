-- Trocar o centro de um pedido: compara com a cotação do MESMO serviço do pedido (Sedex x Jadlog).
do $mig$
declare d text;
  v1 text := E'where x ->> ''centro_id'' = p_center::text limit 1;';
  n1 text := E'where x ->> ''centro_id'' = p_center::text\n    and coalesce(x ->> ''servico'', ''Sedex'') = coalesce(o.frete_sedex_servico, ''Sedex'') limit 1;';
  v2 text := E'coalesce('' · Sedex '' || fmt_brl(v_custo), '''')';
  n2 text := E'coalesce('' · '' || coalesce(o.frete_sedex_servico, ''Sedex'') || '' '' || fmt_brl(v_custo), '''')';
begin
  d := pg_get_functiondef('public.choose_center(uuid,uuid)'::regprocedure);
  if position('frete_sedex_servico, ''Sedex'') limit 1' in d) > 0 then return; end if;
  if position(v1 in d) = 0 or position(v2 in d) = 0 then raise exception 'choose_center mudou: trecho esperado não encontrado'; end if;
  execute replace(replace(d, v1, n1), v2, n2);
end $mig$;
