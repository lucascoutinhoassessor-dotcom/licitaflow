import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'
import { criarHandler } from './oportunidades.js'
import { ESQUEMA } from './turso.js'
import { buscarResumoSeguro } from '../src/lib/resumoEditaisResiliente'
import { lerPaginaItensPublicadosHoje } from '../src/lib/itensPublicadosHoje'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')
const org='12345678-1234-1234-1234-123456789abc'
const outroOrg='12345678-1234-1234-1234-123456789abd'
const dia='2026-12-21'
type Arg={type:string,value:string|number}
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()})

it('integra card, filtros autorizados e duas páginas dos itens no handler real',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-22T02:55:00.000Z'))
  vi.spyOn(console,'warn').mockImplementation(()=>{})
  const db = new DatabaseSync(':memory:')
  for(const sql of ESQUEMA) db.exec(sql)
  function comprar(seq:number,n:number,portal:string,modalidade:number,cnpj='12345678000190'){
    const controle=`${cnpj}-1-${String(seq).padStart(6,'0')}/2026`
    db.prepare("insert into editais(controle,cnpj,ano,sequencial,modalidade,portal,uf,orgao_cnpj,orgao_nome,publicacao,coletado_em,compra,itens_completos,quantidade_itens) values(?,?,2026,?,?,?,'RJ',?,'Órgão','2026-12-22T02:30:00.000Z','2026-12-22T02:31:00.000Z','{}',1,?)").run(controle,cnpj,seq,modalidade,portal,cnpj,n)
    for(let i=1;i<=n;i++) db.prepare("insert into itens(controle,numero,descricao) values(?,?,?)").run(controle,i,'Descrição oficial')
  }
  comprar(1,23,'comprasnet',6)
  comprar(2,2,'pcp',6)
  comprar(3,3,'comprasnet',8)
  comprar(4,5,'comprasnet',6,'00360305000104')
  comprar(5,7,'caixa',6)
  let falhar=false, bloquearFiltro=false, lerBanco=0, chamadas=0
  const fetcher=async(url:string,init:{body:string})=>{
    if(url.endsWith('/modulos_da_org')){
      const solicitada=JSON.parse(init.body).p_org
      if(solicitada!==org&&solicitada!==outroOrg)return new Response('',{status:403})
      return Response.json({'modalidade-6':'liberado','modalidade-8':'oculto','portal-oportunidades-pcp':'oculto','portal-oportunidades-caixa':'oculto', 'filtro-publicacao':bloquearFiltro?'oculto':'liberado'})
    }
    expect(url).toMatch(/\/v2\/pipeline$/)
    lerBanco++
    const comandos=JSON.parse(init.body).requests.filter((x:{type:string})=>x.type==='execute')
    return Response.json({results:[...comandos.map(({stmt}:{stmt:{sql:string,args:Arg[]}})=>{
      expect(stmt.sql).toMatch(/^select\b/i)
      if(falhar&&stmt.sql.includes('cross join itens'))return {type:'error',error:{code:'SQLITE_ERROR',message:'credencial-interna'}}
      const preparacao=db.prepare(stmt.sql)
      const linhas=preparacao.all(...(stmt.args??[]).map(a=>a.type==='integer'||a.type==='float'?Number(a.value):a.value))
      const nomes=preparacao.columns().map(c=>c.name)
      return {type:'ok',response:{result:{cols:nomes.map(name=>({name})),rows:linhas.map(l=>nomes.map(nome=>{
        const valor=l[nome]
        return valor===null?{type:'null'}:typeof valor==='number'?
          {type:Number.isInteger(valor)?'integer':'float',value:Number.isInteger(valor)?String(valor):valor}:{type:'text',value:valor}
      }))}}}
    }),{type:'ok'}]})
  }
  const handler=criarHandler({env:{VITE_SUPABASE_URL:'https://supabase.fixture',VITE_SUPABASE_ANON_KEY:'fake',
    TURSO_DATABASE_URL:'https://itens-rota.fixture',TURSO_AUTH_TOKEN:'fake'},fetcher,
    validarSessao:async(_b:string,_a:string,token:string)=>(token==='Bearer fixture-a'||token==='Bearer fixture-a-novo')?'u-a':token==='Bearer fixture-b'?'u-b':null})
  const porHttp=async(path:string,init?:RequestInit)=>{
    chamadas++
    const u=new URL(path,'https://app.fixture')
    const h=new Headers(init?.headers)
    const estado={http:200,json:null as unknown,headers:new Headers()}
    const res={setHeader:(k:string,v:string)=>estado.headers.set(k,v),status:(n:number)=>{estado.http=n;return res},json:(x:unknown)=>{estado.json=x}}
    await handler({method:'GET',headers:{authorization:h.get('authorization')??''},query:Object.fromEntries(u.searchParams)},res)
    expect(estado.headers.get('cache-control')).toBe('no-store')
    return Response.json(estado.json,{status:estado.http,headers:estado.headers})
  }
  const p={usuario:'u-a',org,dia,termos:'',mods:'6,8',portais:'comprasnet,caixa,pcp',signal:new AbortController().signal,
    sessao:async()=>({id:'u-a',token:'fixture-a'}),fetcher:porHttp as typeof fetch}
  const op=(cursor:string|null)=>({paginacaoItens:{cursor}})
  const listar=async(cursor:string|null)=>lerPaginaItensPublicadosHoje(await buscarResumoSeguro({...p,...op(cursor)}),dia)
  try {
    const card=await buscarResumoSeguro(p)
    expect(card).toMatchObject({itens:23,editais:1})
    const a=await listar(null)
    expect(a.itens).toHaveLength(20)
    expect(a.itens[0]).toMatchObject({numero:23,editalHref:'/app/oportunidades/12345678000190/2026/1'})
    const b=await listar(a.proximo)
    expect(b.itens.map(i=>i.numero)).toEqual([3,2,1])
    expect(b.proximo).toBeNull()
    const n=lerBanco,c=chamadas
    await expect(buscarResumoSeguro({...p,...op(null),sessao:async()=>({id:'u-b',token:'fixture-b'})})).rejects.toMatchObject({tipo:'sessao'})
    expect(chamadas).toBe(c)
    await expect(buscarResumoSeguro({...p,...op(null),org:'12345678-1234-1234-1234-123456789abe'})).rejects.toMatchObject({tipo:'sessao'})
    await expect(buscarResumoSeguro({...p,...op(a.proximo),usuario:'u-b',sessao:async()=>({id:'u-b',token:'fixture-b'})})).rejects.toBeDefined()
    await expect(buscarResumoSeguro({...p,...op(a.proximo),org:outroOrg})).rejects.toBeDefined()
    await expect(buscarResumoSeguro({...p,...op(a.proximo),mods:'8'})).rejects.toBeDefined()
    expect(lerBanco).toBe(n)
    bloquearFiltro=true
    await expect(buscarResumoSeguro({...p,...op(null),sessao:async()=>({id:'u-a',token:'fixture-a-novo'})})).rejects.toMatchObject({tipo:'sessao'})
    expect(lerBanco).toBe(n)
    bloquearFiltro=false
    expect(lerPaginaItensPublicadosHoje(await buscarResumoSeguro({...p,...op(null),mods:'8'}),dia)).toEqual({data:dia,itens:[],proximo:null})
    falhar=true
    await expect(listar(null)).rejects.toMatchObject({tipo:'temporario'})
    falhar=false
    vi.setSystemTime(new Date('2026-12-22T03:00:00.000Z'))
    await expect(listar(null)).rejects.toBeDefined()
    expect(lerPaginaItensPublicadosHoje(await buscarResumoSeguro({...p,...op(null),dia:'2026-12-22'}),'2026-12-22')).toEqual({data:'2026-12-22',itens:[],proximo:null})
  } finally { db.close() }
})
