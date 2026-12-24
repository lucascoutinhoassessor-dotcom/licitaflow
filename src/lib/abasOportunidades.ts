import type { Estados } from './modulos'
import { estadoPortal } from './portaisVisibilidade'
import { estadoRecurso } from './recursos'

export const ROTA_OPORTUNIDADES = '/app/oportunidades'
export const CHAVE_ABA = 'lf-oportunidades-aba'
export const ABAS_OPORTUNIDADES = [
  ['abertas', 'Editais', null],
  ['desertas', 'Itens sem vencedor', 'recurso-sem-vencedor'],
  ['iminencia', 'Sem propostas', 'recurso-sem-propostas'],
  ['atas', 'Atas de registro de preço', 'recurso-atas-registro-preco'],
  ['localizar', 'Localizar edital', 'recurso-localizar-edital'],
] as const
export type AbaOportunidades = typeof ABAS_OPORTUNIDADES[number][0]

function abaValida(valor: string | null): AbaOportunidades {
  return ABAS_OPORTUNIDADES.find(([id]) => id === valor)?.[0] ?? 'abertas'
}

export function abaOportunidadesDaUrl(parametros: URLSearchParams): AbaOportunidades {
  if (parametros.has('aba')) return abaValida(parametros.get('aba'))
  if (parametros.get('publicadas') === 'hoje') return 'abertas'
  try { return abaValida(sessionStorage.getItem(CHAVE_ABA)) } catch { return 'abertas' }
}

export function abasOportunidadesLiberadas(estados: Estados) {
  return ABAS_OPORTUNIDADES.filter(([id, , recurso]) =>
    (!recurso || estadoRecurso(estados, recurso) === 'liberado') &&
    (id !== 'iminencia' || estadoPortal(estados, 'pcp') === 'liberado')
  )
}

export function parametrosDaAba(parametros: URLSearchParams, aba: AbaOportunidades) {
  const novos = new URLSearchParams(parametros)
  novos.set('aba', aba)
  return novos
}
