import {createHash} from 'node:crypto'
import {cifrar,decifrar} from './asaas.js'
import {credencialGratuitaValida} from './centralCotaGratuita.mjs'

const formato=/^[-A-Za-z0-9_.]{15,180}$/
const projeto=/^[a-z][a-z0-9-]{10,61}[a-z0-9]$/
const modeloReserva='gemini-3.8-flash'
const dia=24*60*60*1000
const db=(chamar,acao,params={})=>chamar('/rest/v1/rpc/central_credencial_gratuita_'+acao,{method:'POST',body:JSON.stringify(params)})
const referencia=env=>String(env.LF_CENTRAL_FREE_PROJECT??'')
const cofre=env=>({CREDENCIAIS_CHAVE:'central-gemini-gratuito-v1:'+env.CREDENCIAIS_CHAVE})
const protegido=env=>typeof env.CREDENCIAIS_CHAVE==='string'&&env.CREDENCIAIS_CHAVE.length>=24&&projeto.test(referencia(env))

export function criarCredencialCentral({chamar,env,agora=Date.now}){
 const ref=referencia(env)
 async function ler(interna){
  if(!protegido(env))return null
  const r=await db(chamar,'ler',{p_interna:interna})
  return r?.projeto_ref===ref?r:null
 }
 async function obter(escopo){
  // O nível gratuito é exclusivo de organização sintética explicitamente selecionada.
  if(!env.LF_CENTRAL_FREE_PILOT_ORG||escopo?.org!==env.LF_CENTRAL_FREE_PILOT_ORG)return null
  const r=await ler(true)
  if(!r?.cifra||Date.parse(r.verificado_ate)<=agora())return null
  const envelope=JSON.parse(decifrar(r.cifra,cofre(env)))
  if(envelope.projeto!==ref||!formato.test(envelope.chave??''))return null
  const config={provedor:'google',modelo:modeloReserva,chave:envelope.chave}
  const perfil={projeto_ref:ref,impressao:createHash('sha256').update(config.chave).digest('hex'),verificado_ate:new Date(Math.min(Date.parse(r.verificado_ate),agora()+7*dia)).toISOString()}
  return credencialGratuitaValida(config,perfil,agora())?{config,perfil}:null
 }
 async function status(){
  if(!protegido(env))return {disponivel:false}
  const r=await ler(false),ate=Date.parse(r?.verificado_ate??'')
  return {disponivel:true,projeto:ref,configurada:!!r?.configurada,
    ...(Number.isFinite(ate)?{validade:r.verificado_ate,expirada:ate<=agora(),renovar:ate-agora()<=2*dia}:{}),
    metodo:'confirmacao_manual'}
 }
 async function administrar(body){
  const modo=body.operacao
  if(modo==='status')return {status:200,json:await status()}
  if(!protegido(env))return {status:503,json:{error:'Cofre da Central não configurado.'}}
  if(!['salvar','renovar','bloquear'].includes(modo)|| (modo!=='bloquear'&&body.confirmacao!==true))
   return {status:400,json:{error:'Confirme no Google AI Studio antes de continuar.'}}
  const chave=modo==='salvar'&&typeof body.chave==='string'?body.chave.trim():''
  if(modo==='salvar'&&!formato.test(chave))return {status:400,json:{error:'Informe a chave do projeto indicado.'}}
  const cifra=chave?cifrar(JSON.stringify({projeto:ref,chave}),cofre(env)):null
  const ok=await db(chamar,'administrar',{p_projeto:ref,p_acao:modo,p_cifra:cifra})
  return ok===true?{status:200,json:{ok:true}}:{status:409,json:{error:'Confira a configuração da Central.'}}
 }
 return {obter,administrar}
}
