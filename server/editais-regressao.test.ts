import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import api, { maxDuration } from '../api/oportunidades.js'
import handler, { criarHandler } from './oportunidades.js'
import { limparProtecoes } from './protecao.js'
import { filtrosExtras } from '../src/lib/filtrosOportunidades'

const { rpc, getSession } = vi.hoisted(() => ({ rpc: vi.fn(), getSession: vi.fn() }))
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc, auth: { getSession } } }))

const org = '12345678-1234-1234-1234-123456789abc'
const outraOrg = '22345678-1234-1234-1234-123456789abc'
const controle = '12345678000190-1-000001/2026'
const compra = { numeroControlePNCP: controle, objetoCompra: 'Papel reciclado' }
const stamp = '2026-12-21T15:00:00.000Z'
const abertos = { ...filtrosExtras, busca: '', inicio: '', fim: '', uf: 'RJ', modalidade: '6', situacao: 'abertas' as const }
const publicados = { ...abertos, situacao: 'publicacoes' as const, inicio: '2026-12-21', fim: '2026-12-21' }

type Celula = string | number | null
type Comando = { type: string; stmt?: { sql: string; args: { type: string; value: string }[] } }
const linha = (rows: Record<string, Celula>[] = []) => {
  const colunas = Object.keys(rows[0] ?? {})
  return { type: 'ok', response: { result: {
    cols: colunas.map(name => ({ name })),
    rows: rows.map(row => colunas.map(k => typeof row[k] === 'number' ? { type: 'integer', value: String(row[k]) } :
      row[k] === null ? { type: 'null' } : { type: 'text', value: row[k] })),
  } } }
}
function fixture(op: { sessao?: boolean; master?: boolean; negarOrg?: boolean; itensCompletos?: boolean; falhas?: number; orgEsperada?: string } = {}) {
  const estado = [
    { chave: 'carga_completa_em', valor: stamp },
    { chave: 'ultima_coleta_em', valor: stamp },
    { chave: 'contagem', valor: JSON.stringify({ editais: 91, abertos: 7, comItens: 4, em: stamp }) },
    { chave: 'cobertura', valor: JSON.stringify({ total: 7, com: 4 }) },
  ]
  const comandos: NonNullable<Comando['stmt']>[] = []
  let falhas = op.falhas ?? 0
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.origin === 'https://supabase.test') {
      if (url.pathname === '/rest/v1/rpc/modulos_da_org') {
        expect(JSON.parse(String(init?.body))).toEqual({ p_org: op.orgEsperada ?? org })
        return op.negarOrg ? Response.json({}, { status: 403 }) : Response.json({ 'portal-oportunidades-pcp': 'oculto' })
      }
      if (url.pathname === '/rest/v1/rpc/is_platform_admin') return Response.json(op.master === true)
      if (url.pathname === '/rest/v1/rpc/turso_coleta_ativa') return Response.json(true)
    }
    if (url.href !== 'https://turso.test/v2/pipeline') throw new Error('A fixture não permite rede externa: ' + url.origin)
    if (falhas > 0) { falhas--; return Response.json({}, { status: 503 }) }
    const pedidos = JSON.parse(String(init?.body)).requests as Comando[]
    return Response.json({ results: pedidos.map(({ stmt }) => {
      if (!stmt) return { type: 'ok' }
      comandos.push(stmt)
      const { sql } = stmt
      if (sql.startsWith('select e.compra')) return linha([{ compra: JSON.stringify(compra), situacao: 1, modo_disputa: null, tipo_itens: 'M', tipo_objeto: 'M' }])
      if (sql.startsWith('select chave, valor from coleta_estado')) return linha(estado)
      if (sql.startsWith('select count(*) as n from (select 1')) return linha([{ n: 1 }])
      if (sql.includes('from cache_busca') || sql.startsWith('insert into cache_busca')) return linha()
      if (sql.startsWith('select e.orgao_cnpj')) return linha([{ cnpj: '12345678000190', razaoSocial: 'Órgão sintético' }])
      if (sql.startsWith('select itens_completos')) return linha([{ itens_completos: op.itensCompletos === false ? 0 : 1 }])
      if (sql.startsWith('select numero, descricao')) return linha([{ numero: 1, descricao: 'Papel A4', valor_unitario: 10, sigiloso: 0 }])
      throw new Error('Comando não previsto no teste')
    }) })
  })
  const executar = criarHandler({
    env: { SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'fixture-anon', SUPABASE_SERVICE_ROLE_KEY: 'fixture-servico',
      TURSO_DATABASE_URL: 'https://turso.test', TURSO_AUTH_TOKEN: 'fixture-token' },
    fetcher, validarSessao: async () => op.sessao === false ? null : 'usuario-sintetico',
    rodarColeta: async () => { throw new Error('Coleta não faz parte da consulta') },
    rodarMercados: async () => { throw new Error('Mercados não fazem parte da consulta') },
  })
  async function chamar(acao: string, params: {
    method?: string; token?: string; body?: unknown; query?: Record<string, string>
  } = {}) {
    const setHeader = vi.fn()
    let codigo = 500
    let body: unknown
    const res = { setHeader, status(n: number) { codigo = n; return res }, json(v: unknown) { body = v; return res } }
    await executar({
      method: params.method ?? 'POST', headers: { authorization: params.token ?? 'Bearer fixture' },
      query: { acao, ...params.query }, body: params.body ?? { org, filtros: abertos, pagina: 1 },
    }, res)
    return { codigo, body, setHeader }
  }
  return { chamar, comandos, fetcher }
}
function conectarCliente(f: ReturnType<typeof fixture>) {
  getSession.mockResolvedValue({ data: { session: { access_token: 'fixture' } } })
  const browser = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/oportunidades?acao=turso-buscar')
    const r = await f.chamar('turso-buscar', { method: init.method, body: JSON.parse(String(init.body)) })
    return Response.json(r.body, { status: r.codigo })
  })
  vi.stubGlobal('fetch', browser)
  return browser
}

beforeEach(() => { limparProtecoes(); vi.resetModules(); rpc.mockReset(); getSession.mockReset() })
afterEach(() => { vi.unstubAllGlobals() })

describe('contrato de regressão dos Editais, sem rede de produção', () => {
  it('mantém a entrada da Vercel ligada ao handler e conserva o orçamento da coleta', () => {
    // O reexport não deve apontar para o Painel ou para um handler alternativo.
    expect(api).toBe(handler)
    expect(maxDuration).toBe(60)
  })

  it.each([abertos, publicados])('devolve registros e paginação para o recorte $situacao sem consultar fonte externa', async filtros => {
    const f = fixture()
    const r = await f.chamar('turso-buscar', { body: { org, filtros, pagina: 1 } })
    expect(r.codigo).toBe(200)
    expect(r.body).toMatchObject({ data: [compra], totalRegistros: 1, totalPaginas: 1, catalogo: { fonte: 'turso', carga_inicial_concluida: true } })
    expect(r.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
    const selecao = f.comandos.find(({sql}) => sql.startsWith('select e.compra'))
    expect(selecao?.sql).toContain(filtros.situacao === 'publicacoes' ? 'e.publicacao' : 'e.encerramento')
    expect(selecao?.args.some(({value}) => value === 'pcp')).toBe(false)
  })

  it('não entrega o cache de outra organização nem lê o índice com recorte negado', async () => {
    const permitida = fixture()
    expect((await permitida.chamar('turso-buscar')).codigo).toBe(200)
    const negada = fixture({ negarOrg: true, orgEsperada: outraOrg })
    expect((await negada.chamar('turso-buscar', { body: { org: outraOrg, filtros: abertos, pagina: 1 } })).codigo).toBe(403)
    expect(negada.comandos).toEqual([])
    const outraSessao = fixture({ negarOrg: true })
    expect((await outraSessao.chamar('turso-buscar', { token: 'Bearer outro' })).codigo).toBe(403)
    expect(outraSessao.comandos).toEqual([])
    expect((await fixture({ sessao: false }).chamar('turso-buscar', { token: 'Bearer sem-sessao' })).codigo).toBe(401)
    const semToken = fixture()
    expect((await semToken.chamar('turso-buscar', { token: '' })).codigo).toBe(401)
    expect(semToken.fetcher).not.toHaveBeenCalled()
    expect((await semToken.chamar('turso-buscar', { method: 'GET' })).codigo).toBe(405)
  })

  it('não guarda 502 como lista vazia: o POST seguinte recupera normalmente', async () => {
    const f = fixture({ falhas: 1 })
    expect(await f.chamar('turso-buscar')).toMatchObject({ codigo: 502, body: { error: expect.any(String) } })
    expect(await f.chamar('turso-buscar')).toMatchObject({ codigo: 200, body: { data: [compra] } })
  })

  it('devolve órgãos e itens pelo catálogo e distingue item ainda não coletado', async () => {
    const f = fixture()
    expect(await f.chamar('turso-orgaos')).toMatchObject({ codigo: 200, body: { orgaos: [{ razaoSocial: 'Órgão sintético' }] } })
    const itens = await f.chamar('turso-itens', { method: 'GET', query: { controle } })
    expect(itens.codigo).toBe(200)
    expect(itens.body).toEqual(expect.objectContaining({ itens: [expect.objectContaining({ numeroItem: 1, descricao: 'Papel A4' })] }))
    expect(itens.setHeader).toHaveBeenCalledWith('Vary', 'Authorization')
    expect((await fixture({ itensCompletos: false }).chamar('turso-itens', { method: 'GET', query: { controle } })).codigo).toBe(404)
  })

  it('distingue status Master e mostra a leitura já registrada, sem recontar a base', async () => {
    const negada = fixture()
    expect((await negada.chamar('turso-situacao', { method: 'GET' })).codigo).toBe(403)
    expect(negada.comandos).toEqual([])
    const master = fixture({ master: true })
    expect(await master.chamar('turso-situacao', { method: 'GET' })).toMatchObject({
      codigo: 200, body: { configurado: true, coletaAgendada: true, editais: 91, abertos: 7, comItens: 4, ultimaColeta: stamp },
    })
    expect(master.comandos.map(({sql}) => sql)).toEqual(['select chave, valor from coleta_estado'])
  })

  it('faz fallback dos abertos no cliente real, mas não converte histórico indisponível em resultado do Postgres', async () => {
    const { pesquisarIndice } = await import('../src/lib/buscaIndice')
    const navegador = conectarCliente(fixture({ falhas: 2 }))
    const fallback = { data: [{ numeroControlePNCP: 'somente-no-postgres' }], totalRegistros: 1, totalPaginas: 1 }
    rpc.mockReturnValue({ abortSignal: vi.fn().mockResolvedValue({ data: fallback, error: null }) })
    expect(await pesquisarIndice(abertos, 1, undefined, org)).toEqual(fallback)
    await expect(pesquisarIndice(publicados, 1, undefined, org)).rejects.toThrow(/histórico/i)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(await pesquisarIndice(publicados, 1, undefined, org)).toMatchObject({ data: [compra], historico: true })
    expect(navegador).toHaveBeenCalledTimes(3)
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})
