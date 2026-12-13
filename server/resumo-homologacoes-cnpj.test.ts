import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from './resultados.js'
import { limparProtecoes } from './protecao.js'
import { resumoHomologacoesCnpj, validarIntervaloResumo } from './resumo-homologacoes-cnpj.js'
import { periodoRecenteEmpresa } from '../src/lib/periodoEmpresa'

const cnpj='55699379000161', de='2025-12-10', ate='2026-12-10', org='f32da2da-1347-4ce6-ad82-0962d4d25ea8'
const ativo={niFornecedor:cnpj,situacaoCompraItemResultadoId:1,numeroControlePNCPCompra:'07954480000179-1-000009/2026',
  dataResultadoPncp:'2026-11-10T00:00:00',valorTotalHomologado:736,numeroItemPncp:21,unidadeOrgaoUfSigla:'RJ'}
const req={method:'GET',headers:{authorization:'Bearer local'},query:{perfil:'busca-homologacoes-v1',org,cnpj,de,ate,uf:''}}
const res=()=>({setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()})
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();limparProtecoes()})

describe('homologações dos últimos 12 meses na busca por CNPJ',()=>{
  it('conta identificadores únicos, não confunde reserva nem cancelamento e filtra UF',()=>{
    const todos=[ativo,{...ativo,numeroControlePNCPCompra:'07954480000179-1-9/2026'},
      {...ativo,numeroItemPncp:22,valorTotalHomologado:1.23,unidadeOrgaoUfSigla:'SP'},
      {...ativo,numeroItemPncp:23,ordemClassificacaoSrp:2},
      {...ativo,numeroItemPncp:24,dataCancelamentoPncp:'2026-11-10'},
      {...ativo,numeroItemPncp:25,dataResultadoPncp:'2025-11-03'},
      {...ativo,numeroItemPncp:26,niFornecedor:'11222333000144'},
      {...ativo,numeroItemPncp:27,valorTotalHomologado:990},
      {...ativo,numeroItemPncp:27,valorTotalHomologado:991}]
    expect(resumoHomologacoesCnpj(todos,cnpj,de,ate,'RJ')).toEqual({compras:1,itens:2,itensComValor:1,valor:736})
    expect(resumoHomologacoesCnpj(todos,cnpj,de,ate,'SP')).toEqual({compras:1,itens:1,itensComValor:1,valor:1.23})
    expect(resumoHomologacoesCnpj(todos,cnpj,de,ate,'MG')).toEqual({compras:0,itens:0,itensComValor:0,valor:null})
    expect(resumoHomologacoesCnpj(todos,cnpj,de,ate)).toEqual({compras:1,itens:3,itensComValor:2,valor:737.23})
  })
  it('usa a mesma data de Brasília da ficha e trata ano bissexto',()=>{
    expect(periodoRecenteEmpresa(1,new Date('2026-12-11T01:00:00Z'))).toEqual({de,ate})
    expect(periodoRecenteEmpresa(1,new Date('2024-02-29T15:00:00Z'))).toEqual({de:'2023-02-28',ate:'2024-02-29'})
    expect(validarIntervaloResumo('2025-02-29','2025-04-01')).toBe(false)
    expect(validarIntervaloResumo('2024-01-01','2025-01-02')).toBe(false)
  })
  it('exige sessão e organização liberada e mantém contratos e ordenação intocados',async()=>{
    vi.stubEnv('SUPABASE_URL','https://fixture.example')
    vi.stubEnv('SUPABASE_ANON_KEY','test')
    const fonte=vi.fn()
    vi.stubGlobal('fetch',fonte)
    let s=res(); await handler({...req,headers:{}},s)
    expect(s.status).toHaveBeenCalledWith(401);expect(fonte).not.toHaveBeenCalled()
    fonte.mockResolvedValueOnce(Response.json({id:'local'}))
      .mockResolvedValueOnce(Response.json({'analise-empresas':'liberado','recurso-analise-detalhes-empresa':'oculto'}))
    s=res();await handler(req,s);expect(s.status).toHaveBeenCalledWith(403)
    fonte.mockResolvedValueOnce(Response.json({id:'local'}))
      .mockResolvedValueOnce(Response.json({'analise-empresas':'liberado'}))
      .mockResolvedValueOnce(Response.json({resultado:[ativo,ativo],totalPaginas:1}))
    s=res();await handler(req,s)
    expect(s.setHeader).toHaveBeenCalledWith('Cache-Control','no-store')
    expect(s.json).toHaveBeenCalledWith(expect.objectContaining({cnpj,de,ate,uf:'',compras:1,itens:1,itensComValor:1,valor:736,incompleto:false,escopoModalidades:expect.objectContaining({restrito:false,parcial:false})}))
    expect(fonte.mock.calls.at(-1)?.[0]).toContain('niFornecedor='+cnpj)
    expect(fonte.mock.calls.at(-1)?.[0]).not.toContain('modulo-contratos')
  })
  it('o total anual não inclui modalidades ocultas e marca desconhecidas como parcial',async()=>{
    vi.stubEnv('SUPABASE_URL','https://fixture.example');vi.stubEnv('SUPABASE_ANON_KEY','test')
    const permitida={...ativo,modalidadeIdPncp:6}
    const oculta={...ativo,numeroControlePNCPCompra:'07954480000179-1-000010/2026',modalidadeIdPncp:8,valorTotalHomologado:9900}
    vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
      if(url.endsWith('/auth/v1/user'))return Response.json({id:'local'})
      if(url.endsWith('/rpc/modulos_da_org'))return Response.json({'analise-empresas':'liberado','modalidade-6':'liberado','modalidade-8':'oculto'})
      return Response.json({resultado:[permitida,oculta],totalPaginas:1})
    }))
    const s=res();await handler(req,s)
    expect(s.json).toHaveBeenCalledWith(expect.objectContaining({itens:1,compras:1,valor:736,escopoModalidades:{liberadas:[6],restrito:true,parcial:false}}))
  })
  it('reporta parcial quando fonte ultrapassa o limite e não converte erro em zero',async()=>{
    vi.stubEnv('SUPABASE_URL','https://fixture.example');vi.stubEnv('SUPABASE_ANON_KEY','test')
    let falha=false
    const f=vi.fn(async(url:string)=>{
      if(url.endsWith('/auth/v1/user'))return Response.json({id:'local'})
      if(url.endsWith('/rest/v1/rpc/modulos_da_org'))return Response.json({'analise-empresas':'liberado'})
      return falha?new Response('',{status:503}):Response.json({resultado:[ativo],totalPaginas:25})
    })
    vi.stubGlobal('fetch',f)
    let s=res();await handler(req,s);expect(s.json).toHaveBeenCalledWith(expect.objectContaining({incompleto:true,itens:1}))
    falha=true;s=res();await handler(req,s)
    expect(s.status).toHaveBeenCalledWith(502);expect(s.json).toHaveBeenCalledWith(expect.not.objectContaining({itens:0}))
  })
})
