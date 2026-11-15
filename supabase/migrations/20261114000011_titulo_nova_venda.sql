-- =====================================================================
-- 11 · TÍTULO DO PUSH: "Nova venda" (em vez de "Venda nova")
-- =====================================================================
do $$
declare def text;
begin
  def := pg_get_functiondef('public.create_order(jsonb)'::regprocedure);
  def := replace(def, 'Venda nova #', 'Nova venda #');
  execute def;
end $$;
