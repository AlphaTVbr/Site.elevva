-- Rifinha: WhatsApp que recebe o comprovante do Pix (editável no painel). Só é entregue a quem reserva com sucesso.
alter table public.rifinha_config
  add column if not exists contato_nome     text check (contato_nome is null or char_length(trim(contato_nome)) between 1 and 40),
  add column if not exists contato_whatsapp text check (contato_whatsapp is null or contato_whatsapp ~ '^55[0-9]{10,11}$');

-- ADM: a assinatura ganhou 2 campos opcionais; remove a antiga para não haver duas versões
drop function if exists public.rifinha_config_salvar(text, text, text, text, text);
create or replace function public.rifinha_config_salvar(
  p_tipo text, p_chave text, p_recebedor text, p_cidade text, p_banco text default null,
  p_contato_nome text default null, p_contato_whatsapp text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_zap text := nullif(regexp_replace(coalesce(p_contato_whatsapp, ''), '\D', '', 'g'), '');
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  insert into public.rifinha_config (id, pix_tipo, pix_chave, pix_recebedor, pix_cidade, pix_banco, contato_nome, contato_whatsapp, updated_at)
  values (1, p_tipo, trim(p_chave), trim(p_recebedor), trim(p_cidade), nullif(trim(coalesce(p_banco, '')), ''),
          nullif(trim(coalesce(p_contato_nome, '')), ''), v_zap, now())
  on conflict (id) do update
    set pix_tipo = excluded.pix_tipo, pix_chave = excluded.pix_chave, pix_recebedor = excluded.pix_recebedor,
        pix_cidade = excluded.pix_cidade, pix_banco = excluded.pix_banco,
        contato_nome = excluded.contato_nome, contato_whatsapp = excluded.contato_whatsapp, updated_at = now();
  return true;
end;
$$;

create or replace function public.rifinha_config_obter()
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  return (select jsonb_build_object('tipo', pix_tipo, 'chave', pix_chave, 'recebedor', pix_recebedor, 'cidade', pix_cidade,
                                    'banco', pix_banco, 'contato_nome', contato_nome, 'contato_whatsapp', contato_whatsapp)
          from public.rifinha_config where id = 1);
end;
$$;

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
    select jsonb_build_object('tipo', pix_tipo, 'chave', pix_chave, 'recebedor', pix_recebedor, 'cidade', pix_cidade,
                              'banco', pix_banco, 'contato_nome', contato_nome, 'contato_whatsapp', contato_whatsapp)
      into v_pix from public.rifinha_config where id = 1;
    return jsonb_build_object('ok', true, 'numeros', to_jsonb(v_nums), 'pix', v_pix);
  exception when unique_violation then
    select coalesce(array_agg(numero::integer order by numero), '{}') into v_ocup
    from public.rifinha_numeros where numero = any(v_nums);
    return jsonb_build_object('ok', false, 'erro', 'numero_ocupado', 'ocupados', to_jsonb(v_ocup));
  end;
end;
$$;

revoke all on function public.rifinha_config_salvar(text, text, text, text, text, text, text), public.rifinha_config_obter() from public, anon;
grant execute on function public.rifinha_config_salvar(text, text, text, text, text, text, text), public.rifinha_config_obter() to authenticated;
