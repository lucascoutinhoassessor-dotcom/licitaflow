import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buscarIndicePca, lerIndicePca, prepararIndicePca } from './mercado-pca-produto.js'
import { criarHandlerPca, lerConsultaPca } from './mercado-pca.js'
import { limparProtecoes } from './protecao.js'
const base = { id:'42498733000148/2027/1/1', descricao:'NEFROLOGIA - HEMODIÁLISE', orgao:'Rio de Janeiro', uf:'RJ', esfera:'M', dataDesejada:'2027-01-01', valorEstimado:2836251.99 }
const seed = { versao:1, fonte:'PNCP/PCA', escopo:'parcial',dataColeta:'2026-12-09', itens:[
  base, {...base,id:'46523239000147/2027/1/1',uf:'SP',descricao:'Materiais de consumo para audiências públicas',valorEstimado:null},
  {...base,id:'42498733000148/2027/2/2',uf:null,dataDesejada:null},
  {...base,id:'42498733000148/2027/1/3',dataDesejada:'2026-12-08'},
]}
const org='c5659ad9-bc73-4409-9d3c-7819fdee780a'
const req = { method:'GET', headers:{authorization:'Bearer teste'}, query:{org, ano:'2027', termo:'Hemodialise', uf:'RJ', modo:'produto'} }
const resp = () => ({status:vi.fn().mockReturnThis(),setHeader:vi.fn(),json:vi.fn()})
afterEach(() => limparProtecoes())
describe('PCA por produto/serviço sem identificador do órgão', () => {
  it('valida palavra, estado e modo; não aceita tentativa de URL ou UF múltipla', () => {
    expect(lerConsultaPca(req.query)).toMatchObject({ modo:'produto', ano:2027, termo:'Hemodialise',uf:'RJ' })
    expect(() => lerConsultaPca({...req.query,uf:'XX'})).toThrow('Estado inválido')
    expect(() => lerConsultaPca({...req.query,uf:['RJ','SP']})).toThrow('Estado inválido')
    expect(() => lerConsultaPca({...req.query,termo:'&'})).toThrow('termo de pesquisa')
    expect(() => lerConsultaPca({...req.query,cnpjs:'42498733000148'})).toThrow('Filtros')
  })
  it('retorna tanto materiais quanto serviços; UF é da unidade e não presume UF faltante', () => {
    const ix=prepararIndicePca(seed)
    const f={ano:2027,termo:'hemodialise',esfera:'',uf:'',org}
    const r=buscarIndicePca(ix,f,'2026-12-09')
    expect(r.orgaos.flatMap(x => x.itens.map(i => i.uf))).toEqual(['RJ',null])
    expect(buscarIndicePca(ix,{...f,uf:'RJ'},'2026-12-09').orgaos).toHaveLength(1)
    expect(buscarIndicePca(ix,{...f,uf:'SP'},'2026-12-09').orgaos).toHaveLength(0)
    expect(buscarIndicePca(ix,{...f,termo:'materiais consumo audiências',uf:'SP'},'2026-12-09').orgaos[0]?.itens[0]).toMatchObject({uf:'SP',valorEstimado:null,url:'https://pncp.gov.br/app/pca/46523239000147/2027/1'})
  })
  it('aceita só UF ou órgão, filtra nome/CNPJ e agrupa planos sem duplicar órgãos antes de paginar', () => {
    const planos = Array.from({length:11}, (_,i) => ({id:`500000000000${String(i).padStart(2,'0')}/2027/1`, uf:'RJ', esfera:'M', orgao:`Exemplo ${i}`}))
    const ix=prepararIndicePca({...seed,planos})
    const f={ano:2027,termo:'',uf:'RJ',esfera:'',nomeOrgao:'',pagina:1}
    const p1=buscarIndicePca(ix,f,'2026-12-09'), p2=buscarIndicePca(ix,{...f,pagina:2},'2026-12-09')
    expect(p1).toMatchObject({estado:'parcial',pagina:1,totalPaginas:2})
    expect(p2).toMatchObject({estado:'parcial',pagina:2,totalPaginas:2})
    expect(p1.orgaos).toHaveLength(10)
    expect(p2.orgaos).toHaveLength(2)
    expect([...p1.orgaos,...p2.orgaos].map(o=>o.cnpj)).toEqual([...new Set([...p1.orgaos,...p2.orgaos].map(o=>o.cnpj))])
    expect(p1.orgaos[0]).toMatchObject({nome:'Exemplo 0',encontrados:0,itens:[]})
    expect(buscarIndicePca(ix,{...f,nomeOrgao:'Prefeitura do Rio de Janeiro'},'2026-12-09').orgaos.map(o=>o.cnpj)).toEqual(['42498733000148'])
    expect(buscarIndicePca(ix,{...f,nomeOrgao:'42.498.733/0001-48'},'2026-12-09').orgaos.map(o=>o.cnpj)).toEqual(['42498733000148'])
    expect(buscarIndicePca(ix,{...f,uf:'AC'},'2026-12-09')).toMatchObject({estado:'indisponivel',totalPaginas:null})
    expect(lerConsultaPca({...req.query,termo:'',uf:'RJ',pagina:'2'})).toMatchObject({uf:'RJ',pagina:2})
    expect(lerConsultaPca({...req.query,termo:'',uf:'',esfera:''})).toMatchObject({modo:'produto',uf:'',termo:'',esfera:''})
    expect(lerConsultaPca({...req.query,termo:'',uf:'',esfera:'F'})).toMatchObject({modo:'produto',esfera:'F'})
    expect(() => lerConsultaPca({...req.query,pagina:'2501'})).toThrow('Página inválida')
  })
  it('não expõe total, não aceita amostra corrompida nem interpreta ausência de índice como zero', async () => {
    expect(buscarIndicePca(null,{ ano:2027, termo:'papel', uf:'', esfera:'' },'2026-12-09')).toMatchObject({ estado:'indisponivel', dataColeta:null, orgaos:[], totalPaginas:null })
    const f={ ano:2027, termo:'papel', uf:'', esfera:'' }
    const r=buscarIndicePca(prepararIndicePca(seed),f,'2026-12-09')
    expect(r).toMatchObject({ estado:'parcial', orgaos:[] })
    expect(r).not.toHaveProperty('totalNoRecorte')
    expect(prepararIndicePca({...seed,itens:[base,base]})).toBeNull()
    expect(prepararIndicePca({...seed,itens:[{...base,uf:'XY'}]})).toBeNull()
    expect(prepararIndicePca({...seed,itens:[{...base,dataDesejada:'2027-02-30'}]})).toBeNull()
    expect(prepararIndicePca({...seed,escopo:'nacional'})).toBeNull()
    expect(await lerIndicePca('/definitely/no/licitaforce-snapshot.json')).toBeNull()
  })
  it('mantém gate de organização e opt-in no servidor, e consulta índice sem acessar PNCP ao vivo', async () => {
    const diretorio=await mkdtemp(join(tmpdir(),'pca-produto'))
    const arquivo=join(diretorio,'snapshot.json')
    await writeFile(arquivo,JSON.stringify(seed))
    const fetcher=vi.fn(async () => new Response(null,{status:503}))
    const validar=vi.fn(async () => 'teste'), autorizar=vi.fn(async () => true)
    const env={SUPABASE_URL:'http://localhost',SUPABASE_ANON_KEY:'fake',PCA_BUSCA_SNAPSHOT_PATH:arquivo}
    const cfg={env, validar,autorizar, fetcher,instante:()=>new Date('2026-12-09T18:00:00Z')}
    const rotina=criarHandlerPca({...cfg,env:{...env,PCA_BUSCA_PRODUTO_PILOTO:'1'}})
    let r=resp()
    await rotina({...req,headers:{}},r)
    expect(r.status).toHaveBeenCalledWith(401)
    r=resp(); autorizar.mockResolvedValueOnce(false)
    await rotina(req,r)
    expect(r.status).toHaveBeenCalledWith(403)
    r=resp(); await criarHandlerPca(cfg)(req,r)
    expect(r.status).toHaveBeenCalledWith(503)
    r=resp(); await rotina(req,r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ estado:'parcial', orgaos:[expect.objectContaining({itens:[expect.objectContaining({id:base.id})]})] }))
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('exploração sem palavra-chave', () => {
  it('oferece estados e esferas de planos verificados e não requer CNPJ', async () => {
    const dir = await mkdtemp(join(tmpdir(),'pca-facetas-'))
    const arquivo = join(dir,'indice.json')
    await writeFile(arquivo, JSON.stringify({...seed,planos:[
      {id:'50000000000001/2027/1',uf:'TO',esfera:'F',orgao:'Exemplo Federal'},
      {id:'50000000000002/2027/1',uf:'AL',esfera:'E',orgao:'Exemplo Estadual'},
      {id:'50000000000002/2027/2',uf:'AL',esfera:'E',orgao:'Exemplo Estadual'},
    ]}))
    const fetcher = vi.fn()
    const h = criarHandlerPca({env:{SUPABASE_URL:'https://local.invalid',SUPABASE_ANON_KEY:'teste',PCA_BUSCA_PRODUTO_PILOTO:'1',PCA_BUSCA_SNAPSHOT_PATH:arquivo},fetcher,validar:async()=> 'teste',autorizar:async()=>true,instante:()=>new Date('2026-12-09T15:00:00Z')})
    const r=resp()
    await h({...req,query:{...req.query,uf:'',termo:''}},r)
    const amplo=r.json.mock.calls[0][0]
    expect(amplo.orgaos).toHaveLength(4)
    expect(amplo.facetas).toMatchObject({ufs:expect.arrayContaining([{id:'AL',orgaos:1},{id:'TO',orgaos:1}]),esferas:expect.arrayContaining([{id:'F',orgaos:1},{id:'E',orgaos:1},{id:'M',orgaos:2}])})
    const soEsfera=resp()
    await h({...req,query:{...req.query,termo:'',uf:'',esfera:'E'}},soEsfera)
    expect(soEsfera.json.mock.calls[0][0]).toMatchObject({orgaos:[expect.objectContaining({nome:'Exemplo Estadual'})],facetas:{ufs:[{id:'AL',orgaos:1}]}})
    expect(fetcher).not.toHaveBeenCalled()
    expect(()=>lerConsultaPca({org,ano:'2027',cnpjs:''})).toThrow('CNPJs')
  })
})
