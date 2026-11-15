-- Novo pedido do ADM: o valor recebido não pode ser menor que o frete.
-- (O desconto vale só para os produtos; o frete Sedex/Jadlog é sempre cobrado inteiro.)
do $$
declare
  def text := pg_get_functiondef('public.registrar_pedido_painel(jsonb,numeric,pay_method,numeric,text)'::regprocedure);
  alvo text := E'  select * into o from orders where id = (r->>''id'')::uuid;\n';
  novo text := alvo || E'  if p_valor is null or p_valor <= 0 then raise exception ''Informe o valor recebido.''; end if;\n'
                    || E'  if p_valor < coalesce(o.frete_sedex_valor, 0) then\n'
                    || E'    raise exception ''O valor recebido (R$ %) não pode ser menor que o frete (R$ %).'', p_valor, o.frete_sedex_valor;\n'
                    || E'  end if;\n';
begin
  if position('não pode ser menor que o frete' in def) > 0 then return; end if;     -- já aplicada
  if position(alvo in def) = 0 then raise exception 'Trecho esperado não encontrado: não alterei nada'; end if;
  execute replace(def, alvo, novo);
end $$;
