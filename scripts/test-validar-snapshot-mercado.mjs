import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { validarSnapshotMercado as validate } from './validar-snapshot-mercado.mjs'

const bytes = v => Buffer.from(JSON.stringify(v))
const p = { id: '12345678000199/2027/1', orgao: 'Órgão', uf: 'RJ', esfera: 'M' }
const makePca = (opts = {}) => ({ indice: bytes({
  versao: 1, fonte: 'PNCP/PCA', escopo: 'parcial', dataColeta: '2026-12-09', planos: [p],
  itens: [{ ...p, id: p.id + '/1', descricao: 'Papel', valorEstimado: 1.01, dataDesejada: '2027-01-01' }],
  ...opts,
}) })
const val = '1.00000001'
const state = (day, uf = 'RJ') => ({ day, uf, amount: val, outcomes: 1 })
const indicators = ({ day, uf }) => ({ day, uf, compras: [0], orgaos: [0],
  eixos: Object.fromEntries(['esfera', 'modalidade', 'poder'].map(e => [e, [{ id: '', valor: val }]])),
})
const homologadas = (rows, ind = rows.map(indicators)) => ({
  panorama: bytes({ versao: 1, escopo:'parcial', dias: rows }),
  indicadores: bytes({ versao: 1, dias: ind }),
})
const active = (base, files) => {
  const result = validate(base, files)
  assert.equal(result.decision, 'accept', result.reason)
  return { digest: result.metadata.digest, files }
}

test('artifact fixtures from current release validate as partial', () => {
  const read = relative => readFileSync(new URL('../' + relative, import.meta.url))
  const pca = validate('pca', { indice: read('server/dados-pca/indice.json') })
  const h = validate('homologadas', {
    panorama: read('src/data/mercado-panorama-amostra.json'),
    indicadores: read('src/data/mercado-panorama-indicadores.json'),
  })
  for (const result of [pca, h]) {
    assert.equal(result.decision, 'accept', result.reason)
    assert.equal(result.metadata.escopo, 'parcial')
    assert.match(result.metadata.digest, /^[a-f\d]{64}$/)
  }
})
test('unchanged bytes, newly validated metadata, and a tampered active pointer', () => {
  const current = active('pca', makePca())
  assert.equal(validate('pca', current.files, current).decision, 'unchanged')
  const next = validate('pca', makePca({ dataColeta: '2026-12-10' }), current)
  assert.equal(next.decision, 'accept')
  assert.equal(next.expectedDigest, current.digest)
  assert.notEqual(next.metadata.digest, current.digest)
  assert.equal(validate('pca', current.files, { ...current, digest: 'bad' }).decision, 'keep')
})
test('older collection, orphan rows, item loss, and different UF do not replace PCA', () => {
  const current = active('pca', makePca())
  const r = JSON.parse(current.files.indice).itens[0]
  for (const change of [
    { dataColeta: '2026-12-08' },
    { planos: [p], itens: [{ ...r, id: p.id + '/2' }] },
    { planos: [{ ...p, id: '12345678000199/2027/2' }], itens: [r] },
    { planos: [{ ...p, uf: 'SP' }], itens: [{ ...r, uf: 'SP' }] },
    { itens: [{ ...r, valorEstimado: null }] },
  ]) assert.equal(validate('pca', makePca(change), current).decision, 'keep')
})
test('rejects single artifact, invalid dates, mismatched axes and overlapping rows', () => {
  const row = state('2026-11-01')
  const { panorama } = homologadas([row])
  const ind = indicators(row)
  ind.eixos.poder[0].valor = '1.00000000'
  for (const files of [
    { panorama },
    homologadas([state('2026-02-30')]),
    homologadas([row], [ind]),
    homologadas([row, row]),
  ]) assert.equal(validate('homologadas', files).decision, 'keep')
})
test('preserves prior homologadas by day/UF but accepts additive coverage', () => {
  const row = state('2026-11-01')
  const other = state('2026-11-02')
  const current = active('homologadas', homologadas([row]))
  assert.equal(validate('homologadas', homologadas([other]), current).decision, 'keep')
  const extension = validate('homologadas', homologadas([row, other]), current)
  assert.equal(extension.decision, 'accept')
  assert.equal(extension.expectedDigest, current.digest)
  assert.equal(extension.metadata.dias, 2)
})

test('reconciliação oficial permite correção limitada, mas exige pares anteriores e recusa queda grande', () => {
  const rows = [ { ...state('2026-11-01'), outcomes:100 }, { ...state('2026-11-01', 'SP'), outcomes:100 } ]
  const current = active('homologadas', homologadas(rows))
  const corrected = [{ ...rows[0], outcomes:95 }, rows[1]]
  assert.equal(validate('homologadas', homologadas(corrected), current).decision, 'keep')
  const rebuild = rows => {
    const f = homologadas(rows)
    const p = JSON.parse(f.panorama)
    p.reconciliacao = { fonte:'SEGES/PNCP', de:'2026-11-01', ate:'2026-11-02',
      resultados:['a'.repeat(64)], compras:['b'.repeat(64)] }
    return { ...f, panorama:bytes(p) }
  }
  assert.equal(validate('homologadas', rebuild(corrected), current).decision, 'accept')
  assert.equal(validate('homologadas', rebuild([rows[0]]), current).decision, 'keep')
  assert.equal(validate('homologadas', rebuild([{ ...rows[0], outcomes:1 }, rows[1]]), current).decision, 'keep')
  const invalid = rebuild(corrected)
  const p = JSON.parse(invalid.panorama); p.reconciliacao.compras = []
  assert.equal(validate('homologadas', { ...invalid, panorama:bytes(p) }, current).decision, 'keep')
})
