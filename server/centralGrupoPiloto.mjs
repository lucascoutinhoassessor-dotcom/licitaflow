import { createHash,timingSafeEqual } from 'node:crypto'
const hex=/^[a-f0-9]{64}$/
const grupoOk=/^\d[\d-]{9,59}@g\.us$/
const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const negar=()=>({status:404,json:{ignorar:true}})
export async function eventoGrupoPiloto(b,{chave,grupoPiloto,orgPiloto,tokenHash,chamar,central}){
  if(!uuid.test(orgPiloto||'')||!hex.test(tokenHash||'')||!grupoOk.test(grupoPiloto||'')||b?.grupo!==grupoPiloto||b.protocolo_grupo!=='central-piloto-v1'||
     !['acesso','sessao','pergunta','resultado','recibo','validar_envio'].includes(b.tipo)||
     typeof chave!=='string'||!hex.test(chave)||typeof central!=='function')return negar()
  if(!timingSafeEqual(createHash('sha256').update(chave).digest(),Buffer.from(tokenHash,'hex')))return negar()
  const acesso=await chamar('/rest/v1/rpc/consultora_acesso',{
    method:'POST',body:JSON.stringify({p_grupo:grupoPiloto})
  })
  if(!acesso||acesso.org_id!==orgPiloto||acesso.grupo!==grupoPiloto||b.instancia!==acesso.instancia||!Array.isArray(acesso.numeros))return negar()
  // A entrada nova não chama nem altera a Consultora; o endpoint antigo segue intacto.
  return await central(b,acesso)||negar()
}
