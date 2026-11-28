/** Rotinas automáticas (substituem o pg_cron da v1). Horários em UTC (São Paulo = UTC−3). */
import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
// Rifinha: reservas de 5 min vencidas liberam os números (a reserva também confere na hora)
crons.interval('rifinha-expirar', { minutes: 1 }, internal.rifinha.expirar, {})
// Pedidos: lembrete de pedido sem dono, aviso de reserva vencendo e expiração (estoque volta)
crons.interval('pedidos-reservas', { minutes: 1 }, internal.rotinas.reservas, {})
// Avisos push: reserva caso algum envio imediato tenha falhado
crons.interval('avisos-enviar', { minutes: 1 }, internal.avisos.enviar, {})
// Resumo do dia (confere de hora em hora; envia uma vez a partir do horário configurado)
crons.hourly('resumo-diario', { minuteUTC: 5 }, internal.rotinas.resumoDiario, {})
// Fotos da v1: tenta copiar do Supabase de hora em hora até trazer todas (não faz nada depois de copiadas)
crons.hourly('fotos-supabase', { minuteUTC: 17 }, internal.migracao.copiarFotos, {})
// Limpeza de registros antigos (03:30 em São Paulo)
crons.daily('limpeza', { hourUTC: 6, minuteUTC: 30 }, internal.rotinas.limpeza, {})
// Área IA: apaga os prints enviados ao chat há mais de 1 dia (dados de clientes)
crons.hourly('ia-anexos', { minuteUTC: 41 }, internal.ia.limparAnexos, {})
export default crons
