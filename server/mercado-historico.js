// Histórico da Análise de mercado (visão geral das compras homologadas), consultado no servidor.
// Um arquivo por mês em server/dados-mercado-historico/AAAA-MM.json.gz (scripts/mercado_api.py): por dia e UF,
// valor, resultados, somas por esfera/poder/modalidade e as chaves (hash de 32 bits) de compras, órgãos, empresas e
// itens do catálogo para contar distintos no período pedido. O navegador recebe só o resumo do recorte.
import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const PASTA = fileURLToPath(new URL('./dados-mercado-historico/', import.meta.url))
const UFS = new Set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' '))
const ESFERA = { F: 'Federal', E: 'Estadual', M: 'Municipal', D: 'Distrital' }
const PODER = { E: 'Executivo', L: 'Legislativo', J: 'Judiciário' }
const EIXOS = ['esfera', 'poder', 'modalidade']
const DIMENSOES = ['compras', 'orgaos', 'empresas', 'catalogo']
const DATA = /^\d{4}-\d{2}-\d{2}$/

const meses = new Map()
const mesesMarcas = new Map()
let lista = null
const LISTA_MARCAS = 100

/** Meses publicados (AAAA-MM), em ordem. */
export function mesesDisponiveis(pasta = PASTA) {
  if (lista && pasta === PASTA) return lista
  let nomes = []
  try { nomes = readdirSync(pasta) } catch { /* sem histórico publicado */ }
  const r = nomes.map(n => /^(\d{4}-\d{2})\.json\.gz$/.exec(n)?.[1]).filter(Boolean).sort()
  if (pasta === PASTA) lista = r
  return r
}

const chavesDe = (b64) => {
  const b = Buffer.from(typeof b64 === 'string' ? b64 : '', 'base64')
  return new Uint32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4))
}

/** Lê e decodifica um mês (guardado na memória da instância). */
export function lerMes(mes, pasta = PASTA) {
  const chave = pasta + mes
  if (meses.has(chave)) return meses.get(chave)
  const j = JSON.parse(gunzipSync(readFileSync(`${pasta}${mes}.json.gz`)).toString('utf8'))
  if (j.versao !== 2 || j.mes !== mes || !Array.isArray(j.dias)) throw new Error(`Mês ${mes} inválido`)
  const dias = j.dias.filter(d => DATA.test(d.day) && d.day.startsWith(mes) && UFS.has(d.uf)).map(d => ({
    day: d.day, uf: d.uf, valor: Number(d.amount) || 0,
    fora: { compras: Number(d.suspeitas?.compras) || 0, valor: Number(d.suspeitas?.valor) || 0 }, itens: Number(d.outcomes) || 0, comCatalogo: Number(d.comCatalogo) || 0,
    eixos: Object.fromEntries(EIXOS.map(e => [e, (d.eixos?.[e] ?? []).map(p => [String(p.id ?? ''), Number(p.valor) || 0])])),
    h: Object.fromEntries(DIMENSOES.map(k => [k, chavesDe(d.h?.[k])])),
  }))
  meses.set(chave, dias)
  return dias
}

/**
 * Marcas de um mês (scripts/mercado_marcas.py, a partir do Painel de Preços): por dia e UF, [índice do nome, valor,
 * resultados]. Mês sem arquivo devolve null (carga das marcas ainda não chegou a ele).
 */
export function lerMarcasMes(mes, pasta = PASTA) {
  const chave = pasta + mes
  if (mesesMarcas.has(chave)) return mesesMarcas.get(chave)
  let j = null
  try { j = JSON.parse(gunzipSync(readFileSync(`${pasta}marcas/${mes}.json.gz`)).toString('utf8')) } catch { /* sem marcas publicadas */ }
  const r = j?.versao === 1 && j.mes === mes && Array.isArray(j.nomes) && Array.isArray(j.dias)
    ? { nomes: j.nomes.map(String), dias: j.dias.filter(d => DATA.test(d.day) && d.day.startsWith(mes) && UFS.has(d.uf) && Array.isArray(d.m)) }
    : null
  mesesMarcas.set(chave, r)
  return r
}

/** Andamento da carga das marcas (quantos PDMs do catálogo já foram consultados). */
export function estadoMarcas(pasta = PASTA) {
  try {
    const e = JSON.parse(readFileSync(`${pasta}marcas/estado.json`, 'utf8'))
    return { pdms: Number(e.pdms) || 0, consultados: Number(e.consultados) || 0, completa: e.completa === true, publicado: typeof e.publicado === 'string' ? e.publicado : null }
  } catch { return null }
}

/**
 * Marcas do recorte: total de marcas distintas, resultados com marca e as principais por valor. Só conta meses com
 * arquivo de marcas; `mesesSemMarcas` diz quantos meses do recorte com compras ainda não têm.
 */
function resumirMarcas(mesesComDados, { de, ate, uf }, pasta) {
  const somas = new Map()
  let itens = 0, mesesSemMarcas = 0, cobertos = 0
  for (const mes of mesesComDados) {
    const m = lerMarcasMes(mes, pasta)
    if (!m) { mesesSemMarcas += 1; continue }
    cobertos += 1
    for (const d of m.dias) {
      if (d.day < de || d.day > ate || (uf && d.uf !== uf)) continue
      for (const [i, valor, n] of d.m) {
        const nome = m.nomes[i]
        if (!nome) continue
        const s = somas.get(nome) ?? { marca: nome, valor: 0, itens: 0 }
        s.valor += Number(valor) || 0; s.itens += Number(n) || 0; itens += Number(n) || 0
        somas.set(nome, s)
      }
    }
  }
  const carga = estadoMarcas(pasta)
  if (!cobertos) return { total: null, itens: 0, lista: [], mesesSemMarcas, carga }
  const lista = [...somas.values()].sort((a, b) => b.valor - a.valor || b.itens - a.itens || a.marca.localeCompare(b.marca))
  return { total: somas.size, itens, lista: lista.slice(0, LISTA_MARCAS).map(x => ({ ...x, valor: Math.round(x.valor * 100) / 100 })), mesesSemMarcas, carga }
}

const rotulo = (eixo, id) => {
  if (!id) return 'Não identificado'
  if (eixo === 'esfera') return ESFERA[id] ?? 'Não identificado'
  if (eixo === 'poder') return PODER[id] ?? 'Não identificado'
  return id.replace(/\s*[-–]\s*/g, ' ')
}
function partes(somas) {
  const l = [...somas].filter(([, v]) => v > 0).map(([rotulo, valor]) => ({ rotulo, valor })).sort((a, b) => b.valor - a.valor || a.rotulo.localeCompare(b.rotulo))
  return l.length <= 6 ? l : [...l.slice(0, 5), { rotulo: 'Demais valores', valor: l.slice(5).reduce((s, d) => s + d.valor, 0) }]
}

/**
 * Resumo do recorte no mesmo formato que a tela já usa (resumirPanoramaAmostra + resumirIndicadoresPanorama):
 * geral (todas as UFs, para o mapa), recorte (UF filtrada ou geral), indicadores do recorte e o último dia com dados.
 */
export function resumirHistorico({ de, ate, uf = '' }, pasta = PASTA) {
  if (!DATA.test(de) || !DATA.test(ate) || ate < de) throw Object.assign(new Error('Período inválido.'), { status: 400 })
  if (uf && !UFS.has(uf)) throw Object.assign(new Error('UF inválida.'), { status: 400 })
  const todos = mesesDisponiveis(pasta)
  const doPeriodo = todos.filter(m => m >= de.slice(0, 7) && m <= ate.slice(0, 7))
  const porUf = new Map(), mensal = new Map(), diasGeral = new Set()
  const rec = { valor: 0, itens: 0, dias: new Set(), mensal: new Map(), ufs: new Set(), comCatalogo: 0 }
  const descartadas = { compras: 0, valor: 0 }
  const sets = Object.fromEntries(DIMENSOES.map(k => [k, new Set()]))
  const orgaosPorUf = new Map()
  const somas = Object.fromEntries(EIXOS.map(e => [e, new Map()]))
  const somarMes = (mapa, d) => {
    const mes = d.day.slice(0, 7), m = mapa.get(mes) ?? { valor: 0, itens: 0, dias: new Set() }
    m.valor += d.valor; m.itens += d.itens; m.dias.add(d.day); mapa.set(mes, m)
  }
  for (const mes of doPeriodo) for (const d of lerMes(mes, pasta)) {
    if (d.day < de || d.day > ate || d.itens <= 0) continue
    const l = porUf.get(d.uf) ?? { uf: d.uf, valor: 0, itens: 0 }
    l.valor += d.valor; l.itens += d.itens; porUf.set(d.uf, l)
    somarMes(mensal, d); diasGeral.add(d.day)
    if (uf && d.uf !== uf) continue
    descartadas.compras += d.fora.compras; descartadas.valor += d.fora.valor
    rec.valor += d.valor; rec.itens += d.itens; rec.dias.add(d.day); rec.ufs.add(d.uf); rec.comCatalogo += d.comCatalogo
    somarMes(rec.mensal, d)
    for (const k of DIMENSOES) for (const id of d.h[k]) sets[k].add(id)
    const o = orgaosPorUf.get(d.uf) ?? new Set()
    for (const id of d.h.orgaos) o.add(id)
    orgaosPorUf.set(d.uf, o)
    for (const e of EIXOS) for (const [id, v] of d.eixos[e]) { const r = rotulo(e, id); somas[e].set(r, (somas[e].get(r) ?? 0) + v) }
  }
  const panorama = (linhas, mapaMes, dias) => {
    const datas = [...dias].sort()
    return {
      porUf: linhas.sort((a, b) => b.valor - a.valor || a.uf.localeCompare(b.uf)),
      porMes: [...mapaMes].sort(([a], [b]) => a.localeCompare(b)).map(([mes, m]) => ({ mes, valor: m.valor, itens: m.itens, dias: m.dias.size })),
      valor: linhas.reduce((s, u) => s + u.valor, 0), itens: linhas.reduce((s, u) => s + u.itens, 0),
      de: datas[0] ?? null, ate: datas.at(-1) ?? null,
    }
  }
  const geral = panorama([...porUf.values()], mensal, diasGeral)
  const recorte = uf ? panorama(porUf.has(uf) ? [{ ...porUf.get(uf) }] : [], rec.mensal, rec.dias) : geral
  const marcas = resumirMarcas([...rec.mensal.keys()].sort(), { de, ate, uf }, pasta)
  const indicadores = rec.dias.size ? {
    compras: sets.compras.size, orgaos: sets.orgaos.size, dias: rec.dias.size, ufs: rec.ufs.size,
    catalogo: rec.comCatalogo ? sets.catalogo.size : null, empresas: sets.empresas.size || null, marcas: marcas.total,
    orgaosPorUf: [...orgaosPorUf].map(([u, ids]) => ({ uf: u, orgaos: ids.size })).sort((a, b) => b.orgaos - a.orgaos || a.uf.localeCompare(b.uf)),
    partes: Object.fromEntries(EIXOS.map(e => [e, partes(somas[e])])),
  } : null
  let ultimoDia = null
  for (const mes of [...todos].reverse()) { const ds = lerMes(mes, pasta); if (ds.length) { ultimoDia = ds.reduce((m, d) => d.day > m ? d.day : m, ''); break } }
  return { geral, recorte, indicadores, ultimoDia, primeiroMes: todos[0] ?? null, descartadas, marcas }
}
