export { default } from '../server/oportunidades.js'
// A rodada da coleta leva até ~50 s (o PNCP demora de 15 a 40 s por página); o pg_net espera 60 s.
export const maxDuration = 60
