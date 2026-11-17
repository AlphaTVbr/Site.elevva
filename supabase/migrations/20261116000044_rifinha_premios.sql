-- Rifinha: prêmios editáveis pelo ADM (de 1 a 5 textos). Sem linha salva, a página usa os prêmios padrão do código.
create table if not exists public.rifinha_premios (
  id         smallint primary key default 1 check (id = 1),     -- uma única linha
  premios    jsonb not null check (jsonb_typeof(premios) = 'array' and jsonb_array_length(premios) between 1 and 5),
  updated_at timestamptz not null default now()
);
alter table public.rifinha_premios enable row level security;     -- sem políticas: nenhum acesso direto
revoke all on table public.rifinha_premios from anon, authenticated;

-- Público: os prêmios aparecem na página (null = ainda não editados)
create or replace function public.rifinha_premios()
returns jsonb
language sql stable security definer set search_path = public as $$
  select premios from public.rifinha_premios where id = 1
$$;

-- ADM: salvar os prêmios (lista de 1 a 5 textos, cada um de 2 a 120 caracteres)
create or replace function public.rifinha_premios_salvar(p_premios jsonb)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_limpo jsonb;
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_premios is null or jsonb_typeof(p_premios) <> 'array' or jsonb_array_length(p_premios) not between 1 and 5 then
    raise exception 'premios_invalidos' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_premios) e
    where jsonb_typeof(e) <> 'string' or char_length(trim(e #>> '{}')) not between 2 and 120
  ) then
    raise exception 'premios_invalidos' using errcode = '22023';
  end if;
  select jsonb_agg(to_jsonb(trim(e #>> '{}')) order by ord) into v_limpo from jsonb_array_elements(p_premios) with ordinality as t(e, ord);
  insert into public.rifinha_premios (id, premios, updated_at) values (1, v_limpo, now())
  on conflict (id) do update set premios = excluded.premios, updated_at = now();
  return true;
end;
$$;

revoke all on function public.rifinha_premios(), public.rifinha_premios_salvar(jsonb) from public, anon;
grant execute on function public.rifinha_premios() to anon, authenticated;
grant execute on function public.rifinha_premios_salvar(jsonb) to authenticated;
