-- Aplicar ~24 h depois do deploy de 15/11 (front novo já lê só as colunas públicas de settings).
-- Antes disso, quem estiver com a versão antiga do site aberta teria o catálogo quebrado.
-- 1) Visitante não lê origem (lat/lng/CEP), frete de teste e rotinas internas
revoke select on public.settings from anon;
grant select (id, nome_loja, whatsapp_loja, horario_comercial, max_parcelas, reserva_horas, raio_motoboy_km,
              conteudo, mensagem_contato, updated_at) on public.settings to anon;
