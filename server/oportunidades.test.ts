import {afterEach,describe,expect,it,vi} from 'vitest'
vi.mock('./turso.js', async importOriginal => ({ ...await importOriginal<typeof import('./turso.js')>(), clienteTurso: () => ({}), buscarTurso: vi.fn(), coletarRodada: vi.fn(), FiltroInvalido: class extends Error {}, CotaTurso: class extends Error {}, BloqueioTurso: class extends Error {} }))
vi.mock('./mercados.js', () => ({ buscarAnuncios: vi.fn().mockResolvedValue({ anuncios: [], total: 0 }), coletarMercados: vi.fn(), importarCaixa: vi.fn() }))
import handler, { criarHandler } from './oportunidades.js'
import { buscarTurso } from './turso.js'
import { buscarAnuncios } from './mercados.js'
afterEach(()=>vi.unstubAllGlobals())
describe('retirada da varredura durante consultas',()=>{
 it('encerra o endpoint antigo sem chamar a fonte externa',()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch)
  const res={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}
  handler({method:'GET',query:{pagina:'1',codigoModalidadeContratacao:'6'}},res)
  expect(res.status).toHaveBeenCalledWith(410);expect(fetch).not.toHaveBeenCalled()
 })
})

describe('isolamento dos mercados avulsos', () => {
 it('ignora origem=editais de telas antigas e consulta somente anúncios mesmo com configuração antiga', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ editais: true, termos: 'veiculo' }) })
  const executar = criarHandler({ fetcher, env: { SUPABASE_URL: 'https://teste.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'servico' }, validarSessao: async () => 'usuario-mercados' })
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() }
  await executar({ method: 'POST', query: { acao: 'turso-mercado' }, headers: { authorization: 'Bearer teste-mercados' }, body: { org: '11111111-1111-1111-1111-111111111111', modulo: 'veiculos', origem: 'editais' } }, res)
  expect(buscarAnuncios).toHaveBeenCalledWith({}, expect.objectContaining({ modulo: 'veiculos' }))
  expect(buscarTurso).not.toHaveBeenCalled()
  expect(res.json).toHaveBeenCalledWith({ anuncios: [], total: 0 })
 })
})
