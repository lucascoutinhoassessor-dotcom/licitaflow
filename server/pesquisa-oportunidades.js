import { emCache } from './protecao.js'
import { buscarTurso } from './turso.js'
import { filtrarPortaisDaBusca } from './portais-oportunidades.js'

// Núcleo comum da listagem web e da consultora. Os chamadores autenticam
// separadamente; o cache só recebe filtros após aplicar direitos de portais.
export function pesquisarCatalogo({ turso, filtros, estados, pagina = 1 }) {
  const efetivos = filtrarPortaisDaBusca(filtros, estados)
  if (!efetivos.portais.length) return Promise.resolve({
    data: [], totalRegistros: 0, totalPaginas: 0, orgaos: [],
    catalogo: { carga_inicial_concluida: true }, detalhesPendentes: 0,
  })
  const chave = JSON.stringify([efetivos, pagina])
  const consulta = emCache('turso-busca', chave, 60_000, () => buscarTurso(turso, efetivos, pagina), 500)
  consulta.catch(() => undefined)
  return consulta
}
