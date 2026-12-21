import { afterEach, describe, expect, it, vi } from 'vitest'
import { criarHandler } from './oportunidades.js'
import { criarCacheResumoHoje } from './resumo-hoje-cache.js'
import { montarFiltros, recorteResumoHoje, resumoHojeParcial } from './turso.js'
import { createRequire } from 'node:module'

const env0={VITE_SUPABASE_URL:'https://supabase.test',VITE_SUPABASE_ANON_KEY:'publica',TURSO_AUTH_TOKEN:'segredo-ficticio'}
const rDoc={editais:304,itens:1206,editaisComItens:5,servicos:23,materiais:74,ate50mil:0,ate250mil:6,acima250mil:1,naoDivulgado:30,valorTotal:123.5}
const org='12345678-1234-1234-1234-123456789abc'
const result = (regs:Record<string,string|number|null>[], cols=Object.keys(regs[0]??{}))=>({
  type:'ok',response:{result:{cols:cols.map(name=>({name})),rows:regs.map(r=>cols.map(nome=>{
    const v=r[nome]
    return typeof v==='number'?{type:Number.isInteger(v)?'integer':'float',value:Number.isInteger(v)?String(v):v}:
      v===null?{type:'null'}:{type:'text',value:v}
  }))}},
})
const erro={type:'error',error:{code:'SQLITE_ERROR',message:'SQL select token privado nunca no log'}}
const nunca=()=>new Promise<Response>(()=>{})
type Stmt = {sql:string;args:{type:string;value:string}[]}
function preparar(acao:string, opt:{grupoFalha?:'ufs'|'principal';travar?:'suplemento'|'perfil'|'todos'; perfil?:number; negarOrg?:boolean; lido?:Record<string,string|number>; tempos?:Partial<Record<'principal'|'suplemento'|'perfil',number>>; ignorarAbortPerfil?:boolean; instânciaÚnica?:boolean}={}) {
  const lotes:Stmt[][]=[]
  const cancelamentosPerfil:number[]=[]
  const fetcher=vi.fn(async(url:string, init:{body:string;signal?:AbortSignal})=>{
    if(url.includes('/modulos_da_org'))return opt.negarOrg?new Response('',{status:403}):Response.json({
      'modalidade-6':'liberado','modalidade-8':'oculto','portal-oportunidades-pcp':'oculto',
    })
    expect(url).toMatch(/\/v2\/pipeline$/)
    const comandos=JSON.parse(init.body).requests.filter((s:{type:string})=>s.type==='execute').map((s:{stmt:Stmt})=>s.stmt) as Stmt[]
    lotes.push(comandos)
    expect(comandos.every(x=>/^select\b/.test(x.sql))).toBe(true)
    const tipo=comandos[0]?.sql.includes('as editais')?'principal':comandos[0]?.sql.includes('group by')?'suplemento':'perfil'
    if(tipo==='perfil')init.signal?.addEventListener('abort',()=>cancelamentosPerfil.push(Date.now()),{once:true})
    if(opt.travar==='todos'||opt.travar===tipo)return nunca()
    if(opt.tempos?.[tipo])await new Promise<void>((resolve,reject)=>{
      const t=setTimeout(resolve,opt.tempos![tipo])
      if(tipo!=='perfil'||!opt.ignorarAbortPerfil)init.signal?.addEventListener('abort',()=>{clearTimeout(t);reject(init.signal?.reason)},{once:true})
    })
    const respostas=comandos.map(({sql})=>sql.includes('as editais') ? opt.grupoFalha==='principal'?erro:result([{...rDoc,...opt.lido}]) :
      sql.includes('group by') ? opt.grupoFalha==='ufs'?erro:result([{uf:'SP',n:200}]) :
      sql.includes('coleta_estado') ? result([{chave:'ultima_coleta_em',valor:'2026-12-21T11:30:00.000Z'}]) :
      sql.includes('count(*) as n from (select') ? opt.perfil===-1?erro:result([{n:opt.perfil??7}]) : result([{n:2}]))
    return Response.json({results:[...respostas,{type:'ok'}]})
  })
  const env={...env0,TURSO_DATABASE_URL:'https://'+acao+'.test'}
  const validar=vi.fn(async()=> 'cliente-'+acao)
  const compartilhado=criarHandler({env,fetcher,validarSessao:validar})
  const executar=(query={}, headers:Record<string,string>={authorization:'Bearer '+acao})=>{
    const res={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}
    const retorno=(opt.instânciaÚnica?compartilhado:criarHandler({env,fetcher,validarSessao:validar}))({method:'GET',headers,query:{acao:'turso-resumo-hoje',...query}},res)
    return {res,retorno}
  }
  return {fetcher,lotes,validar,executar,cancelamentosPerfil}
}
const saida = (res:ReturnType<ReturnType<typeof preparar>['executar']>['res']) => res.json.mock.calls[0]?.[0]
afterEach(()=>{vi.useRealTimers(); vi.restoreAllMocks()})

describe('painel de editais em produção',()=>{
 it('exige sessão antes de consultar e mantém no-store',async()=>{
   const f=preparar('auth')
   const {res,retorno}=f.executar({},{})
   await retorno
   expect(res.status).toHaveBeenCalledWith(401)
   expect(res.setHeader).toHaveBeenCalledWith('Cache-Control','no-store')
   expect(f.fetcher).not.toHaveBeenCalled()
 })
 it('mantém indicadores validados e zero verdadeiro quando a UF falha; não expõe mensagens SQL',async()=>{
   const warn=vi.spyOn(console,'warn').mockImplementation(()=> {})
   const f=preparar('parcial',{grupoFalha:'ufs',lido:{itens:'123texto'}})
   const {res,retorno}=f.executar({mods:'8,6',portais:'comprasnet'})
   await retorno
   const s=saida(res)
   expect(res.status).toHaveBeenCalledWith(200)
   expect(s).toMatchObject({editais:304,ate50mil:0,valorTotal:123.5,abremHoje:2,indisponiveis:['itens','ufs']})
   expect(s).not.toHaveProperty('ufs');expect(s).not.toHaveProperty('itens')
   expect(JSON.stringify(warn.mock.calls)).not.toContain('token privado')
   expect(f.lotes).toHaveLength(2)
   expect(f.lotes.every(l=>l.every(x=>!x.sql.includes('insert into')))).toBe(true)
 })
 it('devolve a métrica principal apesar do perfil e regiões travados, sem aceitar dados incompletos',async()=>{
   vi.useFakeTimers()
   vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
   vi.spyOn(console,'warn').mockImplementation(()=> {})
   const f=preparar('timeout-aux',{travar:'suplemento'})
   const g=preparar('timeout-perfil',{travar:'perfil'})
   const a=f.executar(), b=g.executar({termos:'notebook'})
   await vi.advanceTimersByTimeAsync(2_400)
   await Promise.all([a.retorno,b.retorno])
   expect(saida(a.res)).toMatchObject({editais:304,indisponiveis:['abremHoje','ufs']})
   expect(saida(b.res)).toMatchObject({editais:304,abremHoje:2,perfilIndisponivel:true,indisponiveis:['perfil']})
   expect(saida(b.res)).not.toHaveProperty('perfil')
 })
 it('rede travada no cache frio não inventa números e retorna no prazo',async()=>{
   vi.useFakeTimers()
   vi.spyOn(console,'warn').mockImplementation(()=>{})
   const f=preparar('frio',{travar:'todos'})
   const x=f.executar()
   await vi.advanceTimersByTimeAsync(3_401);await x.retorno
   expect(x.res.status).toHaveBeenCalledWith(200)
   expect(saida(x.res).indisponiveis).toContain('editais')
   expect(saida(x.res)).not.toHaveProperty('editais')
   expect(saida(x.res)).not.toHaveProperty('consultadoEm')
 })
 it('valida organização antes do cache e cruza portais e modalidades; mantém a Caixa oculta',async()=>{
   const f=preparar('org')
   const x=f.executar({org,mods:'8,6,99',portais:'comprasnet,pcp,caixa',termos:'notebook'})
   await x.retorno
   const principal=f.lotes.find(l=>l[0]?.sql.includes('as editais'))?.[0]
   expect(principal?.sql).toContain("orgao_cnpj not like '00360305%'")
   expect(principal?.args.map(a=>a.value).slice(0,2)).toEqual(['6','comprasnet'])
   expect(saida(x.res).perfil).toMatchObject({compativeis:7,limitado:false})
   const f2=preparar('org-negada',{negarOrg:true})
   const y=f2.executar({org}); await y.retorno
   expect(y.res.status).toHaveBeenCalledWith(403)
   expect(f2.lotes).toHaveLength(0)
 })
 it('consulta o perfil em outro cache por usuário, mesmo quando termo e agregado coincidem',async()=>{
   const f=preparar('privado')
   f.validar.mockResolvedValueOnce('cliente-um').mockResolvedValueOnce('cliente-dois')
   const u=f.executar({termos:'pneu'},{authorization:'Bearer privado-a'})
   await u.retorno
   const v=f.executar({termos:'pneu'},{authorization:'Bearer privado-b'})
   await v.retorno
   expect(f.lotes.filter(l=>l[0]?.sql.includes('as editais'))).toHaveLength(1)
   expect(f.lotes.filter(l=>l[0]?.sql.includes('count(*) as n from (select'))).toHaveLength(2)
 })
})

it('reutiliza só dados confirmados na mesma data/recorte e expira falhas e dados antigos',async()=>{
 let tempo=Date.parse('2026-12-21T14:00:00Z')
 const cache=criarCacheResumoHoje({agoraMs:()=>tempo})
 const recorte={mods:[6],portais:['comprasnet']}
 const dia='2026-12-21'
 vi.spyOn(console,'warn').mockImplementation(()=>{})
 const ler=vi.fn(async()=>({dados:{data:dia,...rDoc,abremHoje:2,ufs:[]},falhas:[]}))
 const ruim=vi.fn(async()=>({dados:{data:dia},falhas:[{etapa:'painel',motivo:'tempo'}]}))
 const [r1,r2]=await Promise.all([cache('turso',dia,recorte,ler),cache('turso',dia,recorte,ler)])
 expect(r1).toEqual(r2)
 expect(ler).toHaveBeenCalledOnce()
 tempo+=6*60_000
 expect(await cache('turso',dia,recorte,ruim)).toMatchObject({editais:304,cacheAtrasado:true,indisponiveis:['abremHoje']})
 expect(await cache('turso','2026-12-22',recorte,ruim)).not.toHaveProperty('editais')
 expect(await cache('turso',dia,{...recorte,portais:['pcp']},ruim)).not.toHaveProperty('editais')
 tempo+=25*60_000
 expect(await cache('turso',dia,recorte,ruim)).not.toHaveProperty('editais')
})

it('compara a consulta real com filtros da busca, usa os índices e atravessa meia-noite em Brasília',async()=>{
 const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
 const db=new DatabaseSync(':memory:')
 try {
  db.exec("create table editais(publicacao text,encerramento text,modalidade int,portal text,orgao_cnpj text,quantidade_itens int,itens_completos int,tipo_itens text,tipo_objeto text,valor real,uf text,situacao int);create index ix_dia on editais(publicacao);create index ix_prazo on editais(encerramento);create table coleta_estado(chave text,valor text)")
  const inserir=db.prepare("insert into editais values (?, '2026-12-22T02:59:00.000Z', ?, ?, '12345678900000',2,1,'S','M',?, 'SP',1)")
  inserir.run('2026-12-21T02:59:59.999Z',6,'comprasnet',50_000)
  inserir.run('2026-12-21T03:00:00.000Z',6,'comprasnet',50_000)
  inserir.run('2026-12-21T04:00:00.000Z',6,'comprasnet',250_000)
  inserir.run('2026-12-21T04:30:00.000Z',6,'comprasnet',250_000.001)
  inserir.run('2026-12-21T09:00:00.000Z',8,'comprasnet',1)
  inserir.run('2026-12-21T09:00:00.000Z',6,'pcp',1)
  inserir.run('2026-12-22T03:00:00.000Z',6,'comprasnet',250_001)
  const t={loteLeituraParcial:async(cmds:[string,unknown[]?][])=>cmds.map(([sql, args=[]])=>{
    if(!sql.includes('coleta_estado')) {
      const plan = db.prepare('explain query plan '+sql).all(...(args as never[]))
      expect(JSON.stringify(plan)).toMatch(sql.includes('publicacao')?/ix_dia/:/ix_prazo/)
    }
    return {linhas:db.prepare(sql).all(...(args as never[]))}
  })}
  const agora=new Date('2026-12-22T02:58:00.000Z'), mods=[6], portais=['comprasnet']
  const d=await resumoHojeParcial(t,agora,mods,{portais})
  const {onde,args}=montarFiltros({ ...{modalidades:mods,portais},situacao:'publicacoes',inicio:'2026-12-21',fim:'2026-12-21',tipoItem:'S',maximo:'50000' },agora.toISOString())
  expect(d.falhas).toEqual([])
  expect(d.dados).toMatchObject({data:'2026-12-21',editais:3,itens:6,servicos:3,materiais:0,ate50mil:1,ate250mil:1,acima250mil:0,abremHoje:5})
  expect(db.prepare('select count(*) n from editais e where '+onde.join(' and ')).get(...(args as never[]))).toMatchObject({n:d.dados.ate50mil})
  const porPrazo=montarFiltros({modalidades:mods,portais,aberturaDe:'2026-12-21',aberturaAte:'2026-12-21'},agora.toISOString())
  expect(db.prepare('select count(*) n from editais e where '+porPrazo.onde.join(' and ')).get(...(porPrazo.args as never[]))).toMatchObject({n:d.dados.abremHoje})
  expect((await resumoHojeParcial(t,new Date('2026-12-22T03:00:00.000Z'),mods,{portais})).dados).toMatchObject({data:'2026-12-22',editais:1,acima250mil:1})
  expect((await resumoHojeParcial(t,agora,recorteResumoHoje('-1','comprasnet').mods,{portais})).dados).toMatchObject({editais:0})
  expect(recorteResumoHoje('8,99,6,6','pcp,comprasnet,pcp,inválido')).toEqual({mods:[6,8],portais:['comprasnet','pcp']})
  expect(recorteResumoHoje('6','-1')).toEqual({mods:[-1],portais:[]})
 } finally {db.close()}
})

it('contrato ponta a ponta entre fetch autenticado do painel, recorte, Turso e cache parcial',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
  vi.spyOn(console,'warn').mockImplementation(()=>{})
  const { buscarResumoSeguro, incorporarResumo }=await import('../src/lib/resumoEditaisResiliente')
  const op:{grupoFalha?:'ufs'|'principal'; negarOrg?:boolean; perfil?:number}={}
  let f=preparar('integrado-'+Date.now(),op)
  const rtc=async(url:string,init?:RequestInit)=>{
    const u=new URL(url,'https://localhost.test'),hs=new Headers(init?.headers)
    const x=f.executar(Object.fromEntries(u.searchParams),{authorization:hs.get('authorization')??''})
    await x.retorno
    return Response.json(saida(x.res),{status:x.res.status.mock.calls[0][0]})
  }
  const dia='2026-12-21', params={usuario:'u',org,dia,termos:'limpeza',mods:'6,8',portais:'caixa,comprasnet,pcp',signal:new AbortController().signal,sessao:async()=>({id:'u',token:'fake'}),fetcher:rtc as typeof fetch}
  const inicial=incorporarResumo(await buscarResumoSeguro(params),dia,true,undefined)
  expect(inicial.indicadores.editais?.valor).toBe(304)
  expect(inicial.indicadores.ate50mil?.valor).toBe(0)
  expect(inicial.indicadores.perfil?.valor.compativeis).toBe(7)
  expect(inicial.indicadores.perfil?.hora).toBe('2026-12-21T14:00:00.000Z')
  expect(f.lotes.find(x=>x[0]?.sql.includes('as editais'))?.[0].args.map(a=>a.value).slice(0,2)).toEqual(['6','comprasnet'])
  vi.setSystemTime(new Date('2026-12-21T14:11:00Z'))
  // Uma segunda instância serverless sem cache entrega resposta parcial ao mesmo navegador.
  op.grupoFalha='ufs';op.perfil=-1;f=preparar('integrado-segunda-'+Date.now(),op)
  const parcial=incorporarResumo(await buscarResumoSeguro(params),dia,true,inicial)
  expect(parcial.indicadores.editais?.valor).toBe(304)
  expect(parcial.indicadores.ufs).toEqual(inicial.indicadores.ufs)
  expect(parcial.indicadores.perfil).toEqual(inicial.indicadores.perfil)
  expect(parcial.indisponiveis).toEqual(expect.arrayContaining(['perfil','ufs']))
  op.negarOrg=true
  const n=f.lotes.length
  await expect(buscarResumoSeguro({...params,sessao:async()=>({id:'u',token:'nova-sessao'})})).rejects.toMatchObject({tipo:'sessao'})
  expect(f.lotes).toHaveLength(n)
  await expect(buscarResumoSeguro({...params,sessao:async()=>({id:'outra',token:'outro'})})).rejects.toMatchObject({tipo:'sessao'})
  expect(f.lotes).toHaveLength(n)
})

describe('orçamento adaptativo da consulta do perfil de hoje',()=>{
 it('aproveita a espera pública: 1.750 ms no perfil não atrasa a resposta pública de 2.100 ms',async()=>{
   vi.useFakeTimers()
   vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
   const inicio=Date.now()
   const f=preparar('perfil-espera-compartilhada',{tempos:{principal:2100,perfil:1750},perfil:51})
   const x=f.executar({termos:'papel'})
   const quando=x.retorno.then(()=>Date.now()-inicio)
   await vi.advanceTimersByTimeAsync(2100)
   await expect(quando).resolves.toBe(2100)
   expect(saida(x.res)).toMatchObject({editais:304,perfil:{compativeis:51,limitado:false}})
   expect(f.lotes.filter(l=>l[0]?.sql.includes('count(*) as n from (select'))).toHaveLength(1)
 })
 it.each([[0,1400],[2100,2100],[3000,2300]])('cancela o perfil preso em %s/%s ms, sem estender a espera pelo painel',async(publico,prazo)=>{
   vi.useFakeTimers()
   vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
   vi.spyOn(console,'warn').mockImplementation(()=>{})
   const inicio=Date.now()
   const f=preparar('prazo-perfil-'+publico,{tempos:{principal:publico,perfil:4000}})
   if(!publico)await f.executar().retorno // prova também o caminho em que os indicadores vêm do cache
   const x=f.executar({termos:'papel'})
   const quando=x.retorno.then(()=>Date.now()-inicio)
   await vi.advanceTimersByTimeAsync(Math.max(publico,prazo))
   await expect(quando).resolves.toBe(Math.max(publico,prazo))
   expect(f.cancelamentosPerfil).toEqual([inicio+prazo])
   expect(saida(x.res)).toMatchObject({editais:304,perfilIndisponivel:true,indisponiveis:['perfil']})
   expect(f.lotes.filter(l=>l[0]?.sql.includes('count(*) as n from (select'))).toHaveLength(1)
 })
 it('não guarda retorno atrasado se o transporte não respeitar abort; o mesmo filtro pode recuperar zero',async()=>{
   vi.useFakeTimers()
   vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
   vi.spyOn(console,'warn').mockImplementation(()=>{})
   const opt={tempos:{perfil:1700},perfil:51,ignorarAbortPerfil:true}
   const f=preparar('perfil-retorno-tardio',opt)
   const x=f.executar({termos:'papel'})
   await vi.advanceTimersByTimeAsync(1400);await x.retorno
   expect(saida(x.res)).toMatchObject({editais:304,perfilIndisponivel:true})
   await vi.advanceTimersByTimeAsync(300)
   opt.tempos.perfil=0;opt.perfil=0
   const nova=f.executar({termos:'papel'});await nova.retorno
   expect(saida(nova.res)).toMatchObject({perfil:{compativeis:0,limitado:false}})
   expect(f.lotes.filter(l=>l[0]?.sql.includes('count(*) as n from (select'))).toHaveLength(2)
 })
})

describe('perfil independente no mesmo endpoint e com recorte autorizado',()=>{
 const dia='2026-12-21'
 const req={acao:'turso-resumo-perfil-hoje',data:dia,termos:'papel',org,mods:'6,8',portais:'comprasnet,pcp,caixa'}
 const sqlPerfil=(l:Stmt[])=>l[0]?.sql.includes('count(*) as n from (select')
 it('devolve o painel antes de um perfil de 5,4 s, sem duplicar a consulta e com paridade do recorte',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
  const f=preparar('perfil-separado-ok',{tempos:{principal:300,perfil:5400},perfil:51,instânciaÚnica:true})
  const a=f.executar({org,mods:req.mods,portais:req.portais})
  const b=f.executar(req), c=f.executar(req)
  await vi.advanceTimersByTimeAsync(300); await a.retorno
  expect(saida(a.res)).toMatchObject({editais:304,itens:1206})
  expect(saida(a.res)).not.toHaveProperty('perfil')
  expect(b.res.json).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5100); await Promise.all([b.retorno,c.retorno])
  expect(saida(b.res)).toEqual({data:dia,perfil:{data:dia,compativeis:51,limitado:false,consultadoEm:'2026-12-21T14:00:05.400Z'}})
  expect(saida(c.res)).toEqual(saida(b.res))
  expect(f.lotes.filter(sqlPerfil)).toHaveLength(1)
  const esperado=montarFiltros({busca:'papel',situacao:'publicacoes',inicio:dia,fim:dia,modalidades:[6],portais:['comprasnet'],excluirOrgaoCaixa:true},'2026-12-21T14:00:00.000Z')
  expect(f.lotes.find(sqlPerfil)?.[0].sql).toContain(esperado.onde.join(' and '))
  expect(f.lotes.find(sqlPerfil)?.[0].args.map(a=>a.value)).toEqual(esperado.args.map(String))
  const hit=f.executar(req);await hit.retorno
  expect(saida(hit.res)).toEqual(saida(b.res))
  expect(f.lotes.filter(sqlPerfil)).toHaveLength(1)
 })
 it('cancela no teto e não armazena resposta tardia; manual pode confirmar zero',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
  vi.spyOn(console,'warn').mockImplementation(()=>{})
  const opt={tempos:{perfil:7000},perfil:51,ignorarAbortPerfil:true,instânciaÚnica:true}
  const f=preparar('perfil-separado-tempo',opt)
  const x=f.executar(req)
  await vi.advanceTimersByTimeAsync(6500);await x.retorno
  expect(x.res.status).toHaveBeenCalledWith(503)
  expect(f.cancelamentosPerfil).toEqual([Date.parse('2026-12-21T14:00:06.500Z')])
  await vi.advanceTimersByTimeAsync(500)
  opt.tempos.perfil=0;opt.perfil=0
  const y=f.executar(req);await y.retorno
  expect(saida(y.res)).toMatchObject({perfil:{compativeis:0}})
  expect(f.lotes.filter(sqlPerfil)).toHaveLength(2)
 })
 it('não consulta o perfil sem sessão, organização, competência, termos ou autorização válidos',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T14:00:00Z'))
  vi.spyOn(console,'warn').mockImplementation(()=>{})
  const f=preparar('perfil-separado-protecao',{negarOrg:true})
  for(const [q,status,h] of [
    [req,401,{}],[{...req,org:undefined},403],[{...req,data:'2026-12-20'},409],[{...req,termos:' '},400],[req,403],
  ] as const){
    const x=f.executar(q,h);await x.retorno
    expect(x.res.status).toHaveBeenCalledWith(status)
  }
  expect(f.lotes).toHaveLength(0)
 })
})
