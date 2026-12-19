import { emCache } from './protecao.js'
import { controleCanonico, modalidadeOficial } from './modalidades-homologacoes.js'
import { fetchPncpResiliente } from './pncpHost.js'

export const MAX_COMPRAS_PARTICIPACOES = 24
export const RECURSO_PARTICIPACOES = 'recurso-analise-participacoes-empresa'
const DADOS = 'https://dadosabertos.compras.gov.br/modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id'
const PNCP = 'https://pncp.gov.br/api/consulta/v1/orgaos'
const MODALIDADES_COMPETITIVAS = new Set([2, 3, 4, 5, 6, 7])

function classificarCompra(modalidade, modo, situacao) {
  const mod = modalidadeOficial(modalidade)
  if (!mod || [2, 3, 4].includes(Number(situacao))) return null
  if (mod === 8) {
    if (String(modo) === '4') return 'competitiva'
    if (String(modo) === '5') return 'direta'
    return null
  }
  if (mod === 9) return 'direta'
  if (MODALIDADES_COMPETITIVAS.has(mod)) return 'competitiva'
  // Exclui leilões, credenciamentos e instrumentos auxiliares do número de compras disputadas.
  return 'outra'
}

export function classificarDadosDaCompra(respostas, controle) {
  const alvo = controleCanonico(controle)
  if (!alvo || !Array.isArray(respostas)) return null
  const iguais = respostas.filter(r => controleCanonico(r?.numeroControlePNCP ?? r?.numeroControlePNCPCompra) === alvo)
  if (!iguais.length) return null
  const tipos = new Set(iguais.map(r => classificarCompra(r.modalidadeIdPncp ?? r.modalidadeId, r.modoDisputaIdPncp ?? r.modoDisputaId, r.situacaoCompraIdPncp ?? r.situacaoCompraId)))
  return tipos.size === 1 ? [...tipos][0] : null
}

async function consultarCompra(controle, prazo, fetcher) {
  try {
    return await emCache('participacao-modalidade-conferida', controle, 60 * 60_000, async () => {
      async function consultar(url) {
        const ms = Math.min(5000, prazo - Date.now())
        if (ms <= 0) return null
        try {
          const r = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-analise' }, signal: AbortSignal.timeout(ms) })
          return r.ok ? await r.json() : null
        } catch { return null }
      }
      const [cnpj, , par] = controle.split('-')
      const [seq, ano] = par.split('/')
      const qs = new URLSearchParams({ tipo: 'numeroControlePNCPCompra', codigo: `${cnpj}-1-${seq.padStart(6, '0')}/${ano}` })
      const resultado = (await consultar(`${DADOS}?${qs}`))?.resultado
      const iguais = Array.isArray(resultado) ? resultado.filter(r => controleCanonico(r?.numeroControlePNCP ?? r?.numeroControlePNCPCompra) === controle) : []
      // Resultado divergente não vira certeza por fallback; ausência permite consulta na ficha do PNCP.
      const resposta = iguais.length ? iguais : [await consultar(`${PNCP}/${cnpj}/compras/${ano}/${seq}`)]
      const tipo = classificarDadosDaCompra(resposta, controle)
      if (!tipo) throw new Error('Classificação não confirmada')
      return tipo
    }, 1000)
  } catch { return null }
}

/** Recebe somente homologações oficiais, válidas no período, já comprovadas por CNPJ exato. */
export async function participacoesIdentificadas(homologacoes, { resultadosParciais = false, prazo = Date.now() + 18_000, fetcher = fetchPncpResiliente } = {}) {
  const controles = [...new Set(homologacoes.map(r => controleCanonico(r.controle)).filter(Boolean))]
  const amostra = controles.slice(0, MAX_COMPRAS_PARTICIPACOES)
  let competitivas = 0, diretasSemDisputa = 0, outrasModalidades = 0, naoClassificadas = 0, consultadas = 0
  for (let i = 0; i < amostra.length && Date.now() < prazo; i += 6) {
    for (const tipo of await Promise.all(amostra.slice(i, i + 6).map(c => consultarCompra(c, prazo, fetcher)))) {
      consultadas++
      if (tipo === 'competitiva') competitivas++
      else if (tipo === 'direta') diretasSemDisputa++
      else if (tipo === 'outra') outrasModalidades++
      else naoClassificadas++
    }
  }
  return {
    competitivas, diretasSemDisputa, outrasModalidades, naoClassificadas, consultadas,
    homologacoesIdentificadas: controles.length, resultadosParciais,
  }
}
