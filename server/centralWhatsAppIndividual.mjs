// Candidato isolado: este adaptador NÃO substitui os gates transacionais do banco.
import { eventoGrupoPiloto } from './centralGrupoPiloto.mjs'

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const GRUPO=/^\d[\d-]{9,59}@g\.us$/
const INSTANCIA=/^[A-Za-z0-9_.-]{1,80}$/
const negar=()=>({status:404,json:{ignorar:true}})
const telefone=input=>typeof input==='string'&&/^55\d{10,11}$/.test(input)?input.replace(/^(55\d{2})9(\d{8})$/,'$1$2'):null

export function escopoWhatsAppIndividual(env){
  if(env.VERCEL_ENV!=='production'||env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO!=='1')return null
  const escopo={org:env.LF_CENTRAL_FREE_PILOT_ORG,empresa:env.LF_CENTRAL_WHATSAPP_PILOTO_EMPRESA,
    usuario:env.LF_CENTRAL_WHATSAPP_PILOTO_USUARIO,grupo:env.LF_CENTRAL_GRUPO_PILOTO,
    instancia:env.LF_CENTRAL_WHATSAPP_PILOTO_INSTANCIA}
  return [escopo.org,escopo.empresa,escopo.usuario].every(v=>typeof v==='string'&&UUID.test(v))
    &&typeof escopo.grupo==='string'&&GRUPO.test(escopo.grupo)&&typeof escopo.instancia==='string'&&INSTANCIA.test(escopo.instancia)
    ?escopo:null
}

export function mesmoEscopoWhatsAppIndividual(v, s){
  return !!v&&!!s&&['org','empresa','usuario','grupo','instancia'].every(k=>v[k]===s[k])
}

export async function eventoWhatsAppIndividual(b,{env,chave,chamar,rotear,agora=Date.now}){
  const s=escopoWhatsAppIndividual(env)
  const servico=telefone(env.LF_CENTRAL_WHATSAPP_PILOTO_NUMERO_SERVICO)
  if(!s||!servico||b?.instancia!==s.instancia||b.audiencia_protocolo!=='completa-v1'||typeof rotear!=='function')return negar()
  try {
    return await eventoGrupoPiloto(b,{chave,grupoPiloto:s.grupo,orgPiloto:s.org,
      tokenHash:env.LF_CENTRAL_PILOT_TOKEN_SHA256,chamar,central:async (evento,a)=>{
        // Master autoriza a tupla no banco. Nunca aceite uma autorização ou um telefone vindos do bridge.
        const grant=await chamar('/rest/v1/rpc/central_whatsapp_piloto_status',{method:'POST',body:JSON.stringify({
          p_org:s.org,p_empresa:s.empresa,p_usuario:s.usuario,p_grupo:s.grupo,p_instancia:s.instancia,
        })})
        const expira=Date.parse(grant?.expira)
        const autorizado=telefone(grant?.telefone)
        if(!mesmoEscopoWhatsAppIndividual(grant,s)||grant.ativo!==true||grant.ferramenta!=='oportunidades'
          ||!UUID.test(grant.revisao??'')||!Number.isFinite(expira)||expira<=agora()||!autorizado
          ||!a.numeros.some(n=>telefone(n)===autorizado))return negar()
        const audiencia=Array.isArray(evento.audiencia_grupo)?evento.audiencia_grupo.map(telefone):[]
        if(servico===autorizado||telefone(a.dono)!==servico||telefone(evento.numero_servico)!==servico||
          audiencia.length!==2||new Set(audiencia).size!==2||!audiencia.includes(autorizado)||!audiencia.includes(servico)||
          telefone(evento.autor)!==autorizado||!Array.isArray(evento.presentes)||evento.presentes.length!==1||
          telefone(evento.presentes[0])!==autorizado)return negar()
        if(evento.tipo==='recibo'&&(env.LF_CENTRAL_WHATSAPP_RECIBO_INDIVIDUAL!=='1'||
          evento.confirmacao_recibo!=='destinatario-confirmado-v1'||telefone(evento.destinatario)!==autorizado))return negar()
        const resposta=await rotear(evento,{...a,numeros:[grant.telefone],dono:grant.telefone},grant.revisao)
        if(!resposta||resposta.json?.ignorar)return negar()
        return evento.tipo==='acesso'&&resposta.json?.central===true?
          {...resposta,json:{...resposta.json,audiencia_protocolo:'completa-v1'}}:resposta
      }})
  } catch {
    return negar() // erro de RPC, permissão ou conector não aciona Consultora nem IA alternativa.
  }
}

const UFS=new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))
/** Consultas de catálogo do piloto que dispensam o uso do modelo. */
export function planoOportunidadePiloto(pergunta){
  if(typeof pergunta!=='string')return null
  const texto=pergunta.trim().normalize('NFC')
  const teto=/^(?:e )?at[eé]\s+(?:R\$\s*)?(\d{1,9})(?:,(\d{2}))?(\s+mil)?\??$/iu.exec(texto)
  if(teto){
    const valor=(Number(teto[1])+Number(teto[2]??0)/100)*(teto[3]?1000:1)
    return {modo:'continuar',passos:[{tool:'oportunidades',args:{max:valor}}]}
  }
  const m=/^(?:buscar oportunidades|tem edit(?:al|ais)) de ([\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+){0,7}) (?:em|no|na) ([a-z]{2}) (hoje|amanh[ãa])\??$/iu.exec(texto)
  if(!m||m[1].length>80||!UFS.has(m[2].toUpperCase()))return null
  const termo=/^inform[aá]tica$/iu.test(m[1])?{categoria:'informatica'}:{termo:m[1]}
  return {modo:'nova',passos:[{tool:'oportunidades',args:{...termo,uf:m[2].toUpperCase(),dia:m[3].toLowerCase()==='hoje'?0:1}}]}
}

