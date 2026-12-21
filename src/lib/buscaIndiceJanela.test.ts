import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pesquisarIndice, pesquisarOrgaos } from './buscaIndice'
import { filtrosExtras, type FiltrosOportunidades } from './filtrosOportunidades'

const { rpc, getSession } = vi.hoisted(() => ({ rpc: vi.fn(), getSession: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { auth: { getSession }, rpc } }))

const f:FiltrosOportunidades={...filtrosExtras,situacao:'abertas',inicio:'',fim:'',uf:'',modalidade:'6',
  aberturaDe:'2026-12-21',aberturaAte:'2026-12-21',incluirEncerradosNoIntervalo:true}
const basico={data:[],totalRegistros:0,totalPaginas:0}
const org='6524f875-ddf4-4e04-ab39-1c829baf789b'

beforeEach(()=>{
  rpc.mockReset(); getSession.mockResolvedValue({data:{session:{access_token:'fixture'}}})
})
afterEach(()=>vi.unstubAllGlobals())

describe('janela oficial por encerramento no cliente',()=>{
  it('envia filtro explícito, paginação e organização para busca e órgãos',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({...basico,criterioPrazo:'janela_encerramento'}))
      .mockResolvedValueOnce(Response.json({orgaos:[],criterioPrazo:'janela_encerramento'}))
    vi.stubGlobal('fetch',fetcher)
    await expect(pesquisarIndice(f,2,undefined,org)).resolves.toMatchObject({criterioPrazo:'janela_encerramento'})
    await expect(pesquisarOrgaos(f,undefined,org)).resolves.toEqual([])
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({filtros:f,pagina:2,org})
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({filtros:f,org})
    expect(rpc).not.toHaveBeenCalled()
  })
  it.each([200,409,503])('HTTP %s sem confirmação da janela não troca critério ou base',async(status)=>{
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json(basico,{status})))
    await expect(pesquisarIndice(f,1,undefined,org)).rejects.toThrow('intervalo de encerramento está indisponível')
    expect(rpc).not.toHaveBeenCalled()
  })
  it('não usa fallback sem sessão nem aceita a lista de órgãos de uma versão sem esse critério',async()=>{
    getSession.mockResolvedValueOnce({data:{session:null}})
    await expect(pesquisarIndice(f,1,undefined,org)).rejects.toThrow('intervalo de encerramento está indisponível')
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({orgaos:[]})))
    await expect(pesquisarOrgaos(f,undefined,org)).rejects.toThrow('intervalo de encerramento está indisponível')
    expect(rpc).not.toHaveBeenCalled()
  })
})
