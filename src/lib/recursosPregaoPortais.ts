import { PORTAIS, type Portal } from './pregaoAoVivo'
import type { RecursoCatalogo } from './recursos'

export function idRecursoPortalPregao(portal: Portal): `recurso-pav-portal-${Portal}` {
  return `recurso-pav-portal-${portal}`
}

/** O recurso pai continua obrigatório. Estes controles não mudam o limite de salas do plano. */
export const RECURSOS_PREGAO_PORTAIS: RecursoCatalogo[] = (Object.keys(PORTAIS) as Portal[])
  .filter((portal) => PORTAIS[portal].disponivel)
  .map((portal) => ({
    id: idRecursoPortalPregao(portal),
    tela: 'Pregão ao Vivo · Portais',
    rotulo: PORTAIS[portal].nome,
    descricao: PORTAIS[portal].lances
      ? 'Acompanhamento e máquina de lances neste portal. Exige acesso ao Pregão ao Vivo; não altera o limite de salas.'
      : 'Acompanhamento neste portal, sem lances automáticos. Exige acesso ao Pregão ao Vivo.',
    padrao: 'liberado',
  }))
