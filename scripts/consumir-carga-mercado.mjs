import { lerArtefatosLocais, validarEAplicarCarga } from './integracao-carga-mercado.mjs'
import { resolve } from 'node:path'
import { pathToFileURL,fileURLToPath } from 'node:url'

export function conectarCargaMercado({url,key,fetcher=fetch,timeoutMs=20_000}) {
  const endpoint = new URL(url)
  if (endpoint.protocol!=='https:' || !/^[a-z0-9]+\.supabase\.co$/.test(endpoint.hostname) || endpoint.port ||
    endpoint.pathname!=='/' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    typeof key!=='string' || key.length<30) throw new Error('Projeto ou chave de serviço não configurados.')
  const permitidas=new Set(['svc_dados_mercado_proxima','svc_dados_mercado_snapshot','svc_dados_mercado_concluir','svc_dados_mercado_sinal'])
  return async (nome,body)=>{
    if(!permitidas.has(nome))throw new Error('RPC de carga inválida.')
    try {
    const r=await fetcher(new URL('/rest/v1/rpc/'+nome,endpoint),{
      method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(timeoutMs),
    })
    if(!r.ok){
      const codigo=(await r.json().catch(()=>null))?.code
      throw Object.assign(new Error('O serviço da carga de mercado respondeu HTTP '+r.status),{
        status:r.status,codigo:typeof codigo==='string'&&/^[A-Z0-9]{5,12}$/.test(codigo)?codigo:undefined,
      })
    }
    return await r.json()
    } catch(erro) {
      // Nome fixo da RPC permite diagnosticar sem registrar payload, chave ou dados.
      throw Object.assign(new Error('A chamada de carga não foi confirmada.'),{
        rpc:nome,status:erro?.status,codigo:erro?.codigo,natureza:erro?.name,
      })
    }
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try {
    const [modo,base,dir]=process.argv.slice(2)
    if(modo!=='--processar' || !['homologadas','pca'].includes(base) || !dir)throw new Error('Uso: node scripts/consumir-carga-mercado.mjs --processar pca|homologadas DIRETORIO_DE_ARTEFATOS')
    const rpc=conectarCargaMercado({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY})
    const baseline=base==='pca' ? new URL('../server/dados-pca/',import.meta.url) : new URL('../src/data/',import.meta.url)
    console.log(JSON.stringify(await validarEAplicarCarga({base,rpc,coletar:()=>lerArtefatosLocais(base,dir),basePublicada:()=>lerArtefatosLocais(base,fileURLToPath(baseline))})))
  } catch(e){console.error(e.message);process.exitCode=1}
}
