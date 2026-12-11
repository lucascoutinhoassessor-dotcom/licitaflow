import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as esperar } from 'node:timers/promises'
import { resolve } from 'node:path'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { conectarCargaMercado } from './consumir-carga-mercado.mjs'
import { lerArtefatosLocais, validarEAplicarCarga } from './integracao-carga-mercado.mjs'

const exec=promisify(execFile)
const hojeBrt = ()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const fonteLocal=({base})=>fileURLToPath(new URL(base==='pca'?'../server/dados-pca/':'../src/data/',import.meta.url))
const basePublicada=base=>lerArtefatosLocais(base,fonteLocal({base}))

export function janelaArquivosMercado(documento,hoje) {
  const d=new Set(documento?.dias?.map(x=>x.day)??[])
  if (!d.size||d.size>1000) throw new Error('Base previamente publicada indisponível.')
  const inicio=[...d].sort()[0]
  const valido=x=>typeof x==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x
  if(!valido(inicio)||!valido(hoje)||hoje<inicio||Date.parse(hoje)-Date.parse(inicio)>62*86400000)throw new Error('Janela de coleta requer backfill separado.')
  const indiceMes=x=>Number(x.slice(0,4))*12+Number(x.slice(5,7))
  if(indiceMes(hoje)-indiceMes(inicio)>1)throw new Error('A janela abrange partições intermediárias: use backfill separado.')
  const meses=[...new Set([inicio.slice(0,7),hoje.slice(0,7)])]
  return {inicio,hoje,meses}
}

export function produtorMercado(cache) {
  if(typeof cache!=='string'||!cache.trim())throw new Error('Forneça o diretório de cache do coletor independente.')
  return async(base,activeFiles)=>{
    const files=activeFiles??await basePublicada(base)
    if(base==='pca'){
      const {coletarCandidataPca,artefatoPcaConfirmado}=await import('./coletar-candidata-pca.mjs')
      const alvos=process.env.MERCADO_PCA_ALVOS ? JSON.parse(process.env.MERCADO_PCA_ALVOS) : undefined
      const r=await coletarCandidataPca(files.indice,{alvos})
      return artefatoPcaConfirmado(r)
    }
    const plano=janelaArquivosMercado(JSON.parse(files.panorama),hojeBrt())
    const script=fileURLToPath(new URL('./coletar-candidata-homologadas.py',import.meta.url))
    const {stdout}=await exec('python3',[script,'--cache',resolve(cache),'--de',plano.inicio,'--ate',plano.hoje,...plano.meses],{
      timeout:95_000,maxBuffer:12*1024*1024,windowsHide:true,
    })
    const data=JSON.parse(stdout)
    return {panorama:Buffer.from(JSON.stringify(data.panorama)),indicadores:Buffer.from(JSON.stringify(data.indicadores))}
  }
}
export async function executarRodadaMercado({rpc,coletar,referencia=basePublicada}) {
  const status=[]
  for(const base of ['pca','homologadas']){
    try{status.push({base,...await validarEAplicarCarga({base,rpc,coletar,basePublicada:referencia})})}
    catch {status.push({base,estado:'nao_confirmada'});}
  }
  return status
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try{
    const [modo,cache]=process.argv.slice(2)
    if(!['--processar-fontes','--acompanhar-fontes'].includes(modo)||!cache||process.env.MERCADO_WORKER_AUTORIZADO!=='1')throw new Error('Worker separado não habilitado para execução.')
    const rpc=conectarCargaMercado({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY})
    const rodar=async()=>console.log(JSON.stringify(await executarRodadaMercado({rpc,coletar:produtorMercado(cache)})))
    if(modo==='--processar-fontes')await rodar()
    else {
      // Processo isolado (requer hospedeiro de worker; não fica rodando na requisição web).
      const interromper=new AbortController()
      process.once('SIGTERM',()=>interromper.abort())
      process.once('SIGINT',()=>interromper.abort())
      while(!interromper.signal.aborted){
        await rodar()
        await esperar(60_000,undefined,{signal:interromper.signal}).catch(e=>{if(e.name!=='AbortError')throw e})
      }
    }
  }catch(e){console.error(e.message);process.exitCode=1}
}
