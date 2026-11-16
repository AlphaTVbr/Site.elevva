-- Lista misteriosa: apagar todos os cadastros. Só ADM logado (is_admin()); anônimo e público não executam.
create or replace function public.sorteio_limpar()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.is_admin() then
    raise exception 'acesso negado' using errcode = '42501';
  end if;

  delete from public.sorteio_participantes where true;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.sorteio_limpar() from public, anon;
grant execute on function public.sorteio_limpar() to authenticated;
