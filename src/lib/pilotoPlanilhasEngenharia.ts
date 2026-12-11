import { estadoDe, type Estados } from './modulos'
import type { OrganizacaoComPapel } from '@/types/db'

export const ORG_PILOTO_PLANILHAS = 'caec5ad6-4acf-4d9f-be48-54a394ae57b2'

type PilotoOrg = Pick<OrganizacaoComPapel, 'id' | 'plano' | 'suspensa' | 'papel'>
type Contexto = {
  usuarioId?: string | null
  sessaoUsuarioId?: string | null
  carregando: boolean
  org?: PilotoOrg | null
  organizacoes: readonly PilotoOrg[]
  estados: Estados
}

/** Cerca temporária do piloto local. Uma liberação global ou de plano não remove esta restrição. */
export function podeUsarPilotoPlanilhas(ctx: Contexto) {
  const { org, organizacoes, usuarioId, sessaoUsuarioId, estados } = ctx
  const membro = organizacoes.find((x) => x.id === ORG_PILOTO_PLANILHAS)
  const autorizado = (o?: PilotoOrg | null) =>
    o?.id === ORG_PILOTO_PLANILHAS && o.plano === 'interno_equipe' && o.suspensa === false &&
    (o.papel === 'owner' || o.papel === 'admin' || o.papel === 'membro')

  // Org e papel vêm da resposta do servidor vinculada à sessão, nunca da URL
  // ou da seleção em localStorage. Consulta indisponível não habilita o piloto.
  return !!usuarioId && sessaoUsuarioId === usuarioId && !ctx.carregando &&
    autorizado(org) && autorizado(membro) && org?.papel === membro?.papel &&
    !!estados && estadoDe(estados, '/app/agentes/cotador') === 'liberado'
}
