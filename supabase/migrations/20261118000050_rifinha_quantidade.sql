-- Rifinha: a quantidade de números deixa de ser fixa (40). O ADM escolhe de 5 a 200 no painel.
-- Nunca abaixo do maior número já reservado ou pago (ninguém perde número).

create table if not exists public.rifinha_regras (
  id    smallint primary key default 1 check (id = 1),
  total smallint not null default 40 check (total between 5 and 200),
  updated_at timestamptz not null default now()
);
insert into public.rifinha_regras (id, total) values (1, 40) on conflict (id) do nothing;
alter table public.rifinha_regras enable row level security;            -- sem políticas: só pelas funções
revoke all on table public.rifinha_regras from anon, authenticated;

-- o número pode ir até o máximo permitido (o limite real é a quantidade escolhida, conferida nas funções)
alter table public.rifinha_numeros drop constraint if exists rifinha_numeros_numero_check;
alter table public.rifinha_numeros add constraint rifinha_numeros_numero_check check (numero between 1 and 200);

-- Público: quantidade de números da rifinha
create or replace function public.rifinha_total()
returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select total::integer from public.rifinha_regras where id = 1), 40)
$$;

-- ADM: altera a quantidade
create or replace function public.rifinha_total_salvar(p_total integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_maior integer;
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_total is null or p_total < 5 or p_total > 200 then
    return jsonb_build_object('ok', false, 'erro', 'fora_do_limite');
  end if;
  select coalesce(max(numero), 0) into v_maior from public.rifinha_numeros;
  if p_total < v_maior then
    return jsonb_build_object('ok', false, 'erro', 'abaixo_do_reservado', 'maior', v_maior);
  end if;
  insert into public.rifinha_regras (id, total, updated_at) values (1, p_total, now())
  on conflict (id) do update set total = excluded.total, updated_at = now();
  return jsonb_build_object('ok', true, 'total', p_total);
end;
$$;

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
  v_total    integer := public.rifinha_total();
begin
  if char_length(v_nome) < 2 or char_length(v_nome) > 100 then
    return jsonb_build_object('ok', false, 'erro', 'nome_invalido');
  end if;
  if char_length(v_tel) < 10 or char_length(v_tel) > 11 then
    return jsonb_build_object('ok', false, 'erro', 'telefone_invalido');
  end if;

  select coalesce(array_agg(distinct n order by n), '{}') into v_nums
  from unnest(coalesce(p_numeros, '{}')) as n where n is not null;

  if cardinality(v_nums) = 0 or cardinality(v_nums) > 10 or v_nums[1] < 1 or v_nums[cardinality(v_nums)] > v_total then
    return jsonb_build_object('ok', false, 'erro', 'numero_invalido');
  end if;

  perform public.rifinha_expirar();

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

create or replace function public.rifinha_status_reserva(p_telefone text, p_numeros integer[])
returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (select public.br_phone(p_telefone) as tel),
       n as (select distinct x as numero from unnest(coalesce(p_numeros, '{}')) as x where x between 1 and public.rifinha_total() order by x limit 10)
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

revoke all on function public.rifinha_total(), public.rifinha_total_salvar(integer) from public, anon;
grant execute on function public.rifinha_total() to anon, authenticated;
grant execute on function public.rifinha_total_salvar(integer) to authenticated;
