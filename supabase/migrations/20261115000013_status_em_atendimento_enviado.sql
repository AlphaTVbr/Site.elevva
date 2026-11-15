-- 13 · Status novos: "em atendimento" (pedido do site já atribuído) e "enviado" (Sedex liberado)
alter type public.order_status add value if not exists 'em_atendimento' before 'aguardando_pagamento';
alter type public.order_status add value if not exists 'enviado' after 'em_entrega';
