-- Restaura a proteção original da visão (a migration 037 a recriou sem security_invoker).
-- Com isso, quem consulta a visão direto obedece às regras de acesso das tabelas (visitante não lê nada).
-- Metas e relatórios continuam funcionando: as funções que leem a visão rodam como dono (security definer).
alter view public.v_sales_lines set (security_invoker = true);
