// "Turso" local para testes: o mesmo SQL no SQLite do Node, com a resposta no formato do /v2/pipeline.
import { createRequire } from 'node:module'
import { linhas } from './turso.js'

export function tursoLocal() {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const db = new DatabaseSync(':memory:')
  const tipo = (v: unknown) => v === null ? { type: 'null' } : typeof v === 'number' || typeof v === 'bigint' ? (Number.isInteger(Number(v)) ? { type: 'integer', value: String(v) } : { type: 'float', value: Number(v) }) : { type: 'text', value: String(v) }
  async function pipeline(comandos: [string, unknown[]?][]) {
    return comandos.map(([sql, args = []]) => {
      const rows = db.prepare(sql).all(...(args.map((a) => (typeof a === 'boolean' ? Number(a) : a)) as never[])) as Record<string, unknown>[]
      const cols = rows.length ? Object.keys(rows[0]) : []
      return { type: 'ok', response: { type: 'execute', result: { cols: cols.map((name) => ({ name })), rows: rows.map((r) => cols.map((c) => tipo(r[c]))) } } }
    })
  }
  async function transacao(comandos: [string, unknown[]?][]) {
    db.exec('begin')
    try { await pipeline(comandos); db.exec('commit') } catch (e) { db.exec('rollback'); throw e }
  }
  return {
    db, pipeline, transacao,
    consultar: async (sql: string, args?: unknown[]) => linhas((await pipeline([[sql, args]]))[0]),
    lote: async (comandos: [string, unknown[]?][]) => (await pipeline(comandos)).map(linhas),
  }
}
