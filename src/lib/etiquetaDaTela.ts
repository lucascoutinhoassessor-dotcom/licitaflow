import { idModulo } from './modulos'
import { recursoDaRota } from './recursosIndividuais'

/** Onde procurar a etiqueta da tela, em ordem de precedência. Só rótulo: não decide acesso. */
export function idsEtiquetaDaTela(pathname: string): string[] {
  const recurso = recursoDaRota(pathname), modulo = idModulo(pathname)
  // O Jurídico é aberto pelo menu (peça ou módulo) e pelo cartão da Central: a etiqueta de qualquer um vale na tela.
  if (modulo === 'juridico') return [...(recurso ? [recurso] : []), 'recurso-agente-juridico', 'juridico']
  // A etiqueta do módulo Agentes de IA é da Central, não de cada assistente (mesma regra dos cartões).
  const id = recurso ?? modulo
  return id ? [id] : []
}
