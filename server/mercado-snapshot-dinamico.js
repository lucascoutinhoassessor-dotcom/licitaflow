import { validarSnapshotMercado } from '../scripts/validar-snapshot-mercado.mjs'
import { emCache } from './protecao.js'

const emCurso = new Map()
const MAX_RESPONSE = 12*1024*1024+4096
const SHA256 = /^[a-f0-9]{64}$/
const PROJETO = /^https:\/\/[a-z0-9]+\.supabase\.co$/
const carregarJson = async resposta => {
  if(!resposta.ok || Number(resposta.headers.get('content-length')??0)>MAX_RESPONSE) return null
  const r=resposta.body?.getReader()
  if(!r)return null
  const bytes=[];let total=0
  for(;;){
    const {value,done}=await r.read()
    if(done)break
    total+=value?.length??0
    if(total>MAX_RESPONSE){await r.cancel();return null}
    bytes.push(value)
  }
  return JSON.parse(Buffer.concat(bytes).toString('utf8'))
}

export async function lerSnapshotDinamicoMercado(tipo, env, fetcher=fetch) {
  if(env.MERCADO_CARGA_DINAMICA!=='1' || !['pca','homologadas'].includes(tipo))return null
  const url=(env.SUPABASE_URL||env.VITE_SUPABASE_URL||'').replace(/\/$/,'')
  const service=env.SUPABASE_SERVICE_ROLE_KEY
  if(!PROJETO.test(url) || typeof service!=='string' || service.length<30)return null
  const chave=url+':'+tipo
  if(emCurso.has(chave))return emCurso.get(chave)
  const p=emCache('snapshot-mercado-independente',chave,180_000,async()=>{
    try{
      const r=await fetcher(url+'/rest/v1/rpc/svc_dados_mercado_snapshot',{
        method:'POST',headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},
        body:JSON.stringify({p_base:tipo}),redirect:'error',signal:AbortSignal.timeout(7_000),
      })
      const d=await carregarJson(r), s=d?.snapshot
      if(!s||!SHA256.test(d.versao??'')||!SHA256.test(s.digestDoAcervo??'')||s.base!==tipo||s.escopo!=='parcial'||!s.arquivos)return null
      const arquivos=Object.fromEntries(Object.entries(s.arquivos).map(([k,v])=>[k,Buffer.from(v,'utf8')]))
      const check=validarSnapshotMercado(tipo,arquivos,{files:arquivos,digest:s.digestDoAcervo})
      if(check.decision!=='unchanged')return null
      return Object.fromEntries(Object.entries(arquivos).map(([k,v])=>[k,JSON.parse(v.toString('utf8'))]))
    }catch{return null}
  },8,value=>value!==null).finally(()=>emCurso.delete(chave))
  emCurso.set(chave,p)
  return p
}
