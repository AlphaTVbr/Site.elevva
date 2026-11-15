-- =====================================================================
-- 08 · ENTREGA "A COMBINAR"
-- Usada enquanto o CEP de origem da loja não está configurado: o site não
-- sabe a distância, então não promete motoboy nem Sedex — combina no WhatsApp.
-- =====================================================================
alter type public.delivery_type add value if not exists 'a_combinar';
