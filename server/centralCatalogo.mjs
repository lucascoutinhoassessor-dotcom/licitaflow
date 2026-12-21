import { clienteTurso } from './turso.js'
import { pesquisarCatalogo } from './pesquisa-oportunidades.js'
import { consultarOportunidadesWhatsApp } from './centralFiltrosCatalogo.mjs'
export { consultarOportunidadesWhatsApp, filtrosCatalogo } from './centralFiltrosCatalogo.mjs'

// O turno selado vincula a consulta ao participante, ao canal e à empresa.
export async function pesquisarCentralCatalogo({ interacao, chamar, fetcher, f, env = process.env, agora }) {
  const estados = await chamar('central_portais_catalogo', { p_interacao: interacao })
  if (!estados || Array.isArray(estados) || typeof estados !== 'object') throw Error('catalogo_acesso_indisponivel')
  const turso = clienteTurso(env, fetcher)
  if (!turso) throw Error('catalogo_indisponivel')
  return consultarOportunidadesWhatsApp(f, (filtros,pagina)=>pesquisarCatalogo({turso, filtros, estados, pagina}), agora)
}
