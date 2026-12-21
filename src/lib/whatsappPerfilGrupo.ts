import { supabase } from '@/lib/supabase'

export type CampoPerfilGrupo = 'nome' | 'descricao' | 'logo'
export type PerfilGrupoWhatsapp = {nome:string;descricao:string;temLogo:boolean}
type Solicitacao={operacao:'consultar'} | {operacao:'editar';campo:CampoPerfilGrupo;valor:string}
type ResultadoEdicao = {campo:CampoPerfilGrupo; whatsapp:'confirmado'; espelho?:boolean}

async function chamar(org:string,grupo:string,solicitacao:Solicitacao,signal?:AbortSignal){
  const {data,error}=await supabase.auth.getSession()
  if(error||!data.session)throw new Error('Entre no Master para editar o grupo.')
  if(signal?.aborted)throw signal.reason
  const r=await fetch('/api/push',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${data.session.access_token}`},
    body:JSON.stringify({acao:'wpp_perfil_grupo',org,grupoEsperado:grupo,...solicitacao}),signal,cache:'no-store'})
  const json=await r.json().catch(()=>null)
  if(!r.ok||json?.ok!==true)throw Error(typeof json?.error==='string'?json.error:'Não foi possível confirmar a operação no WhatsApp.')
  return json
}

export async function consultarPerfilGrupo(org:string,grupo:string,signal?:AbortSignal):Promise<PerfilGrupoWhatsapp>{
  const {perfil}=await chamar(org,grupo,{operacao:'consultar'},signal)
  if(typeof perfil?.nome!=='string'||typeof perfil.descricao!=='string'||typeof perfil.temLogo!=='boolean')throw Error('O WhatsApp não confirmou o perfil.')
  return perfil
}
export async function editarPerfilGrupo(org:string,grupo:string,campo:CampoPerfilGrupo,valor:string):Promise<ResultadoEdicao>{
  const resposta=await chamar(org,grupo,{operacao:'editar',campo,valor})
  if(resposta.campo!==campo||resposta.whatsapp!=='confirmado')throw new Error('A alteração ainda não foi confirmada no WhatsApp.')
  return resposta
}
