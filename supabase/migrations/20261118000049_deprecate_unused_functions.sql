-- Limpeza: duas funções sem nenhum uso são marcadas como descontinuadas (renomeadas). NADA é apagado.
-- Evidência: sem referência no código do site, nas Edge Functions, em outras funções, triggers, policies, cron e views.
-- Reversível a qualquer momento: supabase/rollbacks/20261118000049_deprecate_unused_functions.down.sql
-- Só depois de um período sem problemas (sugestão: 30 dias) vale apagar de vez (DROP FUNCTION), com nova migration.
alter function public.center_assignee(uuid) rename to center_assignee_deprecated_20261118;
alter function public.motivo_label(text)    rename to motivo_label_deprecated_20261118;
