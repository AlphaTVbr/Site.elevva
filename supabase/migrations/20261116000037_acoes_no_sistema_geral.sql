-- Ações no grupo (arremate_vendas) passam a contar em metas, relatórios, resumo diário e Caixa do dia.
-- Crédito: quem lançou a ação. Data: data da dinâmica. Custo: custo atual do produto (sem produto = 0).

-- 1) Ações entram na visão geral de vendas → metas, relatórios, resumo diário e produtos
create or replace view public.v_sales_lines as
  select o.id as order_id, o.seller_id, o.pago_em, sp_date(o.pago_em) as dia, o.pago_forma, o.pago_valor,
         oi.product_id, oi.nome, oi.qtd,
         round(oi.preco_unit * oi.qtd::numeric * (1::numeric - o.desconto_pct / 100::numeric), 2) as receita,
         round(oi.custo_unit * oi.qtd::numeric, 2) as custo,
         'pedido'::text as origem
    from orders o join order_items oi on oi.order_id = o.id
   where is_paid(o.status) and o.pago_em is not null
  union all
  select null::uuid, v.criado_por, v.created_at, v.data, null::pay_method, v.valor,
         v.product_id, coalesce(nullif(btrim(v.produto_nome), ''), 'Ação (sem produto)'), v.qtd,
         round(v.valor, 2),
         round(coalesce(c.custo, 0) * v.qtd, 2),
         'acao'::text
    from arremate_vendas v left join product_costs c on c.product_id = v.product_id;

-- 2) Relatório por vendedor: ações não têm pedido (left join) e contam em "outros canais"
do $$
declare def text := pg_get_functiondef('public.report_sellers(date,date)'::regprocedure);
begin
  if position('left join orders o' in def) > 0 then return; end if;
  if position('from v_sales_lines s join orders o' in def) = 0 or position('filter (where o.canal <> ''site'')' in def) = 0 then
    raise exception 'Trecho esperado não encontrado em report_sellers: não alterei nada';
  end if;
  def := replace(def, 'from v_sales_lines s join orders o', 'from v_sales_lines s left join orders o');
  def := replace(def, 'filter (where o.canal <> ''site'')', 'filter (where o.canal is distinct from ''site'')');
  execute def;
end $$;

-- 3) Caixa do dia: uma linha "Ações no grupo" por quem lançou as ações do dia
create or replace function public.report_cash(p_day date)
 returns table(seller_id uuid, vendedor text, forma pay_method, pagamentos bigint, valor_recebido numeric, frete_repasse numeric, confirmado_por text)
 language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  return query
  select * from (
    select o.seller_id, coalesce(s.nome, 'Sem vendedor'), o.pago_forma, count(*)::bigint,
           sum(coalesce(o.pago_produtos, o.pago_valor)), sum(coalesce(o.pago_frete, 0)),
           string_agg(distinct c.nome, ', ')
    from orders o
    left join profiles s on s.id = o.seller_id
    left join profiles c on c.id = o.pago_por
    where o.pago_em is not null and sp_date(o.pago_em) = p_day and is_paid(o.status)
    group by o.seller_id, s.nome, o.pago_forma
    union all
    select v.criado_por, 'Ações no grupo'::text, null::pay_method, count(*)::bigint,
           sum(v.valor), 0::numeric, string_agg(distinct p.nome, ', ')
    from arremate_vendas v left join profiles p on p.id = v.criado_por
    where v.data = p_day
    group by v.criado_por
  ) x
  order by 2, 3;
end $function$;
