-- Rifinha: a reserva vale 5 minutos. Sem pagamento confirmado nesse prazo, o número volta a ficar livre.
-- Reservas já pagas e reservas antigas (expira_em nulo) nunca expiram. As expiradas ficam 3 dias numa lista,
-- para o ADM poder REATIVAR quem pagou em cima da hora.

alter table public.rifinha_numeros add column if not exists expira_em timestamptz;   -- nulo = sem prazo (pago ou anterior ao timer)

create table if not exists public.rifinha_expiradas (
  id           bigint generated always as identity primary key,
  numero       smallint    not null,
  nome         text        not null,
  telefone     text        not null,
  reservado_em timestamptz not null,
  expirou_em   timestamptz not null default now()
);
create index if not exists rifinha_expiradas_numero_idx on public.rifinha_expiradas (numero, expirou_em desc);
alter table public.rifinha_expiradas enable row level security;          -- sem políticas: nenhum acesso direto
revoke all on table public.rifinha_expiradas from anon, authenticated;

-- Move as reservas vencidas e não pagas para a lista de expiradas. Chamada pelo agendador (1 min) e pelas funções abaixo.
create or replace function public.rifinha_expirar()
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  with mortas as (
    delete from public.rifinha_numeros
    where not pago and expira_em is not null and expira_em <= now()
    returning numero, nome, telefone, created_at)
  insert into public.rifinha_expiradas (numero, nome, telefone, reservado_em)
  select numero, nome, telefone, created_at from mortas;
  get diagnostics v_n = row_count;
  delete from public.rifinha_expiradas where expirou_em < now() - interval '3 days';
  return v_n;
end;
$$;
revoke all on function public.rifinha_expirar() from public, anon, authenticated;

-- Público: números ocupados = pagos ou ainda dentro do prazo
create or replace function public.rifinha_ocupados()
returns integer[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(numero::integer order by numero), '{}')
  from public.rifinha_numeros where pago or expira_em is null or expira_em > now()
$$;

-- Público: reserva (agora com prazo de 5 min). Devolve também quantos segundos faltam.
create or replace function public.rifinha_reservar(p_numeros integer[], p_nome text, p_telefone text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_nome     text := trim(coalesce(p_nome, ''));
  v_tel      text := public.br_phone(p_telefone);
  v_nums     integer[];
  v_proprios integer[];
  v_novos    integer[];
  v_ocup     integer[];
  v_ja       integer;
  v_pix      jsonb;
  v_seg      integer;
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

  perform public.rifinha_expirar();   -- números vencidos voltam a ficar livres antes de reservar

  select coalesce(array_agg(numero::integer order by numero), '{}') into v_proprios
  from public.rifinha_numeros where numero = any(v_nums) and telefone = v_tel;
  select coalesce(array_agg(n order by n), '{}') into v_novos from unnest(v_nums) as n where n <> all(v_proprios);

  select count(*) into v_ja from public.rifinha_numeros where telefone = v_tel;
  if v_ja + cardinality(v_novos) > 10 then
    return jsonb_build_object('ok', false, 'erro', 'limite_por_telefone', 'restantes', greatest(10 - v_ja, 0));
  end if;

  begin
    if cardinality(v_novos) > 0 then
      insert into public.rifinha_numeros (numero, nome, telefone, expira_em)
      select n, v_nome, v_tel, now() + interval '5 minutes' from unnest(v_novos) as n;
    end if;
    select jsonb_build_object('tipo', pix_tipo, 'chave', pix_chave, 'recebedor', pix_recebedor, 'cidade', pix_cidade,
                              'banco', pix_banco, 'contato_nome', contato_nome, 'contato_whatsapp', contato_whatsapp)
      into v_pix from public.rifinha_config where id = 1;
    select ceil(extract(epoch from min(expira_em) - now()))::integer into v_seg
    from public.rifinha_numeros where numero = any(v_nums) and telefone = v_tel and not pago and expira_em is not null;
    return jsonb_build_object('ok', true, 'numeros', to_jsonb(v_nums), 'pix', v_pix, 'segundos', v_seg);
  exception when unique_violation then
    select coalesce(array_agg(numero::integer order by numero), '{}') into v_ocup
    from public.rifinha_numeros where numero = any(v_nums) and telefone <> v_tel;
    return jsonb_build_object('ok', false, 'erro', 'numero_ocupado', 'ocupados', to_jsonb(v_ocup));
  end;
end;
$$;

-- Público: a pessoa consulta a situação dos PRÓPRIOS números (pelo telefone dela): pago, reservado (com segundos), expirado, livre ou de outro.
create or replace function public.rifinha_status_reserva(p_telefone text, p_numeros integer[])
returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (select public.br_phone(p_telefone) as tel),
       n as (select distinct x as numero from unnest(coalesce(p_numeros, '{}')) as x where x between 1 and 40 order by x limit 10)
  select coalesce(jsonb_agg(jsonb_build_object(
      'numero', n.numero,
      'estado', case
         when r.numero is null then 'livre'
         when r.pago and r.telefone = t.tel then 'pago'
         when r.pago then 'outro'
         when r.expira_em is not null and r.expira_em <= now() then (case when r.telefone = t.tel then 'expirado' else 'livre' end)
         when r.telefone = t.tel then 'reservado'
         else 'outro' end,
      'segundos', case when r.telefone = t.tel and not r.pago and r.expira_em is not null and r.expira_em > now()
                       then ceil(extract(epoch from r.expira_em - now()))::integer end
    ) order by n.numero), '[]'::jsonb)
  from n cross join t left join public.rifinha_numeros r on r.numero = n.numero
$$;

-- ADM: lista (agora com o prazo de cada reserva)
drop function if exists public.rifinha_listar();
create function public.rifinha_listar()
returns table (numero integer, nome text, telefone text, pago boolean, created_at timestamptz, expira_em timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  perform public.rifinha_expirar();
  return query select r.numero::integer, r.nome, r.telefone, r.pago, r.created_at, r.expira_em from public.rifinha_numeros r order by r.numero;
end;
$$;

-- ADM: marcar pago (tira o prazo)
create or replace function public.rifinha_marcar_pago(p_numero integer, p_pago boolean)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  update public.rifinha_numeros set pago = coalesce(p_pago, false), expira_em = null where numero = p_numero;
  return found;
end;
$$;

-- ADM: reservas expiradas nas últimas 24 h
create or replace function public.rifinha_expiradas()
returns table (id bigint, numero integer, nome text, telefone text, reservado_em timestamptz, expirou_em timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  perform public.rifinha_expirar();
  return query select e.id, e.numero::integer, e.nome, e.telefone, e.reservado_em, e.expirou_em
    from public.rifinha_expiradas e where e.expirou_em > now() - interval '24 hours' order by e.expirou_em desc;
end;
$$;

-- ADM: reativar uma reserva expirada (ex.: a pessoa pagou em cima da hora). Só se o número ainda estiver livre.
create or replace function public.rifinha_reativar(p_id bigint, p_pago boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.rifinha_expiradas;
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  perform public.rifinha_expirar();
  select * into e from public.rifinha_expiradas where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'erro', 'nao_encontrada'); end if;
  if exists (select 1 from public.rifinha_numeros where numero = e.numero) then
    return jsonb_build_object('ok', false, 'erro', 'numero_ocupado');
  end if;
  insert into public.rifinha_numeros (numero, nome, telefone, pago, created_at, expira_em)
  values (e.numero, e.nome, e.telefone, coalesce(p_pago, true), e.reservado_em,
          case when coalesce(p_pago, true) then null else now() + interval '5 minutes' end);
  delete from public.rifinha_expiradas where id = p_id;
  return jsonb_build_object('ok', true, 'numero', e.numero);
end;
$$;

-- ADM: zerar também apaga a lista de expiradas
create or replace function public.rifinha_limpar()
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  delete from public.rifinha_numeros where true;
  get diagnostics v_n = row_count;
  delete from public.rifinha_expiradas where true;
  return v_n;
end;
$$;

revoke all on function public.rifinha_ocupados(), public.rifinha_reservar(integer[], text, text), public.rifinha_status_reserva(text, integer[]),
  public.rifinha_listar(), public.rifinha_marcar_pago(integer, boolean), public.rifinha_expiradas(), public.rifinha_reativar(bigint, boolean), public.rifinha_limpar()
  from public, anon;
grant execute on function public.rifinha_ocupados(), public.rifinha_reservar(integer[], text, text), public.rifinha_status_reserva(text, integer[]) to anon, authenticated;
grant execute on function public.rifinha_listar(), public.rifinha_marcar_pago(integer, boolean), public.rifinha_expiradas(), public.rifinha_reativar(bigint, boolean), public.rifinha_limpar() to authenticated;

-- Agendador: confere as reservas vencidas todo minuto (além de a reserva/listagem já conferirem na hora)
select cron.schedule('rifinha-expirar', '* * * * *', 'select public.rifinha_expirar()');
