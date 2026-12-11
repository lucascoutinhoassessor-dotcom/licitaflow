import { afterEach, describe, expect, it, vi } from 'vitest'
import { criarHandlerPca } from './mercado-pca.js'
import { limparProtecoes } from './protecao.js'

const niteroi='28521748000159', goncalo='28636579000100'
const cfg={env:{SUPABASE_URL:'https://conta.invalid',SUPABASE_ANON_KEY:'fake',PCA_BUSCA_PRODUTO_PILOTO:'1'},
  validar:async ()=>'usuario-falso', autorizar:async()=>true, instante:()=>new Date('2026-12-09T18:00:00Z')}
const req={method:'GET',headers:{authorization:'Bearer fixture-token'},query:{org:'c5659ad9-bc73-4409-9d3c-7819fdee780a',ano:'2027',uf:'RJ',modo:'produto',nomeOrgao:'Prefeitura Municipal de Niterói'}}
const res=()=>({status:vi.fn().mockReturnThis(),setHeader:vi.fn(),json:vi.fn()})
const row=(cnpj:string,razaoSocial:string)=>({cnpj,razaoSocial,statusAtivo:true,esferaId:'M'})
const unidade={...row(niteroi,'MUNICIPIO DE NITEROI'),sequencialPca:1,anoPca:2027,codigoUnidade:'985865',nomeUnidade:'Prefeitura',esfera:'M',quantidade:22}
const item=(n:number)=>({...unidade,numeroItem:n,descricao:null,pdmDescricao:'FONE OUVIDO',dataDesejada:'2027-05-31',valorTotal:10000})
type Opcoes = { meta?: unknown, bloquear?: boolean, erro?: boolean, vetorInvalido?: boolean }
function fonte({meta={...unidade,uf:'RJ'},bloquear=false,erro=false,vetorInvalido=false}: Opcoes = {}) {
  return vi.fn(async (url: string) => {
    const u=new URL(url)
    expect(u.origin).toBe('https://pncp.gov.br')
    const p=u.pathname
    if(p.endsWith('/orgaos/')) {
      const nome=u.searchParams.get('razaoSocial'), pagina=Number(u.searchParams.get('pagina'))
      if (erro) return new Response(null,{status:503})
      if(vetorInvalido) return Response.json(Array.from({length:11},()=>row(niteroi,'MUNICIPIO DE NITEROI')))
      if (nome==='MUNICIPIO DE SAO GONCALO') return Response.json([row(goncalo,'MUNICIPIO DE SAO GONCALO')])
      expect(nome).toBe('MUNICIPIO DE NITEROI')
      if (pagina<3) return Response.json(Array.from({length:10},(_,i)=>row('28521748'+String(2+i+pagina*10).padStart(4,'0')+'00','MUNICIPIO DE NITEROI')))
      return Response.json([row(niteroi,'MUNICIPIO DE NITEROI')])
    }
    if (p.includes(goncalo)) return Response.json([])
    expect(p).toContain(niteroi)
    if(p.endsWith('/unidades')) return Response.json([unidade])
    if(p.endsWith('/1/consolidado')) return Response.json(meta)
    if(p.endsWith('/1/itens')) {
      if(bloquear) return new Response(null,{status:503})
      return Response.json(Array.from({length:22},(_,i)=>item(i+1)))
    }
    throw new Error('rota indevida')
  })
}
afterEach(()=> limparProtecoes())

describe('diretório oficial como fallback na busca nominal de PCA',()=>{
  it('prefeitura com acento normaliza o nome, prioriza a matriz após até três páginas, e mostra o PCA real por UF',async()=>{
    const fetcher=fonte(), r=res()
    await criarHandlerPca({...cfg,fetcher})(req,r)
    expect(r.status).not.toHaveBeenCalled()
    const resultado=r.json.mock.calls[0][0]
    expect(resultado).toMatchObject({estado:'parcial',dataColeta:'2026-12-09',totalPaginas:1})
    expect(resultado.orgaos).toHaveLength(1)
    const orgao=resultado.orgaos[0]
    expect(orgao).toMatchObject({ cnpj:niteroi,ufs:['RJ'],encontrados:22,itensLimitados:true })
    expect(orgao.referencias).toEqual([`https://pncp.gov.br/app/pca/${niteroi}/2027/1`])
    expect(orgao.itens).toHaveLength(12)
    expect(orgao.itens[0]).toMatchObject({descricao:'FONE OUVIDO',uf:'RJ',valorEstimado:10000})
    expect(fetcher).toHaveBeenCalledTimes(6)
    expect(fetcher.mock.calls.every(([url])=>!url.includes('/orgaos?'))).toBe(true)
  })
  it('não troca ausência de dados por zero quando São Gonçalo não retorna PCA',async()=>{
    const fetcher=fonte(), r=res()
    await criarHandlerPca({...cfg,fetcher})({...req,query:{...req.query,nomeOrgao:'São Gonçalo'}},r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({estado:'indisponivel',orgaos:[],dataColeta:null}))
    expect(fetcher.mock.calls[1][0]).toContain(goncalo)
  })
  it.each([{...unidade,uf:'SP'},{...unidade,uf:null},{...unidade,uf:'RJ',cnpj:goncalo}])('só aplica UF do plano oficial e rejeita metadados divergentes',async meta=>{
    const fetcher=fonte({meta}), r=res()
    await criarHandlerPca({...cfg,fetcher})(req,r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({estado:'indisponivel',orgaos:[]}))
    expect(fetcher.mock.calls.some(([url])=>url.includes('/1/itens'))).toBe(false)
  })
  it('não atribui compra nem total zero se plano verificado existe e a leitura dos itens falha',async()=>{
    const fetcher=fonte({bloquear:true}), r=res()
    await criarHandlerPca({...cfg,fetcher})(req,r)
    const resultado=r.json.mock.calls[0][0]
    expect(resultado.orgaos[0]).toMatchObject({cnpj:niteroi,itens:[],referencias:[`https://pncp.gov.br/app/pca/${niteroi}/2027/1`]})
    expect(resultado).not.toHaveProperty('totalNoRecorte')
  })
  it.each([fonte({erro:true}),fonte({vetorInvalido:true})])('trata erro e resposta fora do formato como fonte indisponível',async fetcher=>{
    const r=res()
    await criarHandlerPca({...cfg,fetcher})(req,r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({estado:'indisponivel',orgaos:[]}))
    expect(fetcher.mock.calls.every(([url])=>url.includes('/orgaos/?'))).toBe(true)
  })
  it('não acessa rede de órgãos em pesquisa só por produto, termo genérico, nem antes do gate',async()=>{
    const fetcher=fonte()
    await criarHandlerPca({...cfg,fetcher})({...req,query:{...req.query,nomeOrgao:'',termo:'fone'}},res())
    await criarHandlerPca({...cfg,fetcher})({...req,query:{...req.query,nomeOrgao:'Prefeitura'}},res())
    const r=res()
    await criarHandlerPca({...cfg,fetcher,autorizar:async()=>false})(req,r)
    expect(r.status).toHaveBeenCalledWith(403)
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('sugestões de órgãos independentes dos planos',()=>{
  const rioBonito='28741072000109', uff='28523215000106', estadual='42498600000171'
  const dados = [row(goncalo,'MUNICIPIO DE SAO GONCALO'),row(rioBonito,'MUNICIPIO DE RIO BONITO'),
    {...row(uff,'UNIVERSIDADE FEDERAL FLUMINENSE'),esferaId:'F'},
    {...row(estadual,'DEPARTAMENTO DE TRANSITO DO ESTADO DO RIO DE JANEIRO'),esferaId:'E'}]
  const solicitar = (q: Record<string,string>) => ({...req,query:{...req.query,...q}})
  it.each([
    ['São Gonçalo','M',goncalo],['Prefeitura de Rio Bonito','M',rioBonito],['UFF','F',uff],
    ['Departamento de Trânsito','E',estadual],
  ])('retorna %s na esfera %s sem procurar planos',async (nomeOrgao,esfera,cnpj)=>{
    const fetcher=vi.fn(async (url:string)=> {
      expect(new URL(url).pathname).toBe('/api/pncp/v1/orgaos/')
      return Response.json(new URL(url).searchParams.get('pagina') === '1' ? dados : [])
    })
    const r=res()
    await criarHandlerPca({...cfg,fetcher})(solicitar({modo:'orgaos',nomeOrgao,esfera}),r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({estado:'consultado',orgaos:[expect.objectContaining({cnpj,esfera})]}))
  })
  it('consulta Marinha como órgão federal, sem a restringir a municípios',async()=>{
    const fetcher=vi.fn(async(url:string)=>{
      const p=new URL(url)
      expect(p.searchParams.get('razaoSocial')).toBe('MARINHA')
      return Response.json(p.searchParams.get('pagina')==='1' ? [{...row('00394502000144','COMANDO DA MARINHA'),esferaId:'F'}] : [])
    })
    const r=res()
    await criarHandlerPca({...cfg,fetcher})(solicitar({modo:'orgaos',nomeOrgao:'Marinha',esfera:''}),r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({orgaos:[expect.objectContaining({nome:'COMANDO DA MARINHA',esfera:'F'})]}))
  })
  it('mantém o órgão visível quando a fonte de planos não retorna PCA',async()=>{
    const fetcher=vi.fn(async(url:string)=>new URL(url).pathname.endsWith('/unidades') ? new Response(null,{status:404}) : Response.json(dados[1]))
    const r=res()
    await criarHandlerPca({...cfg,fetcher})(solicitar({nomeOrgao:'',orgaoSelecionado:rioBonito}),r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({orgaos:[expect.objectContaining({cnpj:rioBonito,estadoOrgao:'sem_plano_retornado',itens:[]})]}))
  })
  it('consulta páginas adicionais, agrega sem limitar ao preview e mantém a indicação de parcialidade',async()=>{
    const fetcher=vi.fn(async(url:string)=>{
      const p=new URL(url)
      if(p.pathname.endsWith(niteroi)) return Response.json(row(niteroi,'MUNICIPIO DE NITEROI'))
      if(p.pathname.endsWith('/unidades')) return Response.json([{...unidade,quantidade:750}])
      if(p.pathname.endsWith('/consolidado')) return Response.json({...unidade,uf:'RJ'})
      const pag=Number(p.searchParams.get('pagina'))
      return Response.json(Array.from({length:200},(_,i)=>item((pag-1)*200+i+1)))
    }), r=res()
    await criarHandlerPca({...cfg,fetcher})(solicitar({nomeOrgao:'',orgaoSelecionado:niteroi}),r)
    const [orgao]=r.json.mock.calls[0][0].orgaos
    expect(orgao).toMatchObject({cnpj:niteroi,estadoOrgao:'parcial',encontrados:600,itensLimitados:true,resumo:{comValor:600}})
    expect(orgao.itens).toHaveLength(72)
    expect(fetcher.mock.calls.filter(([url])=>url.includes('/itens?'))).toHaveLength(3)
  })
  it('não consulta diretório nem planos selecionados sem liberação no Master',async()=>{
    const fetcher=vi.fn(), r=res(), h=criarHandlerPca({...cfg,fetcher,autorizar:async()=>false})
    await h(solicitar({modo:'orgaos',nomeOrgao:'Rio Bonito'}),r)
    await h(solicitar({nomeOrgao:'',orgaoSelecionado:rioBonito}),r)
    expect(r.status).toHaveBeenCalledTimes(2)
    expect(r.status).toHaveBeenLastCalledWith(403)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
