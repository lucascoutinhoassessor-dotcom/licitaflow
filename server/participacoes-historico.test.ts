import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from './resultados.js'
import { consultarHistoricoEmpresa } from './participacoes-historico.js'
import { limparProtecoes } from './protecao.js'

const cnpj='35230250000100'
const org='c5659ad9-bc73-4409-9d3c-7819fdee780a'
const recurso='recurso-analise-participacoes-empresa'
const response=()=>({setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()})
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();limparProtecoes()})

describe('acervo histórico federal por CNPJ',()=>{
  it('confere a data exata e realiza a contagem de compras distintas nos quatro arquivos públicos conciliados',async()=>{
    const tudo=await consultarHistoricoEmpresa(cnpj,'2024-01-01','2024-12-31')
    expect(tudo).toMatchObject({estado:'identificadas',alcance:{de:'2024-01-02',ate:'2024-04-05'},contagens:{
      compras:8,itens:264,itensNaoMarcadosVencedor:264,itensMarcadosVencedor:0,comprasMarcadasVencedor:0}})
    const parte=await consultarHistoricoEmpresa(cnpj,'2024-02-01','2024-02-29')
    expect(parte).toMatchObject({meses:[{mes:'2024-02',de:'2024-02-01',ate:'2024-02-29'}],contagens:{compras:1,itens:233}})
    expect(tudo).not.toHaveProperty('desclassificacoes')
    expect(tudo).not.toHaveProperty('inabilitacoes')
    expect(tudo).not.toHaveProperty('outrasEmpresas')
  })
  it('distingue recorte sem cobertura, CNPJ válido sem registro, e input inválido',async()=>{
    await expect(consultarHistoricoEmpresa(cnpj,'2026-01-01','2026-12-31')).resolves.toMatchObject({estado:'fora_cobertura',meses:[],contagens:null})
    await expect(consultarHistoricoEmpresa('26587509000176','2024-01-02','2024-01-31')).resolves.toMatchObject({estado:'sem_registros',contagens:null})
    await expect(consultarHistoricoEmpresa('35230250000101','2024-01-01','2024-12-31')).rejects.toMatchObject({status:400})
    await expect(consultarHistoricoEmpresa(cnpj,'2024-02-30','2024-12-31')).rejects.toMatchObject({status:400})
  })
  it('passa pelo handler real com sessão, organização e liberação efetiva, sem API externa de compras',async()=>{
    vi.stubEnv('SUPABASE_URL','http://fixture.test')
    vi.stubEnv('SUPABASE_ANON_KEY','anon')
    const fetcher=vi.fn()
    vi.stubGlobal('fetch',fetcher)
    const req={method:'GET',headers:{authorization:'Bearer local'},query:{perfil:'participacoes-historico-v1',cnpj,org,de:'2024-01-01',ate:'2024-12-31'}}
    let r=response()
    await handler({...req,headers:{}},r)
    expect(r.status).toHaveBeenCalledWith(401)
    expect(fetcher).not.toHaveBeenCalled()
    fetcher.mockResolvedValueOnce(Response.json({id:'fixture-user'}))
      .mockResolvedValueOnce(Response.json({'analise-empresas':'liberado',[recurso]:'oculto'}))
    r=response()
    await handler(req,r)
    expect(r.status).toHaveBeenCalledWith(403)
    fetcher.mockResolvedValueOnce(Response.json({id:'fixture-user'}))
      .mockResolvedValueOnce(Response.json({'analise-empresas':'liberado',[recurso]:'liberado'}))
    r=response()
    await handler(req,r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({estado:'identificadas',contagens:expect.objectContaining({compras:8,itens:264})}))
    expect(r.setHeader).toHaveBeenCalledWith('Cache-Control','no-store')
    expect(fetcher.mock.calls.map(x=>x[0])).toEqual([
      'http://fixture.test/auth/v1/user','http://fixture.test/rest/v1/rpc/modulos_da_org',
      'http://fixture.test/auth/v1/user','http://fixture.test/rest/v1/rpc/modulos_da_org',
    ])
  })
})
