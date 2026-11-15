-- Resumo das ações no grupo para o dashboard (período escolhido no painel). Só ADM.
create or replace function public.dashboard_acoes(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not is_admin() then raise exception 'Sem permissão'; end if;
  with v as (select * from arremate_vendas where data between p_from and p_to)
  select jsonb_build_object(
    'total', coalesce((select sum(valor) from v), 0),
    'itens', coalesce((select sum(qtd) from v), 0),
    'linhas', (select count(*) from v),
    'clientes', (select count(distinct lower(btrim(cliente))) from v),
    'dinamicas', (select count(distinct dinamica_id) from v),
    'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', dia, 'total', total) order by dia)
                         from (select data dia, sum(valor) total from v group by data) x), '[]'),
    'por_produto', coalesce((select jsonb_agg(jsonb_build_object('produto', produto, 'un', un, 'total', total) order by total desc)
                             from (select produto_nome produto, sum(qtd) un, sum(valor) total from v group by produto_nome) x), '[]'),
    'por_grupo', coalesce((select jsonb_agg(jsonb_build_object('grupo', grupo, 'total', total, 'itens', itens, 'clientes', clientes) order by total desc)
                           from (select coalesce(nullif(btrim(grupo), ''), 'Sem lista') grupo, sum(valor) total, sum(qtd) itens, count(distinct lower(btrim(cliente))) clientes
                                 from v group by 1) x), '[]'),
    'top_clientes', coalesce((select jsonb_agg(jsonb_build_object('cliente', cliente, 'total', total, 'itens', itens) order by total desc)
                              from (select min(cliente) cliente, sum(valor) total, sum(qtd) itens from v group by lower(btrim(cliente)) order by sum(valor) desc limit 8) x), '[]'),
    'por_dinamica', coalesce((select jsonb_agg(jsonb_build_object('nome', d.nome, 'data', d.data, 'total', x.total, 'itens', x.itens) order by d.data desc)
                              from (select dinamica_id, sum(valor) total, sum(qtd) itens from v group by dinamica_id) x join arremate_dinamicas d on d.id = x.dinamica_id), '[]')
  ) into r;
  return r;
end $$;
revoke all on function public.dashboard_acoes(date, date) from public, anon;
grant execute on function public.dashboard_acoes(date, date) to authenticated;
