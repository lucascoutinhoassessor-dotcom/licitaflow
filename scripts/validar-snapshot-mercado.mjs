import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { prepararIndicePca, UFS_PCA } from '../server/mercado-pca-produto.js'

const MAX_BYTES = 12 * 1024 * 1024
const AXES = ['esfera', 'modalidade', 'poder']
const ensure = (ok, reason) => { if (!ok) throw new Error(reason) }
const day = v => typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v
const money = v => {
  ensure(typeof v === 'string' && /^\d{1,24}\.\d{8}$/.test(v), 'valor monetário inválido')
  return BigInt(v.replace('.', ''))
}
const ids = a => Array.isArray(a) && a.length > 0 && a.length <= 100_000 &&
  new Set(a).size === a.length && a.every(n => Number.isSafeInteger(n) && n >= 0)
const hash = value => createHash('sha256').update(value).digest('hex')
// O produtor autenticado reconcilia as revisões/cancelamentos dos ZIPs oficiais
// por identidade e publica os hashes dos arquivos lidos por inteiro. Os hashes
// são trilha de auditoria; não substituem a autenticação e a origem fixa do produtor.
function reconciliacaoCompleta(doc, coverage, prior) {
  const r = doc.reconciliacao
  // Até três arquivos: o do mês atual, o do anterior e o que antecede a janela.
  const hashes = a => Array.isArray(a) && a.length > 0 && a.length <= 3 &&
    new Set(a).size === a.length && a.every(h => /^[a-f0-9]{64}$/.test(h))
  return r?.fonte === 'SEGES/PNCP' && day(r.de) && day(r.ate) && r.de <= r.ate &&
    Date.parse(r.ate) - Date.parse(r.de) <= 62 * 86400_000 &&
    hashes(r.resultados) && hashes(r.compras) && r.resultados.length === r.compras.length &&
    [...coverage].every(([k,v]) => {
      const anterior = prior.get(k)
      return k.slice(0,10) < r.de
        ? anterior?.outcomes === v.outcomes && anterior.amount === v.amount
        : k.slice(0,10) <= r.ate
    })
}
function parse(buffer) {
  ensure(Buffer.isBuffer(buffer) && buffer.length > 1 && buffer.length <= MAX_BYTES,
    'artefato ausente ou acima do limite do leitor atual')
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
}
const parts = {
  pca: ['indice'],
  homologadas: ['panorama', 'indicadores'],
}

function inspect(base, files) {
  const keys = parts[base]
  ensure(Object.hasOwn(parts, base) && files && Object.keys(files).length === keys.length &&
    keys.every(k => Object.hasOwn(files, k)), 'conjunto de artefatos inesperado')
  const documents = Object.fromEntries(keys.map(k => [k, parse(files[k])]))
  const artifacts = keys.map(k => [k, files[k].length, hash(files[k])])
  const digest = hash(JSON.stringify(['mercado-snapshot-v1', base, artifacts]))
  const metadata = { version: 1, digest, artifacts, escopo: 'parcial' }
  if (base === 'pca') {
    const raw = documents.indice
    const normalized = prepararIndicePca(raw)
    ensure(normalized && Array.isArray(raw.planos) && raw.planos.length && raw.itens.length, 'índice PCA inválido ou vazio')
    const plans = new Map(raw.planos.map(p => [p.id, p]))
    const rows = new Map(normalized.rows.map(({ item }) => [item.id, item]))
    ensure([...rows.keys()].every(id => plans.has(id.slice(0, id.lastIndexOf('/')))), 'item sem plano verificado')
    return { metadata: { ...metadata, fonte: 'PNCP/PCA', dataColeta: normalized.dataColeta,
      planos: plans.size, itens: rows.size, anos: [...new Set(normalized.planos.map(p => p.ano))].sort() },
    plans, rows, documents }
  }
  const { panorama, indicadores } = documents
  ensure(panorama?.versao === 1 && panorama.escopo === 'parcial' && indicadores?.versao === 1 &&
    Array.isArray(panorama.dias) && Array.isArray(indicadores.dias) &&
    panorama.dias.length && panorama.dias.length === indicadores.dias.length, 'par de homologadas inválido ou incompleto')
  const coverage = new Map(), indicatorKeys = new Set(), calendarDays = new Set(), states = new Set()
  const keyOf = row => {
    ensure(day(row?.day) && UFS_PCA.has(row.uf), 'data/UF inválida')
    return `${row.day}/${row.uf}`
  }
  for (const row of panorama.dias) {
    const key = keyOf(row)
    ensure(!coverage.has(key) && Number.isSafeInteger(row.outcomes) && row.outcomes > 0,
      'duplicidade ou quantidade inválida no panorama')
    coverage.set(key, { outcomes: row.outcomes, amount: money(row.amount) })
    calendarDays.add(row.day)
    states.add(row.uf)
  }
  for (const row of indicadores.dias) {
    const key = keyOf(row)
    ensure(coverage.has(key) && !indicatorKeys.has(key) && ids(row.compras) && ids(row.orgaos) &&
      row.eixos && Object.keys(row.eixos).length === AXES.length, 'linha de indicadores inválida')
    indicatorKeys.add(key)
    for (const axis of AXES) {
      const entries = row.eixos[axis], entryIds = new Set()
      ensure(Array.isArray(entries) && entries.length > 0, 'eixo de indicadores ausente')
      let total = 0n
      for (const entry of entries) {
        ensure(typeof entry?.id === 'string' && !entryIds.has(entry.id), 'categoria inválida ou duplicada')
        entryIds.add(entry.id)
        total += money(entry.valor)
      }
      ensure(total === coverage.get(key).amount, 'soma de eixo diverge do mapa')
    }
  }
  const days = [...calendarDays].sort()
  return { metadata: { ...metadata, primeiroDia: days[0], ultimoDia: days.at(-1),
    dias: days.length, paresDiaUF: coverage.size, ufs: [...states].sort() }, coverage, documents }
}

// The storage adapter must supply the actual verified prior bytes and CAS against
// expectedDigest when promoting. A candidate digest proves identity, not provenance.
export function validarSnapshotMercado(base, candidate, active = null) {
  let prior, next
  if (active !== null) {
    try {
      prior = inspect(base, active.files)
      ensure(prior.metadata.digest === active.digest, 'digest ativo não confere')
    } catch {
      return { decision: 'keep', reason: 'referência ativa não pôde ser validada' }
    }
  }
  try {
    next = inspect(base, candidate)
    if (prior && (prior.metadata.digest === next.metadata.digest || isDeepStrictEqual(prior.documents, next.documents))) {
      return { decision: 'unchanged', metadata: prior.metadata }
    }
    if (prior) {
      if (base === 'pca') {
        ensure(next.metadata.dataColeta >= prior.metadata.dataColeta, 'data de coleta regrediu')
        for (const [id, plan] of prior.plans) {
          const n = next.plans.get(id)
          ensure(n && n.uf === plan.uf && n.esfera === plan.esfera, 'cobertura anterior de planos/UF/esfera regrediu')
        }
        for (const [id, row] of prior.rows) {
          const n = next.rows.get(id)
          ensure(n && (!row.dataDesejada || n.dataDesejada) && (row.valorEstimado === null || n.valorEstimado !== null),
            'itens ou completude anterior do PCA regrediram')
        }
      } else {
        const revisada = reconciliacaoCompleta(next.documents.panorama, next.coverage, prior.coverage)
        const antes = new Map(), depois = new Map()
        for (const [key, row] of prior.coverage) {
          const n = next.coverage.get(key)
          ensure(n && (n.outcomes >= row.outcomes || revisada), 'cobertura anterior por dia e UF regrediu')
          const d = key.slice(0, 10)
          antes.set(d, (antes.get(d) ?? 0) + row.outcomes)
          depois.set(d, (depois.get(d) ?? 0) + n.outcomes)
        }
        // Cancelamentos oficiais podem reduzir uma UF sem invalidar toda a carga.
        // Ainda exige todos os pares anteriores e retém a versão ativa se a leitura
        // do conjunto anterior de UFs cair mais de 30% em qualquer dia.
        for (const [d, n] of antes) ensure(depois.get(d) * 10 >= n * 7,
          'resultados anteriores do dia caíram mais de 30%')
      }
    }
    return { decision: 'accept', expectedDigest: prior?.metadata.digest ?? null, metadata: next.metadata }
  } catch (error) {
    return { decision: 'keep', reason: error instanceof SyntaxError ? 'JSON inválido' : error.message }
  }
}
