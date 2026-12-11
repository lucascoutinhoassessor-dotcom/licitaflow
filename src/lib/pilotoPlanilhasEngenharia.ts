import { estadoDe, type Estados } from './modulos'
import type { OrganizacaoComPapel } from '@/types/db'

/** Funcionalidade do master (Funcionalidades → Planilhas) que libera as planilhas de engenharia. */
export const RECURSO_PLANILHAS_ENGENHARIA = 'recurso-planilhas-engenharia'

type OrgContexto = Pick<OrganizacaoComPapel, 'id' | 'plano' | 'suspensa' | 'papel'>
type Contexto = {
  usuarioId?: string | null
  sessaoUsuarioId?: string | null
  carregando: boolean
  org?: OrgContexto | null
  organizacoes: readonly OrgContexto[]
  estados: Estados
}

/**
 * Estado das planilhas de engenharia para a organização atual: o master decide em Funcionalidades (oculto, em breve,
 * plano/cliente ou liberado). Org e papel vêm do servidor, ligados à sessão; consulta indisponível não libera.
 */
export function estadoPlanilhasEngenharia(ctx: Contexto): 'liberado' | 'em_breve' | 'oculto' {
  const { org, organizacoes, usuarioId, sessaoUsuarioId, estados } = ctx
  const membro = organizacoes.find((x) => x.id === org?.id)
  const sessaoOk = !!usuarioId && sessaoUsuarioId === usuarioId && !ctx.carregando
  const orgOk = !!org && !!membro && org.suspensa === false && membro.suspensa === false && org.papel === membro.papel && org.papel !== 'leitor'
  if (!sessaoOk || !orgOk || !estados) return 'oculto'
  if (estadoDe(estados, '/app/planilhas') === 'oculto') return 'oculto'
  const e = estados[RECURSO_PLANILHAS_ENGENHARIA]
  if (e === 'liberado') return 'liberado'
  if (e === 'em_breve') return 'em_breve'
  return 'oculto'
}

export const podeUsarPlanilhasEngenharia = (ctx: Contexto) => estadoPlanilhasEngenharia(ctx) === 'liberado'
