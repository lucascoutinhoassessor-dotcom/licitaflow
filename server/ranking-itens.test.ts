import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./derrotas-empresa.js', () => ({
  verificarTokenGithub: vi.fn(async (t: string) => { if (t !== 'ok') throw Object.assign(new Error('Token não autorizado para esta carga.'), { status: 403 }); return {} }),
}))
const { ataDoRanking, cargaRanking, compraValida, empresaDoRanking, rankingDaCompra } = await import('./ranking-itens.js')

const A = '11222333000181', B = '44555666000192', C = '77888999000103'
const compra = { v: 1, h: '2026-06-10', i: { '1': [[A, 'Empresa A', 1, 4.5, 5, 6, '1', 'SP'], [B, 'Empresa B', 2, 5.1, 9, 0, '0', 'RJ'], ['', 'Pessoa física', 3, 6, 6, 0, '', 'MG'], [C, 'Empresa C', 0, 3, 3, 2, '0', 'SP']] } }
const gz = (d: unknown) => gzipSync(JSON.stringify(d)).toString('base64')

function fakeTurso() {
  const linhas = new Map<string, { hash: string; dados: string; atualizado_em: string }>()
  return {
    linhas,
    pipeline: vi.fn(async (cmds: [string, unknown[]?][]) => {
      for (const [sql, args = []] of cmds) if (sql.startsWith('insert')) linhas.set(String(args[0]), { hash: String(args[1]), dados: String(args[2]), atualizado_em: String(args[3]) })
      return []
    }),
    consultar: vi.fn(async (sql: string, args: string[]) => sql.includes(' in (')
      ? args.filter((c) => linhas.has(c)).map((c) => ({ id_compra: c, hash: linhas.get(c)!.hash }))
      : linhas.has(args[0]) ? [{ dados: linhas.get(args[0])!.dados, atualizado_em: linhas.get(args[0])!.atualizado_em }] : []),
  }
}
function resposta() {
  const r = { status: 200, corpo: null as unknown, status_(n: number) { r.status = n; return r } }
  return { r, res: { status: (n: number) => { r.status = n; return { json: (c: unknown) => { r.corpo = c } } }, json: (c: unknown) => { r.corpo = c } } }
}
const pedido = (body: unknown, auth = 'Bearer ok') => ({ headers: { authorization: auth }, body })

describe('carga do ranking', () => {
  it('recusa sem o token do GitHub', async () => {
    const { r, res } = resposta()
    await cargaRanking(pedido({ versao: '20261217-1', conferir: [['92554305900072026', 'a'.repeat(16)]] }, 'Bearer x'), res, { turso: fakeTurso() })
    expect(r.status).toBe(403)
  })

  it('confere hashes, grava só o que mudou e devolve no formato da tela', async () => {
    const turso = fakeTurso()
    const id = '92554305900072026', h = '0123456789abcdef'
    let x = resposta()
    await cargaRanking(pedido({ versao: '20261217-1', conferir: [[id, h]] }), x.res, { turso })
    expect(x.r.corpo).toEqual({ ok: true, mudaram: [id] })
    x = resposta()
    await cargaRanking(pedido({ versao: '20261217-1', gravar: [[id, h, gz(compra)]] }), x.res, { turso, agora: Date.parse('2026-12-17T12:00:00Z') })
    expect(x.r.corpo).toEqual({ ok: true, gravadas: 1 })
    x = resposta()
    await cargaRanking(pedido({ versao: '20261217-1', conferir: [[id, h]] }), x.res, { turso })
    expect(x.r.corpo).toEqual({ ok: true, mudaram: [] })

    const ata = await rankingDaCompra(id, { turso })
    expect(ata?.hash).toBe('dados-abertos')
    const empresas = ata!.resultado.itens[0].empresas
    expect(ata!.resultado.itens[0]).toMatchObject({ tipo: 'item', numero: 1, fonte: 'dados-abertos' })
    expect(empresas.map((e: { cnpj: string }) => e.cnpj)).toEqual([A, B, C]) // pessoa física sem CNPJ fica de fora
    expect(empresas[0]).toMatchObject({ colocacao: 1, adjudicada: true, valor: 4.5, valorInicial: 5, situacao: 'classificada', meEpp: true })
    expect(empresas[2]).toMatchObject({ colocacao: null, situacao: 'desclassificacao' })
  })

  it('rejeita conteúdo fora do formato', async () => {
    const { r, res } = resposta()
    await cargaRanking(pedido({ versao: '20261217-1', gravar: [['92554305900072026', '0123456789abcdef', gz({ v: 1, h: '', i: { '1': [['123', 'x']] } })]] }), res, { turso: fakeTurso() })
    expect(r.status).toBe(422)
  })
})

describe('consulta', () => {
  it('sem Turso ou sem a compra, segue sem ranking', async () => {
    expect(await rankingDaCompra('92554305900072026', { turso: null })).toBeNull()
    expect(await rankingDaCompra('92554305900072026', { turso: fakeTurso() })).toBeNull()
    const quebrado = { consultar: vi.fn(async () => { throw new Error('fora do ar') }) }
    expect(await rankingDaCompra('92554305900072026', { turso: quebrado })).toBeNull()
  })

  it('situações: classificada, desclassificada (código 2) e só participou', () => {
    expect(empresaDoRanking([A, 'A', 2, 1, 1, 0, '0', 'SP'])).toMatchObject({ situacao: 'classificada', colocacao: 2, adjudicada: false })
    expect(empresaDoRanking([A, 'A', 0, 1, 1, 2, '0', 'SP'])).toMatchObject({ situacao: 'desclassificacao', colocacao: null })
    expect(empresaDoRanking([A, 'A', 0, 1, 1, 5, '0', 'SP'])).toMatchObject({ situacao: 'participou', motivo: null })
    expect(compraValida(compra)).toBe(true)
    expect(ataDoRanking(compra, 'x').resultado.homologadoEm).toBe('2026-06-10')
  })
})
