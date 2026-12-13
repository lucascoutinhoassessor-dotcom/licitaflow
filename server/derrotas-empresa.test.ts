import { generateKeyPairSync, sign } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it } from 'vitest'
import { cargaDerrotas, chaveDerrotas, consultarDerrotasEmpresa, limparCacheDerrotas, limparChavesGithub, parteValida, verificarTokenGithub } from './derrotas-empresa.js'

const REPO = 'lucascoutinhoassessor-dotcom/licitaflow'
const AGORA = Date.parse('2026-12-13T18:30:00Z')
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
function token(extra: Record<string, unknown> = {}, chave = privateKey) {
  const cab = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })
  const corpo = b64({
    iss: 'https://token.actions.githubusercontent.com', aud: 'licitaforce-derrotas', repository: REPO, ref: 'refs/heads/main',
    workflow_ref: `${REPO}/.github/workflows/atualizar-derrotas.yml@refs/heads/main`, event_name: 'schedule',
    iat: AGORA / 1000 - 10, exp: AGORA / 1000 + 300, ...extra,
  })
  return `${cab}.${corpo}.${sign('RSA-SHA256', Buffer.from(`${cab}.${corpo}`), chave).toString('base64url')}`
}

const BASE = 'https://exemplo.supabase.co'
const env = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: 'servico' }
let objetos: Map<string, Buffer>
async function fakeFetch(url: string, init: RequestInit = {}) {
  const u = String(url)
  const resp = (status: number, corpo: unknown = {}) => new Response(Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo), { status })
  if (u.endsWith('/.well-known/jwks')) return resp(200, { keys: [jwk] })
  if (!u.startsWith(`${BASE}/storage/v1/object/`)) return resp(404)
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer servico')
  const resto = u.slice(`${BASE}/storage/v1/object/`.length)
  if (resto === 'list/derrotas') {
    const prefixo = JSON.parse(String(init.body)).prefix + '/'
    const nomes = new Set([...objetos.keys()].filter((k) => k.startsWith(prefixo)).map((k) => k.slice(prefixo.length).split('/')[0]))
    return resp(200, [...nomes].map((name) => ({ name })))
  }
  if (init.method === 'DELETE') {
    for (const p of JSON.parse(String(init.body)).prefixes) objetos.delete(p)
    return resp(200, [])
  }
  const caminho = resto.replace(/^derrotas\//, '')
  if (init.method === 'POST') { objetos.set(caminho, Buffer.from(init.body as Buffer)); return resp(200, { Key: caminho }) }
  return objetos.has(caminho) ? resp(200, objetos.get(caminho)) : resp(400, { error: 'not_found' })
}

function resMock() {
  const r = { statusCode: 200, corpo: undefined as any, status(c: number) { r.statusCode = c; return r }, json(b: unknown) { r.corpo = b; return r } }
  return r
}
const CNPJ = '11222333000181'
const empresa = {
  n: 'Empresa A',
  m: [['2025-05', 3, 1, 2, 100, 400], ['2025-06', 4, 1, 3, 50, 900]],
  r: [['44555666000192', 'Rival B', 4, 1200], ['', 'Pessoa física', 1, 100]],
  d: [['2025-06-20', '00394700000108-1-000447/2025', '3', 'Caneta azul', 'UN', 10, 2.5, 2, '44555666000192', 'Rival B', 2, '160001'],
      ['2025-05-02', '00394700000108-1-000100/2025', '1', 'Lápis', 'UN', 5, 1, 0, '', 'Pessoa física', 1.2, '160001']],
}
const manifesto = { v: 1, de: '2022-01', ate: '2026-12', partes: 256, total: { empresas: 120000 }, meses: [], meses_rivais: 24, gerado_em: '2026-12-13T18:00:00Z' }
const partes = () => Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, '0'))
async function enviar(corpo: Record<string, unknown>, tk = token()) {
  const res = resMock()
  await cargaDerrotas({ headers: { authorization: `Bearer ${tk}` }, body: corpo } as any, res as any, { env, fetchImpl: fakeFetch as any, agora: AGORA })
  return res
}
const dadosParte = (k: string) => gzipSync(JSON.stringify(k === chaveDerrotas(CNPJ) ? { [CNPJ]: empresa } : {})).toString('base64')

beforeEach(() => { objetos = new Map(); limparCacheDerrotas(); limparChavesGithub() })

describe('token do GitHub Actions', () => {
  const ver = (t: string) => verificarTokenGithub(t, { fetchImpl: fakeFetch as any, agora: AGORA })
  it('aceita só o workflow da main deste repositório', async () => {
    await expect(ver(token())).resolves.toMatchObject({ repository: REPO })
    await expect(ver(token({ event_name: 'workflow_dispatch' }))).resolves.toBeTruthy()
    for (const extra of [{ repository: 'outro/repo' }, { ref: 'refs/heads/teste' }, { event_name: 'pull_request' }, { aud: 'outra' },
      { workflow_ref: `${REPO}/.github/workflows/ci.yml@refs/heads/main` }, { exp: AGORA / 1000 - 1 }, { iss: 'https://outro' }]) {
      await expect(ver(token(extra))).rejects.toMatchObject({ status: 403 })
    }
  })
  it('recusa assinatura de outra chave e token malformado', async () => {
    const outra = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    await expect(ver(token({}, outra))).rejects.toMatchObject({ status: 401 })
    await expect(ver('abc')).rejects.toMatchObject({ status: 401 })
  })
})

describe('carga e consulta', () => {
  it('sem carga ainda: indisponível', async () => {
    await expect(consultarDerrotasEmpresa(CNPJ, '2025-01-01', '2025-12-31', { env, fetchImpl: fakeFetch as any })).resolves.toMatchObject({ estado: 'indisponivel' })
  })

  it('valida as partes, exige todas e publica a versão nova apagando as antigas', async () => {
    const outra = partes().find((k) => k !== chaveDerrotas(CNPJ))!
    const errada = await enviar({ versao: '20261213-1', parte: outra, dados: gzipSync(JSON.stringify({ [CNPJ]: empresa })).toString('base64') })
    expect(errada.statusCode).toBe(422)
    const semToken = await enviar({ versao: '20261213-1', parte: '00', dados: dadosParte('00') }, 'x.y.z')
    expect(semToken.statusCode).toBe(401)

    objetos.set('v/20261101-1/00.json.gz', Buffer.from('velho'))
    objetos.set('v/20261108-1/00.json.gz', Buffer.from('anterior'))
    objetos.set('atual.json', Buffer.from(JSON.stringify({ versao: '20261108-1', manifesto })))
    for (const k of partes().slice(0, 10)) expect((await enviar({ versao: '20261213-1', parte: k, dados: dadosParte(k) })).statusCode).toBe(200)
    const cedo = await enviar({ versao: '20261213-1', concluir: true, manifesto })
    expect(cedo.statusCode).toBe(409)
    for (const k of partes().slice(10)) await enviar({ versao: '20261213-1', parte: k, dados: dadosParte(k) })
    expect((await enviar({ versao: '20261213-1', concluir: true, manifesto: { ...manifesto, partes: 3 } })).statusCode).toBe(400)
    const ok = await enviar({ versao: '20261213-1', concluir: true, manifesto })
    expect(ok.corpo).toEqual({ ok: true, versao: '20261213-1', apagadas: ['20261101-1'] })
    expect(JSON.parse(objetos.get('atual.json')!.toString())).toMatchObject({ versao: '20261213-1', anterior: '20261108-1' })
    expect(objetos.has('v/20261108-1/00.json.gz')).toBe(true)
    expect(objetos.has('v/20261101-1/00.json.gz')).toBe(false)

    const r = await consultarDerrotasEmpresa(CNPJ, '2025-06-01', '2025-06-30', { env, fetchImpl: fakeFetch as any })
    expect(r).toMatchObject({ estado: 'identificadas', nome: 'Empresa A', alcance: { de: '2022-01', ate: '2026-12', mesesRivais: 24 } })
    expect(r.totais).toEqual({ itens: 4, vitorias: 1, derrotas: 3, valorVencido: 50, valorConcorrentes: 900 })
    expect(r.derrotas).toHaveLength(1)
    expect(r.derrotas[0]).toMatchObject({ dia: '2025-06-20', posicao: 2, vencedor: { cnpj: '44555666000192', nome: 'Rival B' }, diferenca: 25 })
    expect(r.rivais[1]).toEqual({ cnpj: null, nome: 'Pessoa física', vezes: 1, valor: 100 })

    const tudo = await consultarDerrotasEmpresa(CNPJ, '2025-01-01', '2025-12-31', { env, fetchImpl: fakeFetch as any })
    expect(tudo.totais.itens).toBe(7)
    expect(tudo.derrotas.map((d: any) => d.posicao)).toEqual([2, 0])
    const fora = await consultarDerrotasEmpresa(CNPJ, '2024-01-01', '2024-12-31', { env, fetchImpl: fakeFetch as any })
    expect(fora.estado).toBe('sem_registros_periodo')
    const outraEmpresa = await consultarDerrotasEmpresa('44555666000192', '2025-01-01', '2025-12-31', { env, fetchImpl: fakeFetch as any })
    expect(outraEmpresa.estado).toBe('sem_registros')
  })

  it('formato da parte', () => {
    const k = chaveDerrotas(CNPJ)
    expect(parteValida({ [CNPJ]: empresa }, k)).toBe(true)
    expect(parteValida({ [CNPJ]: { ...empresa, m: [['2025-13', 1, 1, 0, 0, 0]] } }, k)).toBe(false)
    expect(parteValida({ [CNPJ]: { ...empresa, m: [['2025-06', 1, 1, 1, 0, 0]] } }, k)).toBe(false)
    expect(parteValida({ '123': empresa }, k)).toBe(false)
    expect(parteValida([], k)).toBe(false)
  })
})
