import { diaBrasilia } from './resumoEditais'

const campos=['editais','itens','editaisComItens','servicos','materiais','ate50mil','ate250mil','acima250mil','naoDivulgado','valorTotal','abremHoje','ufs','perfil'] as const
export type Indicador = typeof campos[number]
type Medidas=Record<Exclude<Indicador,'ufs'|'perfil'>,number>&{ufs:{uf:string;n:number}[];perfil:{data:string;compativeis:number;limitado:boolean}}
type Medicao={ [K in Indicador]:{valor:Medidas[K];hora:string|null} }
export type ResumoLocal = {dia:string;indicadores:Partial<Medicao>;indisponiveis:Indicador[];atualizadoEm:string|null;consultadoEm:string|null;pausadoAte:string|null;cargaCompleta:boolean|null;cacheAtrasado:boolean}
export const CHAVE_RESUMO='resumo-editais-hoje-v2'
const UFS=new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))
export const chaveResumo=(usuario:string|undefined,org:string|undefined,empresa:string|undefined,dia:string,termos:string,mods:string,portais='')=>[CHAVE_RESUMO,usuario,org,empresa,dia,termos,mods,portais] as const
export const modsResumo=(m:string[]|null)=>m?.includes('-1')?'-1':[...new Set((m??[]).map(x=>x.trim()).filter(x=>/^[1-9]\d?$/.test(x)).map(Number))].sort((a,b)=>a-b).join(',')
export const portaisResumo=(p:string[]|null)=>p?.includes('-1')?'-1':[...new Set((p??[]).map(x=>x.trim()).filter(x=>/^[a-z0-9_-]{1,45}$/.test(x)))].sort().join(',')
export const maxIdadeResumo=30*60_000
export class ErroResumo extends Error{
  constructor(readonly tipo:'sessao'|'temporario'|'resposta'|'limite',readonly tentarDepois=0){
    super('Não foi possível atualizar os indicadores.')
  }
}
const objeto=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null
const inteiro=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
const iso=(s:unknown,agora=Infinity):string|null=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)&&Number.isFinite(Date.parse(s))&&Date.parse(s)<=agora?new Date(s).toISOString():null
function valor(m:Record<string,unknown>,k:Indicador,dia:string){
  const v=m[k]
  if(k==='valorTotal')return typeof v==='number'&&Number.isFinite(v)&&v>=0?v:undefined
  if(k==='perfil'){
    const x=objeto(v)
    return !m.perfilIndisponivel&&x?.data===dia&&inteiro(x.compativeis)&&typeof x.limitado==='boolean'?{data:dia,compativeis:x.compativeis,limitado:x.limitado}:undefined
  }
  if(k==='ufs'){
    if(!Array.isArray(v)||v.length>27)return
    const vistas=new Set<string>(), itens:{uf:string;n:number}[]=[]
    for(const e of v){
      const u=objeto(e)
      if(typeof u?.uf!=='string'||!UFS.has(u.uf)||vistas.has(u.uf)||!inteiro(u.n))return
      vistas.add(u.uf);itens.push({uf:u.uf,n:u.n})
    }
    return itens.sort((a,b)=>b.n-a.n||a.uf.localeCompare(b.uf))
  }
  return inteiro(v)?v:undefined
}

/** Concilia uma edição do mesmo dia. O chamador só fornece anterior com a mesma chave completa. */
export function incorporarResumo(raw:unknown,dia:string,temPerfil:boolean,anterior:ResumoLocal|undefined,agora=Date.now()):ResumoLocal{
  const m=objeto(raw)
  if(m?.data!==dia)throw new ErroResumo('resposta')
  const mesmo=anterior?.dia===dia?anterior:undefined
  const indicadores:Partial<Medicao>={...mesmo?.indicadores}, indisponiveis:Indicador[]=[]
  const sinalizados=Array.isArray(m.indisponiveis)?new Set(m.indisponiveis):new Set<unknown>()
  const hora=iso(m.consultadoEm,agora+60_000)??(m.cacheAtrasado?null:new Date(agora).toISOString())
  let recebidos=0
  for(const k of campos){
    if(k==='perfil'&&!temPerfil)continue
    const v=sinalizados.has(k)?undefined:valor(m,k,dia)
    if(v===undefined){indisponiveis.push(k);continue}
    recebidos++
    const previa=indicadores[k]
    const momento=k==='perfil'?(iso(objeto(m.perfil)?.consultadoEm,agora+60_000)??hora):hora
    if(previa?.hora&&((m.cacheAtrasado&&!momento)||(momento&&previa.hora>momento))){indisponiveis.push(k);continue}
    Object.assign(indicadores,{[k]:{valor:v,hora:momento}})
  }
  if(!recebidos)throw new ErroResumo('resposta')
  return {dia,indicadores,indisponiveis,consultadoEm:hora,atualizadoEm:iso(m.atualizadoEm,agora+60_000)??mesmo?.atualizadoEm??null,
    cargaCompleta:typeof m.cargaCompleta==='boolean'?m.cargaCompleta:null,pausadoAte:iso(m.pausadoAte),cacheAtrasado:m.cacheAtrasado===true}
}
export function lerPerfilResumo(raw:unknown,dia:string,agora=Date.now()):Medicao['perfil']{
  const m=objeto(raw), x=objeto(m?.perfil)
  const hora=iso(x?.consultadoEm,agora+60_000)
  if(m?.data!==dia||m.perfilIndisponivel||x?.data!==dia||!inteiro(x.compativeis)||typeof x.limitado!=='boolean'||!hora)
    throw new ErroResumo('resposta')
  return {valor:{data:dia,compativeis:x.compativeis,limitado:x.limitado},hora}
}
function depois(h:string|null){
  if(!h)return 0
  const ms=/^\d+$/.test(h)?Number(h)*1_000:Date.parse(h)-Date.now()
  return Number.isFinite(ms)?Math.max(0,ms):0
}
export const podeRetentarResumo=(n:number,e:Error)=>n<2&&e instanceof ErroResumo&&e.tipo!=='sessao'&&e.tentarDepois<=2500
export const atrasoResumo=(n:number,e:Error)=>Math.max(Math.min(2400,600*2**n),e instanceof ErroResumo?e.tentarDepois:0)
export const respeitaPausaResumo=({state}:{state:{error:Error|null;errorUpdatedAt:number}})=>!(state.error instanceof ErroResumo&&state.error.tentarDepois>0&&Date.now()<state.errorUpdatedAt+state.error.tentarDepois)
type SessaoResumo={id:string;token:string}|null
export async function buscarResumoSeguro({usuario,org,dia,termos,mods,portais,signal,sessao,fetcher=fetch,limite=15_000,paginacaoItens,soPerfil=false}:{usuario:string;org:string;dia:string;termos:string;mods:string;portais:string;signal:AbortSignal;sessao:()=>Promise<SessaoResumo>;fetcher?:typeof fetch;limite?:number;paginacaoItens?:{cursor:string|null};soPerfil?:boolean}){
  const controlador=new AbortController()
  const cancelado=()=>controlador.abort(signal.reason)
  if(signal.aborted)cancelado()
  else signal.addEventListener('abort',cancelado,{once:true})
  const prazo=setTimeout(()=>controlador.abort(new ErroResumo('temporario')),limite)
  const interno=controlador.signal
  let cancelar:()=>void=()=>{}
  try{
    if(interno.aborted)throw interno.reason
    const trabalho=async()=>{
      const credencial=await sessao()
      if(interno.aborted)throw interno.reason
      if(!credencial||credencial.id!==usuario)throw new ErroResumo('sessao')
      const p=new URLSearchParams({acao:paginacaoItens?'turso-itens-publicados-hoje':soPerfil?'turso-resumo-perfil-hoje':'turso-resumo-hoje',org})
      if(paginacaoItens||soPerfil)p.set('data',dia)
      if(paginacaoItens){
        if(paginacaoItens.cursor)p.set('cursor',paginacaoItens.cursor)
      }
      if(termos)p.set('termos',termos)
      if(mods)p.set('mods',mods)
      if(portais)p.set('portais',portais)
      const r=await fetcher('/api/oportunidades?'+p,{signal:interno,headers:{Authorization:'Bearer '+credencial.token},cache:'no-store'})
      if(r.status===401||r.status===403)throw new ErroResumo('sessao')
      if(r.status===429)throw new ErroResumo('limite',depois(r.headers.get('Retry-After')))
      if(!r.ok)throw new ErroResumo(r.status>=500?'temporario':soPerfil&&r.status===409?'resposta':'sessao')
      const json:unknown=await r.json()
      if(interno.aborted)throw interno.reason
      if(objeto(json)?.data!==dia||diaBrasilia()!==dia)throw new ErroResumo('resposta')
      return json
    }
    return await Promise.race([trabalho(),new Promise<never>((_,rejeitar)=>{
      cancelar=()=>rejeitar(interno.reason)
      if(interno.aborted)cancelar()
      else interno.addEventListener('abort',cancelar,{once:true})
    })])
  }catch(e){
    if(interno.aborted)throw interno.reason
    if(e instanceof ErroResumo)throw e
    throw new ErroResumo('temporario')
  }finally{
    clearTimeout(prazo)
    interno.removeEventListener('abort',cancelar)
    signal.removeEventListener('abort',cancelado)
  }
}
export function intervaloResumo(agora:number){
  const dia=diaBrasilia(new Date(agora))
  if(diaBrasilia(new Date(agora+60_000))===dia)return 60_000
  let de=agora,ate=agora+60_000
  while(ate-de>1000){const m=Math.floor((de+ate)/2);if(diaBrasilia(new Date(m))===dia)de=m;else ate=m}
  return Math.max(50,ate-agora)
}
export const horaResumo=(s:string)=>new Date(s).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})

