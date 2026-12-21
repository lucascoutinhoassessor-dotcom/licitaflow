import {supabase} from './supabase'
import {CAMPOS_BDI,type ComponentesBdi} from './memoriaBdi'
import {LIMITE_ITENS_ORCAMENTO,type LinhaOrcamento} from './orcamentoEngenharia'

export const PERSISTENCIA_ORCAMENTOS=import.meta.env.VITE_PLANILHAS_PERSISTENCIA==='1'
export const LIMITE_VERSOES_ORCAMENTO=12
export type EscopoOrcamento={org:string;empresa:string}
export type OrcamentoSalvo={id:string;titulo:string;revisao:number;alteradoEm:string}
export type VersaoOrcamento={revisao:number;titulo:string;criadoEm:string;restauradaDe:number|null}
export type RascunhoOrcamento={
  formato:1;titulo:string;processo:string;itens:LinhaOrcamento[];
  bdi:{habilitar:boolean;modo:'taxa'|'componentes';taxa:string;componentes:ComponentesBdi}
}
export type RegistroOrcamento={id:string;revisao:number;revisaoAtual:number;dados:RascunhoOrcamento}
type RespostaSalvar={id:string;revisao:number;alterado:boolean}

export type EstadoFalha='acesso'|'ausente'|'conflito'|'limite'|'invalido'|'incerto'
export class FalhaPersistencia extends Error {
  constructor(public readonly estado:EstadoFalha, mensagem:string){super(mensagem)}
}
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const str=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max
const rev=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=1&&v<=LIMITE_VERSOES_ORCAMENTO
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v)
const data=(v:unknown):v is string=>str(v,50)&&Number.isFinite(Date.parse(v))
const camposLinha={codigo:25,descricao:220,unidade:25,quantidade:14,mes:14,materiais:14,maoObra:14,equipamentos:14,outros:14} as const

export function lerRascunho(v:unknown):RascunhoOrcamento|null {
  if(!obj(v)||v.formato!==1||!str(v.titulo,140)||!v.titulo.trim()||
    !(v.processo===undefined||str(v.processo,100))||!Array.isArray(v.itens)||v.itens.length<1||
    v.itens.length>LIMITE_ITENS_ORCAMENTO||!obj(v.bdi)||typeof v.bdi.habilitar!=='boolean'||
    (v.bdi.modo!=='taxa'&&v.bdi.modo!=='componentes')||!str(v.bdi.taxa,12)||!obj(v.bdi.componentes))return null
  const componentes:Record<string,string>={}
  for(const [k] of CAMPOS_BDI){const x=v.bdi.componentes[k];if(!str(x,11))return null;componentes[k]=x}
  const ids=new Set<number>(), itens:LinhaOrcamento[]=[]
  for(const x of v.itens){
    if(!obj(x)||typeof x.id!=='number'||!Number.isSafeInteger(x.id)||x.id<=0||x.id>1_000_000||ids.has(x.id))return null
    ids.add(x.id)
    const l:Record<string,unknown>={id:x.id}
    for(const [k,max] of Object.entries(camposLinha)){const val=x[k];if(!str(val,max))return null;l[k]=val}
    if(x.bdiProprio!==undefined){if(!str(x.bdiProprio,14))return null;l.bdiProprio=x.bdiProprio}
    if(x.procedencia!==undefined){
      const p=x.procedencia
      if(!obj(p)||p.fonte!=='PRÓPRIA')return null
      const origem:Record<string,unknown>={fonte:'PRÓPRIA'}
      for(const [k,max] of Object.entries({uf:12,competencia:11,regime:40,arquivo:180,codigo:180,descricao:450,unidade:40,categoria:180,custoDecimal:20})){
        const val=p[k];if(!str(val,max))return null;origem[k]=val
      }
      l.procedencia=origem
    }
    itens.push(l as unknown as LinhaOrcamento)
  }
  return {formato:1,titulo:v.titulo,processo:typeof v.processo==='string'?v.processo:'',itens,bdi:{
    habilitar:v.bdi.habilitar,modo:v.bdi.modo,taxa:v.bdi.taxa,componentes:componentes as ComponentesBdi}}
}

function extrairFalha(erro:unknown){
  const codigo=obj(erro)?erro.code:undefined
  switch(codigo){
    case '42501':case 'PGRST301':case 'PGRST302':return new FalhaPersistencia('acesso','Você não tem acesso aos orçamentos salvos desta empresa.')
    case 'PGRST202':case '42883':return new FalhaPersistencia('ausente','O salvamento no servidor ainda não está disponível. A exportação continua disponível.')
    case '40001':case '23505':return new FalhaPersistencia('conflito','A versão mudou. Reabra a versão no servidor antes de tentar salvar por cima.')
    case '54000':return new FalhaPersistencia('limite','Limite de versões ou armazenamento atingido. As versões anteriores foram preservadas.')
    case '22023':return new FalhaPersistencia('invalido','Título, itens ou tamanho do orçamento inválidos. Revise antes de salvar.')
    default:return new FalhaPersistencia('incerto','O servidor não confirmou a operação. Tente novamente.')
  }
}
const invalido=()=>new FalhaPersistencia('incerto','O servidor devolveu uma resposta incompleta; a operação não foi confirmada.')
async function consultar(a:string,e:EscopoOrcamento,params:Record<string,unknown>,sinal:AbortSignal){
  if(!PERSISTENCIA_ORCAMENTOS)throw new FalhaPersistencia('ausente','Salvamento desativado.')
  if(!uuid(e.org)||!uuid(e.empresa))throw new FalhaPersistencia('acesso','Selecione a empresa para salvar ou abrir orçamentos.')
  let r
  try{r=await supabase.rpc('planilhas_engenharia_orcamentos',{p_acao:a,p_org:e.org,p_empresa:e.empresa,...params}).abortSignal(sinal)}
  catch(erro){throw extrairFalha(erro)}
  if(r.error)throw extrairFalha(r.error)
  return r.data as unknown
}

export async function listarOrcamentos(e:EscopoOrcamento,sinal:AbortSignal):Promise<OrcamentoSalvo[]>{
  const x=await consultar('listar',e,{},sinal)
  if(!Array.isArray(x)||x.length>30||!x.every(v=>obj(v)&&uuid(v.id)&&str(v.titulo,140)&&rev(v.revisao)&&data(v.alteradoEm)))throw invalido()
  return x as OrcamentoSalvo[]
}
export async function historicoOrcamento(e:EscopoOrcamento,id:string,sinal:AbortSignal):Promise<VersaoOrcamento[]>{
  const x=await consultar('historico',e,{p_orcamento:id},sinal)
  if(!Array.isArray(x)||x.length>LIMITE_VERSOES_ORCAMENTO||!x.every(v=>obj(v)&&rev(v.revisao)&&str(v.titulo,140)&&data(v.criadoEm)&&(v.restauradaDe===null||rev(v.restauradaDe))))throw invalido()
  return x as VersaoOrcamento[]
}
export async function abrirOrcamento(e:EscopoOrcamento,id:string,revisao:number|null,sinal:AbortSignal):Promise<RegistroOrcamento>{
  const x=await consultar('ler',e,{p_orcamento:id,p_revisao:revisao},sinal)
  if(x===null)throw new FalhaPersistencia('acesso','Orçamento indisponível para esta empresa.')
  if(!obj(x)||x.id!==id||!rev(x.revisao)||!rev(x.revisaoAtual)||x.revisao>x.revisaoAtual||
    (revisao!==null&&x.revisao!==revisao)||!uuid(x.id))throw invalido()
  const dados=lerRascunho(x.dados)
  if(!dados)throw invalido()
  return {id:x.id,revisao:x.revisao,revisaoAtual:x.revisaoAtual,dados}
}
export async function salvarOrcamento(e:EscopoOrcamento,p:{id:string|null;revisao:number;operacao:string;dados?:RascunhoOrcamento;restaurar?:number},sinal:AbortSignal):Promise<RespostaSalvar>{
  const x=await consultar('salvar',e,{p_orcamento:p.id,p_revisao:p.revisao,p_operacao:p.operacao,
    ...(p.dados?{p_dados:p.dados}:{}),...(p.restaurar?{p_restaurar:p.restaurar}:{})},sinal)
  if(!obj(x)||!uuid(x.id)||(p.id!==null&&p.id!==x.id)||!rev(x.revisao)||typeof x.alterado!=='boolean'||
    (x.revisao!==p.revisao+1&&(x.revisao!==p.revisao||x.alterado)))throw invalido()
  return {id:x.id,revisao:x.revisao,alterado:x.alterado}
}
