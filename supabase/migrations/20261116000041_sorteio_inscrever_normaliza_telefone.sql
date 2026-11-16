-- Lista misteriosa (QA): o mesmo telefone digitado com +55 ou 0 na frente entrava como cadastro novo.
-- Agora o número é normalizado com br_phone() (tira 55/0, como no resto da loja) antes de validar e gravar.
-- Mesmo retorno ({ok} / {ok:false, erro}) e mesmas permissões; só muda a normalização.
create or replace function public.sorteio_inscrever(p_nome text, p_telefone text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_tel text;
  v_nome text;
begin
  v_nome := trim(coalesce(p_nome, ''));
  v_tel := public.br_phone(p_telefone);

  if char_length(v_nome) < 2 or char_length(v_nome) > 100 then
    return jsonb_build_object('ok', false, 'erro', 'nome_invalido');
  end if;

  if char_length(v_tel) < 10 or char_length(v_tel) > 11 then
    return jsonb_build_object('ok', false, 'erro', 'telefone_invalido');
  end if;

  insert into public.sorteio_participantes (nome, telefone)
  values (v_nome, v_tel);

  return jsonb_build_object('ok', true);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'erro', 'ja_cadastrado');
end;
$function$;
