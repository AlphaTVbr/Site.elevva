-- A exceção "carrinho mudou depois da cotação" vale só para a cotação de pacote fixo do Novo pedido do ADM
-- (o frete não depende dos produtos). Cotações do painel feitas com os produtos voltam a exigir o mesmo carrinho.
do $$
declare
  def text := pg_get_functiondef('public.create_order(jsonb)'::regprocedure);
  alvo text := $a$elsif coalesce(q.resultado ->> 'modalidade', '') <> 'opcoes' and q.itens_chave <> cart_key(v_items) then$a$;
  novo text := $b$elsif coalesce(q.resultado ->> 'pacote_fixo', 'false') <> 'true' and q.itens_chave <> cart_key(v_items) then$b$;
begin
  if position(novo in def) > 0 then return; end if;
  if position(alvo in def) = 0 then raise exception 'Trecho esperado não encontrado: não alterei nada'; end if;
  execute replace(def, alvo, novo);
end $$;
