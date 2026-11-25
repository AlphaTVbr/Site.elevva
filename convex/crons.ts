/** Rotinas automáticas (substituem o pg_cron da v1). */
import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
// Rifinha: reservas de 5 min vencidas liberam os números (a reserva também confere na hora)
crons.interval('rifinha-expirar', { minutes: 1 }, internal.rifinha.expirar, {})
export default crons
