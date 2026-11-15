-- 15 · Status "aguardando atendimento": pedido do site esperando alguém assumir
alter type public.order_status add value if not exists 'aguardando_atendimento' before 'em_atendimento';
