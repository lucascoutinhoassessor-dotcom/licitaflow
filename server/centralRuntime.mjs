// Composição do mesmo executor incremental: nenhum servidor escuta ao importar.
// O chamador do ambiente isolado fornece o pareamento do canal autorizado e
// as dependências existentes. Sem treino, checkout ou acesso ao Windows aqui.
import { criarCallback } from './centralCallback.mjs'
import { criarMotorCentral } from './centralMotor.mjs'
import {ambienteCotaCentral} from './centralCotaGratuita.mjs'
import { criarRespostaDm, criarRespostaVinculoDm } from './centralDmResumo.mjs'

export function criarRuntimeCentral({
 enabled=false,resolverCanal,rpc,enviar,dmResponder,dmReceber,dmEnviarPrivado,timeoutMs=10_000,agora=Date.now,...configuracaoServidor
}={}){
 if(!enabled)return criarCallback()
 const exigeCota=process.env.NODE_ENV==='production'||process.env.VERCEL_ENV==='production'||process.env.LF_CENTRAL_ATIVA==='1'
 const perfilCotaGratuita=exigeCota?ambienteCotaCentral(process.env):configuracaoServidor.perfilCotaGratuita
 const motor=criarMotorCentral({...configuracaoServidor,perfilCotaGratuita,agora})
 return criarCallback({enabled:true,agora,resolverCanal,rpc,enviar,dmResponder:dmResponder??(dmEnviarPrivado?criarRespostaVinculoDm(dmEnviarPrivado):undefined),dmReceber:dmReceber??(dmEnviarPrivado?criarRespostaDm(dmEnviarPrivado):undefined),motor,timeoutMs})
}
