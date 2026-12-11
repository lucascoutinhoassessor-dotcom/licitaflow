// Vincula cada homologação somente à contratação oficial do mesmo controle PNCP.
import { emCache } from './protecao.js'

export const TAM_PAGINA_MODALIDADES = 16
const FONTE = 'https://dadosabertos.compras.gov.br/modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id'
export function controleCanonico(valor) {
  const m = typeof valor === 'string' && /^(\d{14})-1-(\d{1,9})\/(\d{4})$/.exec(valor)
  return m && Number(m[2]) > 0 ? `${m[1]}-1-${Number(m[2])}/${m[3]}` : null
}
export function modalidadeOficial(valor) {
  if (typeof valor !== 'string' && typeof valor !== 'number') return null
  if (!/^\d{1,2}$/.test(String(valor).trim())) return null
  const n = Number(valor)
  return n >= 1 && n <= 13 ? n : null
}

export function modalidadeDaCompra(respostas, controle) {
  const alvo = controleCanonico(controle)
  if (!alvo || !Array.isArray(respostas)) return null
  const iguais = respostas.filter(x => controleCanonico(x?.numeroControlePNCP) === alvo)
  const modos = new Set(iguais.map(x => modalidadeOficial(x.modalidadeIdPncp)))
  return modos.size === 1 ? [...modos][0] : null
}

export async function consultarModalidade(controle, limite, fetcher = fetch) {
  const chave = controleCanonico(controle)
  if (!chave) return null
  try {
    return await emCache('homologacao-modalidade-por-controle', chave, 60 * 60_000, async () => {
      const ms = Math.min(17000, limite - Date.now())
      if (ms <= 0) throw Error('Tempo esgotado')
      const qs = new URLSearchParams({ tipo: 'numeroControlePNCPCompra', codigo: chave.replace(/-1-(\d+)\//, (_, n) => `-1-${n.padStart(6, '0')}/`) })
      const r = await fetcher(`${FONTE}?${qs}`, { headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-analise' }, signal: AbortSignal.timeout(ms) })
      if (!r.ok) throw Error('Fonte indisponível')
      const payload = await r.json()
      const modo = modalidadeDaCompra(payload?.resultado, controle)
      if (modo == null) throw Error('Modalidade não confirmada')
      return modo
    }, 2000)
  } catch { return null }
}

export async function modalidadesDaPagina(homologacoes, pagina, fetcher = fetch) {
  const inicio = (pagina - 1) * TAM_PAGINA_MODALIDADES
  const compras = homologacoes.slice(inicio, inicio + TAM_PAGINA_MODALIDADES)
  const limite = Date.now() + 20000
  const data = []
  for (let i = 0; i < compras.length; i += 4) {
    data.push(...await Promise.all(compras.slice(i, i + 4).map(async ({ controle }) => ({
      controle, modalidade: await consultarModalidade(controle, limite, fetcher),
    }))))
  }
  return { pagina, totalPaginas: Math.max(1, Math.ceil(homologacoes.length / TAM_PAGINA_MODALIDADES)), data }
}


/** Uma análise restrita nunca entrega compras sem modalidade confirmada.
 * A resolução exata é limitada; cobertura não concluída nunca vira zero conhecido.
 */
export async function filtrarResultadosPorModalidade(todos, permitidas, { resolver = consultarModalidade, prazo = Date.now() + 8500 } = {}) {
  if (permitidas.length === 13 || !permitidas.length) return { linhas: permitidas.length ? todos : [], parcial: false, porControle: new Map() }
  const controles = new Map(), desconhecidos = []
  for (const r of todos) {
    if (r.dataCancelamentoPncp || Number(r.situacaoCompraItemResultadoId) === 2 || Number(r.ordemClassificacaoSrp) > 1) continue
    const codigos = new Set([r.idContratacaoPNCP, r.numeroControlePNCPCompra].map(controleCanonico).filter(Boolean))
    const controle = codigos.size === 1 ? [...codigos][0] : null
    if (!controle) { desconhecidos.push(r); continue }
    const grupo = controles.get(controle) ?? { linhas: [], modos: new Set() }
    grupo.linhas.push(r)
    const modo = modalidadeOficial(r.modalidadeIdPncp)
    if (modo != null) grupo.modos.add(modo)
    controles.set(controle, grupo)
  }
  const pendentes = [...controles].filter(([, grupo]) => grupo.modos.size !== 1)
  const confirmadas = new Map()
  for (let i = 0; i < Math.min(16, pendentes.length) && Date.now() < prazo; i += 4) {
    await Promise.all(pendentes.slice(i, Math.min(i + 4, 16)).map(async ([controle]) => {
      confirmadas.set(controle, modalidadeOficial(await resolver(controle, prazo)))
    }))
  }
  const linhas = [], porControle = new Map()
  let parcial = desconhecidos.length > 0
  for (const [controle, grupo] of controles) {
    const modo = grupo.modos.size === 1 ? [...grupo.modos][0] : confirmadas.get(controle)
    if (modo == null) { parcial = true; continue }
    if (!permitidas.includes(modo)) continue
    linhas.push(...grupo.linhas)
    porControle.set(controle, modo)
  }
  return { linhas, parcial, porControle }
}
