-- 1) Relatório de produtos: ações sem produto cadastrado ficam separadas pelo nome digitado
create or replace function public.report_products(p_from date, p_to date, p_seller uuid default null::uuid)
 returns table(product_id uuid, nome text, qtd bigint, faturamento numeric, custo numeric, lucro numeric)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_seller uuid := report_scope(p_seller); adm boolean := is_admin();
begin
  return query
  select s.product_id, max(s.nome), sum(s.qtd)::bigint, sum(s.receita),
         case when adm then sum(s.custo) end, case when adm then sum(s.receita - s.custo) end
  from v_sales_lines s
  where s.dia between p_from and p_to and (v_seller is null or s.seller_id = v_seller)
  group by s.product_id, case when s.product_id is null then lower(btrim(s.nome)) end
  order by sum(s.qtd) desc, sum(s.receita) desc;
end $function$;

-- 2) Novo pedido do ADM: se a cotação venceu e o pedido cairia em "frete a combinar", recusa (nada é gravado)
do $$
declare
  def text := pg_get_functiondef('public.registrar_pedido_painel(jsonb,numeric,pay_method,numeric,text)'::regprocedure);
  alvo text := E'  if p_valor is null or p_valor <= 0 then';
  novo text := E'  if nullif(p->>''frete_opcao'', '''') is not null and o.entrega = ''a_combinar'' then\n'
            || E'    raise exception ''A cotação do frete venceu. Volte à cotação, registre de novo e confirme o pagamento.'';\n'
            || E'  end if;\n' || alvo;
begin
  if position('A cotação do frete venceu' in def) > 0 then return; end if;
  if position(alvo in def) = 0 then raise exception 'Trecho esperado não encontrado: não alterei nada'; end if;
  execute replace(def, alvo, novo);
end $$;
