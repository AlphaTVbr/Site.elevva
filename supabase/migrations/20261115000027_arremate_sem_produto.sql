-- Produto opcional nas ações: a linha pode entrar no caixa só com cliente, quantidade e valor.
-- Com item escolhido, o preço continua sendo o da dinâmica (o valor enviado é ignorado).
alter table public.arremate_vendas alter column item_id drop not null;

create or replace function public.arremate_confirmar(p_folha uuid, p_linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f arremate_folhas; d arremate_dinamicas; l jsonb; it arremate_itens;
  v_qtd int; v_cli text; v_ref text; v_valor numeric(12,2); v_nome text;
  n int := 0; total numeric(12,2) := 0;
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  select * into f from arremate_folhas where id = p_folha for update;
  if not found then raise exception 'Folha não encontrada'; end if;
  if f.status = 'confirmada' then raise exception 'Esta folha já foi confirmada. As vendas dela já estão salvas.'; end if;
  select * into d from arremate_dinamicas where id = f.dinamica_id;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'Nenhuma linha para salvar'; end if;

  for l in select * from jsonb_array_elements(p_linhas) loop
    v_ref := nullif(btrim(l ->> 'ref'), '');
    v_cli := nullif(btrim(regexp_replace(coalesce(l ->> 'cliente', ''), '\s+', ' ', 'g')), '');
    v_qtd := (l ->> 'qtd')::int;
    if v_ref is null then raise exception 'Linha sem identificador'; end if;
    if v_cli is null then raise exception 'Informe o nome do cliente em todas as linhas'; end if;
    if v_qtd is null or v_qtd < 1 then raise exception 'Quantidade inválida para %', v_cli; end if;

    if nullif(l ->> 'item_id', '') is not null then
      select * into it from arremate_itens where id = (l ->> 'item_id')::uuid and dinamica_id = d.id;
      if not found then raise exception 'Produto de outra dinâmica na linha de %', v_cli; end if;
      v_valor := round(it.preco * v_qtd, 2);
      insert into arremate_vendas (dinamica_id, folha_id, item_id, product_id, produto_nome, cliente, qtd, preco_unit, valor, linha_ref, data, criado_por, grupo, obs)
      values (d.id, f.id, it.id, it.product_id, it.nome, v_cli, v_qtd, it.preco, v_valor, f.id || ':' || v_ref, d.data, auth.uid(),
              nullif(btrim(left(l ->> 'grupo', 40)), ''), nullif(btrim(left(l ->> 'obs', 200)), ''));
    else
      -- sem produto: vale o valor digitado (total da linha)
      v_valor := round((nullif(l ->> 'valor', ''))::numeric, 2);
      if v_valor is null or v_valor <= 0 then raise exception 'Informe o valor da linha de % (sem produto)', v_cli; end if;
      if v_valor > 1000000 then raise exception 'Valor alto demais na linha de %', v_cli; end if;
      v_nome := coalesce(nullif(btrim(left(l ->> 'produto_lido', 60)), ''), 'Sem produto');
      insert into arremate_vendas (dinamica_id, folha_id, item_id, product_id, produto_nome, cliente, qtd, preco_unit, valor, linha_ref, data, criado_por, grupo, obs)
      values (d.id, f.id, null, null, v_nome, v_cli, v_qtd, round(v_valor / v_qtd, 2), v_valor, f.id || ':' || v_ref, d.data, auth.uid(),
              nullif(btrim(left(l ->> 'grupo', 40)), ''), nullif(btrim(left(l ->> 'obs', 200)), ''));
    end if;
    n := n + 1; total := total + v_valor;
  end loop;

  update arremate_folhas set status = 'confirmada', confirmada_em = now(), confirmada_por = auth.uid() where id = f.id;
  insert into audit_log (ator_id, ator_nome, acao, entidade, entidade_id, depois)
  values (auth.uid(), my_name(), 'arremate_confirmado', 'arremate', d.id::text, jsonb_build_object('dinamica', d.nome, 'linhas', n, 'total', total));
  return jsonb_build_object('linhas', n, 'total', total);
exception when unique_violation then
  raise exception 'Esta linha já foi salva antes (duplicidade). Nada foi gravado.';
end $$;
revoke all on function public.arremate_confirmar(uuid, jsonb) from public, anon;
grant execute on function public.arremate_confirmar(uuid, jsonb) to authenticated;
