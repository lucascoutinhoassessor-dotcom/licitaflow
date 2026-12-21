import { createHash } from 'node:crypto'
import { emCache, excedeuLimite, guardarNoNavegador, usuarioLogado } from './protecao.js'
import { cnpjBloqueado } from './bloqueio.js'
import { comPropostas, propostasGuardadas } from './propostas-portal.js'
// Histórico de preços sob demanda: compras homologadas de um material (PDM) ou serviço do catálogo federal,
// direto do Painel de Preços (dados abertos do Compras.gov.br). Nada é guardado no banco.

const BASE = 'https://dadosabertos.compras.gov.br/modulo-pesquisa-preco'
const MAX_PAGINAS = 4 // até 2.000 compras por consulta
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))
const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d))

const arred = (v) => Math.round(v * 100) / 100
function estatisticas(valores) {
  const v = [...valores].sort((a, b) => a - b)
  if (!v.length) return null
  const meio = Math.floor(v.length / 2)
  return { n: v.length, minimo: arred(v[0]), maximo: arred(v[v.length - 1]), media: arred(v.reduce((s, x) => s + x, 0) / v.length), mediana: arred(v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2) }
}

/** Uma compra do Painel de Preços no formato usado pelo LicitaForce. */
/**
 * Código da compra (UASG + modalidade + número + ano, 17 dígitos). A fonte manda `idCompra` como número JSON,
 * que passa do limite de precisão do JavaScript (98052305900062026 vira ...2030); por isso vale o texto de
 * `idCompraItem` (código da compra + 5 dígitos do item).
 */
export function idCompraDe(c) {
  const item = String(c.idCompraItem ?? '')
  if (/^\d{20,25}$/.test(item)) return item.slice(0, -5)
  return c.idCompra == null ? '' : String(c.idCompra)
}

export function linhaDeCompra(c) {
  const oculto = cnpjBloqueado(c.niFornecedor)
  return {
    data: c.dataResultado ?? c.dataCompra ?? null, preco: Number(c.precoUnitario), quantidade: Number(c.quantidade) || null,
    unidade: (c.siglaUnidadeFornecimento ?? c.siglaUnidadeMedida ?? c.nomeUnidadeFornecimento ?? c.nomeUnidadeMedida ?? 'UN').toString().trim().toUpperCase() || 'UN',
    descricao: c.descricaoItem ?? '', fornecedor: oculto ? null : c.nomeFornecedor ?? null, cnpj: oculto ? null : c.niFornecedor ?? null, marca: c.marca && c.marca !== 'null' ? c.marca : null,
    orgao: c.nomeOrgao ?? c.nomeUasg ?? null, unidadeCompradora: c.nomeUasg ?? null, uasg: c.codigoUasg ?? null, uf: c.estado ?? null, municipio: c.municipio ?? null, modalidade: c.modalidade ?? null, idCompra: idCompraDe(c),
    numeroItem: Number(c.numeroItemCompra) || null, objeto: c.objetoCompra ?? null, detalhe: c.descricaoDetalhadaItem ?? null, dataCompra: c.dataCompra ?? null,
    // Conteúdo da embalagem (ex.: bobina com 5000 unidades, ampola de 10 mL): compara só embalagens iguais.
    capacidade: Number(c.capacidadeUnidadeFornecimento) > 0 ? Number(c.capacidadeUnidadeFornecimento) : null, medida: c.siglaUnidadeMedida ?? null,
    codigoItem: Number(c.codigoItemCatalogo) || null, codigoPdm: Number(c.codigoPdm) || null, nomePdm: c.nomePdm ?? null,
  }
}
export const precoValido = (l) => Number.isFinite(l.preco) && l.preco > 0 && l.preco < 1e9

/** Estatísticas de preço unitário por unidade de fornecimento. */
export function precosPorUnidade(linhas) {
  const porUnidade = new Map()
  for (const l of linhas) porUnidade.set(l.unidade, [...(porUnidade.get(l.unidade) ?? []), l])
  return [...porUnidade.entries()].map(([unidade, ls]) => ({ unidade, ...estatisticas(ls.map((l) => l.preco)) })).sort((a, b) => b.n - a.n)
}

/** Agrupa as compras por unidade de fornecimento e calcula as estatísticas de preço unitário. */
export function resumirPrecos(compras) {
  return resumirLinhas(compras.map(linhaDeCompra).filter(precoValido))
}

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return v !== '' && v != null && Number.isFinite(n) ? n : null }

/** Filtros do histórico que valem sobre as compras já consultadas (a fonte só filtra por UF e período). */
export function lerFiltrosPreco(q = {}) {
  const lista = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 30)
  const texto = (v) => String(v ?? '').slice(0, 80).trim()
  return {
    modalidades: lista(q.mod).map(Number).filter((m) => Number.isInteger(m) && m >= 0 && m < 100),
    unidades: lista(q.un).map((u) => u.toUpperCase().slice(0, 30)),
    municipio: texto(q.mun), orgao: texto(q.org), fornecedor: texto(q.forn), marca: texto(q.marca),
    precoMin: numero(q.pmin), precoMax: numero(q.pmax), qtdMin: numero(q.qmin), comMarca: q.commarca === '1',
  }
}
export const temFiltroPreco = (f) => !!(f.modalidades.length || f.unidades.length || f.municipio || f.orgao || f.fornecedor || f.marca || f.precoMin != null || f.precoMax != null || f.qtdMin != null || f.comMarca)

export function filtrarLinhas(linhas, f) {
  const contem = (valor, termo) => !termo || semAcento(valor).includes(semAcento(termo))
  return linhas.filter((l) =>
    (!f.modalidades.length || f.modalidades.includes(Number(l.modalidade))) &&
    (!f.unidades.length || f.unidades.includes(l.unidade)) &&
    (!f.municipio || semAcento(l.municipio) === semAcento(f.municipio)) &&
    contem(`${l.orgao ?? ''} ${l.unidadeCompradora ?? ''} ${l.uasg ?? ''}`, f.orgao) &&
    contem(`${l.fornecedor ?? ''} ${l.cnpj ?? ''}`, f.fornecedor) &&
    contem(l.marca, f.marca) && (!f.comMarca || !!l.marca) &&
    (f.precoMin == null || l.preco >= f.precoMin) && (f.precoMax == null || l.preco <= f.precoMax) &&
    (f.qtdMin == null || (l.quantidade ?? 0) >= f.qtdMin))
}

/** Valores que existem nas compras consultadas, com a quantidade de cada, para os chips dos filtros. */
export function opcoesFiltro(linhas) {
  const contar = (chave) => {
    const m = new Map()
    for (const l of linhas) { const v = l[chave]; if (v != null && v !== '') m.set(v, (m.get(v) ?? 0) + 1) }
    return [...m.entries()].map(([valor, n]) => ({ valor, n })).sort((a, b) => b.n - a.n)
  }
  return { modalidades: contar('modalidade'), unidades: contar('unidade').slice(0, 20), municipios: contar('municipio').slice(0, 40) }
}

export function resumirLinhas(linhas, inicio = 0) {
  const unidades = precosPorUnidade(linhas)
  const marcas = {}
  for (const l of linhas) if (l.marca) marcas[l.marca.toUpperCase()] = (marcas[l.marca.toUpperCase()] ?? 0) + 1
  return {
    total: linhas.length,
    unidades,
    marcas: Object.entries(marcas).map(([marca, n]) => ({ marca, n })).sort((a, b) => b.n - a.n).slice(0, 12),
    compras: [...linhas].sort((a, b) => String(b.data).localeCompare(String(a.data))).slice(inicio, inicio + 300),
  }
}

/** Família do catálogo (PDM) mais comum nas compras: dá nome ao item quando a busca foi pelo código exato. */
export function pdmDasCompras(linhas) {
  const m = new Map()
  for (const l of linhas) if (l.codigoPdm) m.set(l.codigoPdm, { codigo: l.codigoPdm, nome: l.nomePdm ?? '', n: (m.get(l.codigoPdm)?.n ?? 0) + 1 })
  return [...m.values()].sort((a, b) => b.n - a.n)[0] ?? null
}

/**
 * Compras de um item no Painel de Preços. Material: por família (PDM) ou, com `exato`, pelo código do item (CATMAT),
 * que é o que o edital informa no PNCP. Serviço: sempre pelo código do item (CATSER).
 */
export function urlCompras(tipo, codigo, filtros = {}, pagina = 1) {
  const caminho = tipo === 'M' ? '1_consultarMaterial' : '3_consultarServico'
  const p = new URLSearchParams({ pagina: String(pagina), tamanhoPagina: '500' })
  if (tipo === 'M') { p.set('tipo', filtros.exato ? 'codigoItemCatalogo' : 'codigoPdm'); p.set('codigo', String(codigo)) } else p.set('codigoItemCatalogo', String(codigo))
  if (filtros.uf) p.set('estado', filtros.uf)
  if (filtros.de) p.set('dataCompraInicio', filtros.de)
  if (filtros.ate) p.set('dataCompraFim', filtros.ate)
  return `${BASE}/${caminho}?${p}`
}

export async function buscarCompras(tipo, codigo, filtros, opcoes = fetch) {
  const { fetcher: consultar = fetch, signal } = typeof opcoes === 'function' ? { fetcher: opcoes } : opcoes
  const vistas = new Set()
  let repetidas = 0, esperado = null
  const todas = []
  let paginas = 1
  for (let pagina = 1; pagina <= Math.min(paginas, MAX_PAGINAS); pagina++) {
    const prazo = AbortSignal.timeout(25000)
    const r = await consultar(urlCompras(tipo, codigo, filtros, pagina), { headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-precos' }, signal: signal ? AbortSignal.any([signal, prazo]) : prazo })
    // A fonte responde 404 quando o item não tem compras no período: é resultado vazio, não falha.
    if (r.status === 404 && pagina === 1) return { todas: [], incompleto: false }
    if (!r.ok) throw Object.assign(new Error('A consulta de preços não respondeu. Tente novamente em instantes.'), { status: 502 })
    const j = await r.json()
    if (!Array.isArray(j.resultado)) throw Object.assign(new Error('A consulta de preços respondeu em formato inesperado.'), { status: 502 })
    if (!Number.isInteger(j.totalPaginas) || j.totalPaginas < 0 ||
        (j.totalRegistros > 0 && !j.resultado.length) || (j.totalPaginas === 0 && j.resultado.length)) {
      throw Object.assign(new Error('Paginação de preços inconsistente. Tente novamente.'), { status:502 })
    }
    if (pagina === 1) esperado = j.totalRegistros
    for (const item of j.resultado) {
      // Deduplicar só cópias idênticas, preservando vencedores e propostas distintos.
      const chave = JSON.stringify(item)
      if (vistas.has(chave)) { repetidas++; continue }
      vistas.add(chave)
      todas.push(item)
    }
    paginas = j.totalPaginas
  }
  return { todas, incompleto: paginas > MAX_PAGINAS || repetidas > 0 || (esperado != null && esperado !== todas.length) }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' })
  const env = process.env
  const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
  const token = req.headers.authorization
  if (!base || !anon) return res.status(503).json({ error: 'Configuração Supabase ausente no servidor' })
  if (!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({ error: 'Entre na sua conta' })
  const q = req.query ?? {}
  const tipo = q.tipo, codigo = Number(q.codigo), uf = q.uf ?? '', de = q.de ?? '', ate = q.ate ?? '', exato = tipo === 'M' && q.exato === '1'
  if (!['M', 'S'].includes(tipo) || !Number.isInteger(codigo) || codigo <= 0) return res.status(400).json({ error: 'Escolha um material ou serviço do catálogo.' })
  if (uf && !UFS.has(uf)) return res.status(400).json({ error: 'UF inválida.' })
  if ((de && !dataValida(de)) || (ate && !dataValida(ate)) || (de && ate && de > ate)) return res.status(400).json({ error: 'Período inválido.' })
  try {
    const usuario = await usuarioLogado(base, anon, token)
    if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
    if (excedeuLimite('precos', usuario)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde um minuto e tente de novo.' })
    // A fonte é consultada uma vez por item, UF e período; os demais filtros valem sobre as compras guardadas,
    // e o resumo (mediana, marcas) é refeito só com as compras que passaram no filtro.
    const base10 = await emCache('precos', `${tipo}|${codigo}|${exato ? 'x' : ''}|${uf}|${de}|${ate}`, 10 * 60_000, async () => {
      const { todas, incompleto } = await buscarCompras(tipo, codigo, { uf, de, ate, exato })
      const linhas = todas.map(linhaDeCompra).filter(precoValido).sort((a, b) => String(b.data).localeCompare(String(a.data)))
      return { versao:createHash('sha256').update(JSON.stringify(linhas)).digest('hex'), consultadoEm:new Date().toISOString(), incompleto, linhas, opcoes: opcoesFiltro(linhas), pdm: pdmDasCompras(linhas) }
    })
    const filtros = lerFiltrosPreco(q)
    const filtradas = temFiltroPreco(filtros) ? filtrarLinhas(base10.linhas, filtros) : base10.linhas
    const inicio = Number(q.inicio ?? 0)
    if (!Number.isInteger(inicio) || inicio < 0 || inicio >= MAX_PAGINAS * 500)
      return res.status(400).json({ error:'Posição inválida.' })
    const corpo = { versao:base10.versao, consultadoEm:base10.consultadoEm, tipo, codigo, exato, pdm: base10.pdm ?? null, incompleto: base10.incompleto, semFiltro: base10.linhas.length, opcoes: base10.opcoes, ...resumirLinhas(filtradas, inicio) }
    // Inclui propostas já disponíveis no LicitaForce na própria resposta do histórico.
    const guardadas = await propostasGuardadas(base, anon, token, corpo.compras.map((c) => c.idCompra))
    guardarNoNavegador(res, 60)
    return res.json(Object.keys(guardadas).length ? { ...corpo, compras: comPropostas(corpo.compras, guardadas) } : corpo)
  } catch (e) {
    return res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Não foi possível consultar os preços agora.' })
  }
}
