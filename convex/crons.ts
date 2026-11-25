import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
// Rifinha: reservas que passaram dos 5 min sem pagamento liberam os números (a reserva também confere na hora)
crons.interval('rifinha-expirar', { minutes: 1 }, internal.rifinha.expirar, {})
export default crons
