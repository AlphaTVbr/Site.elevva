-- Rifinha (40 números). REGRA ANTI DUPLICIDADE: o número é a chave primária, então o banco garante
-- que cada número tem no máximo um dono, mesmo com duas pessoas escolhendo no mesmo instante.
-- Visitante só enxerga QUAIS números estão ocupados (sem nomes) e reserva; o resto é só do ADM (is_admin()).

create table if not exists public.rifinha_numeros (
  numero     smallint primary key check (numero between 1 and 40),
  nome       text not null check (char_length(trim(nome)) between 2 and 100),
  telefone   text not null check (char_length(telefone) between 10 and 11),
  pago       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists rifinha_numeros_telefone_idx on public.rifinha_numeros (telefone);
alter table public.rifinha_numeros enable row level security;   -- sem políticas: nenhum acesso direto
revoke all on table public.rifinha_numeros from anon, authenticated;

-- Público: só os números ocupados (nunca nomes ou telefones)
create or replace function public.rifinha_ocupados()
returns integer[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(numero::integer order by numero), '{}') from public.rifinha_numeros
$$;

-- Público: reserva um ou mais números de uma vez (tudo ou nada). Máx. 10 por pedido e 10 por telefone.
create or replace function public.rifinha_reservar(p_numeros integer[], p_nome text, p_telefone text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_nome text := trim(coalesce(p_nome, ''));
  v_tel  text := public.br_phone(p_telefone);
  v_nums integer[];
  v_ocup integer[];
  v_ja   integer;
begin
  if char_length(v_nome) < 2 or char_length(v_nome) > 100 then
    return jsonb_build_object('ok', false, 'erro', 'nome_invalido');
  end if;
  if char_length(v_tel) < 10 or char_length(v_tel) > 11 then
    return jsonb_build_object('ok', false, 'erro', 'telefone_invalido');
  end if;

  select coalesce(array_agg(distinct n order by n), '{}') into v_nums
  from unnest(coalesce(p_numeros, '{}')) as n where n is not null;

  if cardinality(v_nums) = 0 or cardinality(v_nums) > 10 or v_nums[1] < 1 or v_nums[cardinality(v_nums)] > 40 then
    return jsonb_build_object('ok', false, 'erro', 'numero_invalido');
  end if;

  select count(*) into v_ja from public.rifinha_numeros where telefone = v_tel;
  if v_ja + cardinality(v_nums) > 10 then
    return jsonb_build_object('ok', false, 'erro', 'limite_por_telefone', 'restantes', greatest(10 - v_ja, 0));
  end if;

  begin
    insert into public.rifinha_numeros (numero, nome, telefone)
    select n, v_nome, v_tel from unnest(v_nums) as n;
    return jsonb_build_object('ok', true, 'numeros', to_jsonb(v_nums));
  exception when unique_violation then
    -- alguém levou antes: nada é gravado (o bloco desfaz tudo) e devolvemos quais já estavam ocupados
    select coalesce(array_agg(numero::integer order by numero), '{}') into v_ocup
    from public.rifinha_numeros where numero = any(v_nums);
    return jsonb_build_object('ok', false, 'erro', 'numero_ocupado', 'ocupados', to_jsonb(v_ocup));
  end;
end;
$$;

-- ADM: lista completa
create or replace function public.rifinha_listar()
returns table (numero integer, nome text, telefone text, pago boolean, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  return query select r.numero::integer, r.nome, r.telefone, r.pago, r.created_at from public.rifinha_numeros r order by r.numero;
end;
$$;

-- ADM: marcar pago / não pago
create or replace function public.rifinha_marcar_pago(p_numero integer, p_pago boolean)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  update public.rifinha_numeros set pago = coalesce(p_pago, false) where numero = p_numero;
  return found;
end;
$$;

-- ADM: liberar um número (volta a ficar disponível)
create or replace function public.rifinha_liberar(p_numero integer)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  delete from public.rifinha_numeros where numero = p_numero;
  return found;
end;
$$;

-- ADM: zerar a rifinha (todos os números voltam a ficar livres)
create or replace function public.rifinha_limpar()
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  delete from public.rifinha_numeros where true;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.rifinha_ocupados(), public.rifinha_reservar(integer[], text, text),
  public.rifinha_listar(), public.rifinha_marcar_pago(integer, boolean), public.rifinha_liberar(integer), public.rifinha_limpar()
  from public, anon;
grant execute on function public.rifinha_ocupados(), public.rifinha_reservar(integer[], text, text) to anon, authenticated;
grant execute on function public.rifinha_listar(), public.rifinha_marcar_pago(integer, boolean), public.rifinha_liberar(integer), public.rifinha_limpar() to authenticated;
