-- Novo pedido no painel: a equipe escolhe entre as opções cotadas (Sedex/Jadlog de cada centro, motoboy ou a combinar).
-- create_order aceita p.frete_opcao = chave da opção ('<centro_id>:Sedex', '<centro_id>:Jadlog', 'motoboy' ou 'a_combinar').
-- Valor, prazo e centro vêm SEMPRE da cotação guardada (shipping_quotes), nunca do navegador.
-- Só vale para pedido lançado pela equipe (canal vendedor); no site, uma cotação de opções vira "frete a definir".
do $mig$
declare d text;
  velho text := E'  else\n    r := q.resultado;\n    v_entrega := coalesce((r ->> ''modalidade'')::delivery_type, ''a_combinar'');';
  novo text := E'  elsif q.resultado ->> ''modalidade'' = ''opcoes'' then\n'
    || E'    r := null;\n'
    || E'    if v_canal <> ''vendedor'' then\n'
    || E'      v_pend := true; v_motivo := ''Cotação do painel usada fora do painel'';\n'
    || E'    elsif coalesce(p ->> ''frete_opcao'', '''') = ''motoboy'' and jsonb_typeof(q.resultado -> ''motoboy'') = ''object'' then\n'
    || E'      v_entrega := ''motoboy'';\n'
    || E'      v_centro := nullif(q.resultado #>> ''{motoboy,centro,id}'', '''')::uuid;\n'
    || E'      v_km := (q.resultado #>> ''{motoboy,distancia_km}'')::numeric;\n'
    || E'    else\n'
    || E'      select x.value into r from jsonb_array_elements(coalesce(q.resultado -> ''opcoes'', ''[]'')) x\n'
    || E'       where x.value ->> ''key'' = p ->> ''frete_opcao'' limit 1;\n'
    || E'      if r is null then\n'
    || E'        v_pend := true; v_motivo := ''Frete a combinar (escolhido no painel)'';\n'
    || E'      else\n'
    || E'        v_entrega := ''sedex'';\n'
    || E'        v_frete := (r ->> ''valor'')::numeric;\n'
    || E'        v_prazo := (r ->> ''prazo_dias'')::int;\n'
    || E'        v_serv := r ->> ''servico'';\n'
    || E'        v_prov := r ->> ''provedor'';\n'
    || E'        v_km := nullif(r ->> ''distancia_km'', '''')::numeric;\n'
    || E'        v_centro := nullif(r #>> ''{centro,id}'', '''')::uuid;\n'
    || E'      end if;\n'
    || E'    end if;\n'
    || E'  else\n    r := q.resultado;\n    v_entrega := coalesce((r ->> ''modalidade'')::delivery_type, ''a_combinar'');';
begin
  d := pg_get_functiondef('public.create_order(jsonb)'::regprocedure);
  if position(velho in d) = 0 then raise exception 'create_order mudou: trecho esperado não encontrado'; end if;
  if position('frete_opcao' in d) > 0 then return; end if;  -- já aplicado
  execute replace(d, velho, novo);
end $mig$;
