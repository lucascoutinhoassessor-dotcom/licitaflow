import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listarAssistentesCentral, listarEmpresasCentral, listarOperacaoAssistente, salvarAssistenteCentral, erroCentral, type ConfigAssistente } from './centralAssistentes'

const fetchFalso = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabase: createClient('https://teste.invalid', 'chave-publica-de-teste', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchFalso },
  }) }
})

const empresa = { id: 'a', org_id: 'org-a', nome: 'Empresa A' }
const config: ConfigAssistente = { nome: ' LicitaForce ', status: 'desativado', personalidade: '', instrucoes: '',
  limite_diario: 15, ferramentas: ['oportunidades'], proativas: false, versao: 0 }

function retorno(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
function requisição(caminho: string, dados: unknown) {
  const [url, opcoes] = fetchFalso.mock.calls.at(-1)!
  expect(String(url)).toBe(`https://teste.invalid/rest/v1/rpc/${caminho}`)
  expect(opcoes.method).toBe('POST')
  expect(JSON.parse(opcoes.body)).toEqual(dados)
}

beforeEach(() => fetchFalso.mockReset())

describe('RPC da Central no Master (transporte Supabase real, rede simulada)', () => {
  it('lista empresas pelo RPC Master em vez de consultar diretamente tabela', async () => {
    fetchFalso.mockResolvedValueOnce(retorno([empresa]))
    expect(await listarEmpresasCentral()).toEqual([empresa])
    requisição('master_central_empresas', {})
  })
  it('consulta apenas o org selecionado', async () => {
    fetchFalso.mockResolvedValueOnce(retorno([]))
    await expect(listarAssistentesCentral(empresa.org_id)).resolves.toEqual([])
    requisição('master_central_assistentes', { p_org: 'org-a' })
  })
  it('envia a revisão para salvar, mantém o Radar separado e confirma empresa e revisão no retorno', async () => {
    const salvo = { id: 'id-assistente', org_id: empresa.org_id, empresa_id: empresa.id, ...config, versao: 4 }
    fetchFalso.mockResolvedValueOnce(retorno(salvo))
    expect(await salvarAssistenteCentral(empresa, { ...config, versao: 3 })).toEqual(salvo)
    requisição('master_salvar_assistente', { p_empresa: 'a', p_config: { ...config, nome: 'LicitaForce', versao: 3 } })
  })
  it('não confirma uma revisão inesperada ou resposta de outra empresa', async () => {
    fetchFalso.mockResolvedValueOnce(retorno({ id: 'id', org_id: 'org-b', empresa_id: 'b', versao: 1 }))
      .mockResolvedValueOnce(retorno({ id: 'id', org_id: 'org-a', empresa_id: 'a', versao: 3 }))
    await expect(salvarAssistenteCentral(empresa, config)).rejects.toThrow('não confirmou')
    await expect(salvarAssistenteCentral(empresa, config)).rejects.toThrow('não confirmou')
  })
  it('lê somente a evidência da empresa selecionada e não transforma aceitação em entrega', async () => {
    const linha = { id: 'evento', criado_em: '2026-12-20T19:00:00Z', ferramenta: 'oportunidades',
      marcos: { envio_aceito: '2026-12-20T19:00:02Z' }, entrega_solicitante_em: null, leitura_solicitante_em: null }
    fetchFalso.mockResolvedValueOnce(retorno([linha]))
    expect(await listarOperacaoAssistente(empresa.id)).toEqual([linha])
    requisição('master_central_operacao', { p_empresa: empresa.id })
  })
  it('separa erros de autenticação, permissão, ambiente não migrado e conflito', async () => {
    fetchFalso.mockResolvedValueOnce(retorno({ code: 'PGRST301', message: 'JWT expired' }, 401))
    await expect(listarEmpresasCentral().catch(e => erroCentral(e, 'leitura'))).resolves.toMatch(/sessão do Master expirou/)
    expect(erroCentral({ code: '42501' }, 'leitura')).toMatch(/permissão/)
    expect(erroCentral({ code: 'PGRST202' }, 'leitura')).toMatch(/não está disponível/)
    expect(erroCentral({ code: '40001' }, 'salvar')).toMatch(/mudou/)
  })
})
