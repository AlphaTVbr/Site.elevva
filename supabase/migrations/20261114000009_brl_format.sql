-- =====================================================================
-- 09 · VALORES EM REAL NOS AVISOS (R$ 1.234,50)
-- "money(x)" no PostgreSQL vira conversão para o tipo nativo MONEY, que formata
-- no padrão americano ($1,234.50) e ignora a nossa função. Criamos fmt_brl()
-- e trocamos todas as chamadas nas funções do sistema.
-- =====================================================================
create or replace function public.fmt_brl(v numeric) returns text
language sql immutable set search_path = public as $$
  select 'R$ ' || translate(to_char(round(coalesce(v, 0), 2), 'FM999,999,990.00'), ',.', '.,');
$$;

-- Reescreve as funções que usavam money(...) para usar fmt_brl(...)
do $$
declare f record; def text;
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname not in ('money', 'fmt_brl')
      and pg_get_functiondef(p.oid) ~ '[^_a-z]money\('
  loop
    def := pg_get_functiondef(f.oid);
    def := regexp_replace(def, '([^_a-z])money\(', '\1fmt_brl(', 'g');
    execute def;
  end loop;
end $$;

drop function if exists public.money(numeric);
