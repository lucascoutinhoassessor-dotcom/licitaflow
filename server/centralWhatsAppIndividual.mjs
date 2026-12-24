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

/**
 * Conta, empresa e pessoa de um grupo, descobertas no cadastro: o Master liga qualquer grupo sem mexer em variáveis.
 * Só localiza; quem autoriza continua sendo o banco. O grupo definido nas variáveis segue como estava.
 */
export async function localizarEscopoWhatsApp(env,chamar,{org,grupo}){
  if(env.VERCEL_ENV!=='production'||env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO!=='1')return {motivo:'O assistente de grupos está desligado neste ambiente.'}
  const fixo=escopoWhatsAppIndividual(env)
  if(fixo&&(org?fixo.org===org:fixo.grupo===grupo))return {escopo:fixo}
  const instancia=env.LF_CENTRAL_WHATSAPP_PILOTO_INSTANCIA
  if(!INSTANCIA.test(instancia??'')||!(org?UUID.test(org):GRUPO.test(grupo??'')))return {motivo:'Grupo não reconhecido.'}
  const [g]=await chamar(`/rest/v1/whatsapp_grupos?select=org_id,grupo_jid&status=eq.criado&${org?'org_id=eq.'+org:'grupo_jid=eq.'+grupo}`)??[]
  if(!g||!UUID.test(g.org_id)||!GRUPO.test(g.grupo_jid??''))return {motivo:'Crie o grupo desta empresa primeiro.'}
  const [empresas,membros]=await Promise.all([
    chamar(`/rest/v1/empresas?select=id&org_id=eq.${g.org_id}&ativa=is.true&limit=2`),
    chamar(`/rest/v1/memberships?select=user_id&org_id=eq.${g.org_id}&limit=50`)])
  if(empresas?.length!==1)return {motivo:empresas?.length?'Esta conta tem mais de uma empresa ativa; por enquanto o assistente atende contas com uma só.':'Esta conta não tem empresa ativa.'}
  const ids=(membros??[]).map(m=>m.user_id).filter(i=>UUID.test(i))
  const pessoas=ids.length?(await chamar(`/rest/v1/profiles?select=id,telefone&id=in.(${ids.join(',')})`)??[])
    .filter(p=>[10,11,12,13].includes(String(p.telefone??'').replace(/\D/g,'').length)):[]
  if(pessoas.length!==1)return {motivo:pessoas.length?'Mais de uma pessoa desta conta tem celular; por enquanto o assistente conversa com uma só.'
    :'Falta o celular da pessoa desta conta, em Configurações → Seu perfil.'}
  return {escopo:{org:g.org_id,empresa:empresas[0].id,usuario:pessoas[0].id,grupo:g.grupo_jid,instancia}}
}
export const envDoEscopo=(env,s)=>({...env,LF_CENTRAL_FREE_PILOT_ORG:s.org,LF_CENTRAL_WHATSAPP_PILOTO_EMPRESA:s.empresa,
  LF_CENTRAL_WHATSAPP_PILOTO_USUARIO:s.usuario,LF_CENTRAL_GRUPO_PILOTO:s.grupo})
/** Variáveis para atender a mensagem deste grupo. Sem autorização ativa no banco, nada muda. */
export async function envDoGrupo(env,chamar,grupo){
  if(!GRUPO.test(grupo??'')||grupo===env.LF_CENTRAL_GRUPO_PILOTO)return env
  const {escopo:s}=await localizarEscopoWhatsApp(env,chamar,{grupo})
  if(!s)return env
  const grant=await chamar('/rest/v1/rpc/central_whatsapp_piloto_status',{method:'POST',body:JSON.stringify({
    p_org:s.org,p_empresa:s.empresa,p_usuario:s.usuario,p_grupo:s.grupo,p_instancia:s.instancia})})
  return mesmoEscopoWhatsAppIndividual(grant,s)&&grant.ativo===true?envDoEscopo(env,s):env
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
