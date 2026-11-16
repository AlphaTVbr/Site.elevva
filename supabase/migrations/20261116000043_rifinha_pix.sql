-- Rifinha: chave Pix configurável pelo ADM (sem publicar de novo) e entregue só a quem reserva números.
create table if not exists public.rifinha_config (
  id            smallint primary key default 1 check (id = 1),     -- uma única linha
  pix_tipo      text not null check (pix_tipo in ('cpf', 'cnpj', 'telefone', 'email', 'aleatoria')),
  pix_chave     text not null check (char_length(pix_chave) between 3 and 77),
  pix_recebedor text not null check (char_length(trim(pix_recebedor)) between 2 and 25),
  pix_cidade    text not null check (char_length(trim(pix_cidade)) between 1 and 15),
  pix_banco     text check (pix_banco is null or char_length(trim(pix_banco)) between 1 and 40),
  updated_at    timestamptz not null default now()
);
alter table public.rifinha_config enable row level security;      -- sem políticas: nenhum acesso direto
revoke all on table public.rifinha_config from anon, authenticated;

-- ADM: ler a configuração atual (null se ainda não configurada)
create or replace function public.rifinha_config_obter()
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  return (select jsonb_build_object('tipo', pix_tipo, 'chave', pix_chave, 'recebedor', pix_recebedor, 'cidade', pix_cidade, 'banco', pix_banco)
          from public.rifinha_config where id = 1);
end;
$$;

-- ADM: salvar a configuração do Pix
create or replace function public.rifinha_config_salvar(p_tipo text, p_chave text, p_recebedor text, p_cidade text, p_banco text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  insert into public.rifinha_config (id, pix_tipo, pix_chave, pix_recebedor, pix_cidade, pix_banco, updated_at)
  values (1, p_tipo, trim(p_chave), trim(p_recebedor), trim(p_cidade), nullif(trim(coalesce(p_banco, '')), ''), now())
  on conflict (id) do update
    set pix_tipo = excluded.pix_tipo, pix_chave = excluded.pix_chave,
        pix_recebedor = excluded.pix_recebedor, pix_cidade = excluded.pix_cidade, pix_banco = excluded.pix_banco, updated_at = now();
  return true;
end;
$$;

-- Reserva: agora devolve também o Pix (só para quem reservou com sucesso)
create or replace function public.rifinha_reservar(p_numeros integer[], p_nome text, p_telefone text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_nome text := trim(coalesce(p_nome, ''));
  v_tel  text := public.br_phone(p_telefone);
  v_nums integer[];
  v_ocup integer[];
  v_ja   integer;
  v_pix  jsonb;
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
    select jsonb_build_object('tipo', pix_tipo, 'chave', pix_chave, 'recebedor', pix_recebedor, 'cidade', pix_cidade, 'banco', pix_banco)
      into v_pix from public.rifinha_config where id = 1;
    return jsonb_build_object('ok', true, 'numeros', to_jsonb(v_nums), 'pix', v_pix);
  exception when unique_violation then
    select coalesce(array_agg(numero::integer order by numero), '{}') into v_ocup
    from public.rifinha_numeros where numero = any(v_nums);
    return jsonb_build_object('ok', false, 'erro', 'numero_ocupado', 'ocupados', to_jsonb(v_ocup));
  end;
end;
$$;

revoke all on function public.rifinha_config_obter(), public.rifinha_config_salvar(text, text, text, text, text) from public, anon;
grant execute on function public.rifinha_config_obter(), public.rifinha_config_salvar(text, text, text, text, text) to authenticated;
