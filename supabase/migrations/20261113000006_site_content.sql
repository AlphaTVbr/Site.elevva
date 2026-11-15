-- =====================================================================
-- 06 · CONTEÚDO EDITÁVEL DO SITE (textos, seções, selos, faixa, rodapé)
-- Editado pelo ADM em Painel › Conteúdo do site. Leitura pública (já coberta pela policy settings_read).
-- =====================================================================
alter table public.settings add column if not exists conteudo jsonb not null default '{}'::jsonb;

-- Auditoria de alterações de conteúdo
create or replace function public.audit_settings_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.conteudo is distinct from old.conteudo then
    perform log_action('alterar_conteudo', 'site', 'conteudo', null, null);
  end if;
  if (new.whatsapp_loja, new.origem_cep, new.raio_motoboy_km, new.reserva_horas, new.max_parcelas)
     is distinct from (old.whatsapp_loja, old.origem_cep, old.raio_motoboy_km, old.reserva_horas, old.max_parcelas) then
    perform log_action('alterar_configuracoes', 'site', 'settings',
      jsonb_build_object('whatsapp_loja', old.whatsapp_loja, 'origem_cep', old.origem_cep, 'raio', old.raio_motoboy_km, 'reserva_horas', old.reserva_horas, 'max_parcelas', old.max_parcelas),
      jsonb_build_object('whatsapp_loja', new.whatsapp_loja, 'origem_cep', new.origem_cep, 'raio', new.raio_motoboy_km, 'reserva_horas', new.reserva_horas, 'max_parcelas', new.max_parcelas));
  end if;
  return new;
end $$;
create trigger audit_settings before update on public.settings
for each row execute function public.audit_settings_change();

-- Imagens do site (banner/hero) no mesmo bucket público, pasta "site/"
