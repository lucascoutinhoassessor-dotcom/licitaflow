import { timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { lerArtefatosLocais, validarEAplicarCarga } from '../scripts/integracao-carga-mercado.mjs'
import { conectarCargaMercado } from '../scripts/consumir-carga-mercado.mjs'
import { coletarCandidataPca, artefatoPcaConfirmado } from '../scripts/coletar-candidata-pca.mjs'

// A SEGES aceita dois meses por execução. Preserve os pares antigos sem
// apresentá-los como se tivessem sido consultados outra vez.
export function inicioSeges(primeiro, agora = new Date()) {
  const hoje = new Date(+agora - 10800000)
  const limite = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth()-1, 1)).toISOString().slice(0,10)
  return primeiro < limite ? limite : primeiro
}
export function juntarSeges(ativos, novos, de) {
  const saida = {}
  for (const k of ['panorama','indicadores']) {
    const mantidos = JSON.parse(ativos[k]).dias.filter(d => d.day < de)
    saida[k] = Buffer.from(JSON.stringify({ ...novos[k], dias:[...mantidos, ...novos[k].dias] }))
  }
  return saida
}

const BASES = ['homologadas','pca']
// O navegador espera 115 s e a função tem 120 s. Reserva tempo para confirmar
// a falha no banco, mesmo se a fonte não respeitar o AbortSignal.
export function coletorComPrazo(coletar, fim=Date.now()+85_000) {
  return async (...args) => {
    const controller=new AbortController()
    let timer
    const prazo=new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        const erro = new DOMException('Prazo da fonte', 'TimeoutError')
        reject(erro)
        controller.abort(erro)
      },Math.max(1,fim-Date.now()))
    })
    try { return await Promise.race([Promise.resolve().then(()=>coletar(...args,controller.signal)),prazo]) }
    finally { clearTimeout(timer) }
  }
}
const ref = b => lerArtefatosLocais(b,fileURLToPath(new URL(b==='pca'?'./dados-pca/':'../src/data/',import.meta.url)))
const eq = (cabecalho,s) => {
  const candidato=Buffer.from(typeof cabecalho==='string'?cabecalho:'')
  const esperado=Buffer.from('Bearer '+s)
  return candidato.length===esperado.length && timingSafeEqual(candidato,esperado)
}
async function jsonLimitado(res) {
  if(!res.ok || !res.body)throw Object.assign(new Error('fonte'),{diagnosticoFonte:'homologadas_http'})
  const reader=res.body.getReader(), chunks=[]
  let total=0
  for(;;){
    const { done,value }=await reader.read()
    if(done)break
    total+=value.length
    if(total>4_000_000){
      await reader.cancel().catch(() => undefined)
      throw Object.assign(new Error('volume'),{diagnosticoFonte:'homologadas_volume'})
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
function origemInterna(env) {
  if(env.VERCEL_ENV==='production')return 'https://licitaforce.com.br'
  return /^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL??'')?'https://'+env.VERCEL_URL:null
}
export function produtorHttp(env,fetcher=fetch,referencia=ref) {
  const origen=origemInterna(env)
  if(!origen || env.MERCADO_COLETA_TRANSPORTE?.length<40 || !env.MERCADO_COLETA_TRANSPORTE)throw new Error('coletor indisponível')
  return async(b,ativos,sinal)=>{
    const f=ativos??await referencia(b)
    if(b==='pca'){
      const r=await coletarCandidataPca(f.indice,{fetcher,sinal})
      return artefatoPcaConfirmado(r)
    }
    const dias=JSON.parse(f.panorama).dias.map(d=>d.day).sort()
    if(!dias.length)throw new Error('base de referência indisponível')
    const headers={Authorization:'Bearer '+env.MERCADO_COLETA_TRANSPORTE,'Content-Type':'application/json'}
    if(env.VERCEL_ENV!=='production'&&env.VERCEL_AUTOMATION_BYPASS_SECRET)
      headers['x-vercel-protection-bypass']=env.VERCEL_AUTOMATION_BYPASS_SECRET
    const de = inicioSeges(dias[0])
    const r=await fetcher(origen+'/api/mercado-artefatos',{
      method:'POST',headers,body:JSON.stringify({de}),redirect:'error',signal:sinal?AbortSignal.any([sinal,AbortSignal.timeout(95_000)]):AbortSignal.timeout(95_000),
    })
    const d=await jsonLimitado(r)
    return juntarSeges(f, d, de)
  }
}

export function criarCargaHttp({env=process.env,fetcher=fetch,referencia=ref}={}) {
  return async(req,res)=>{
    const fimColeta=Date.now()+85_000
    res.setHeader('Cache-Control','no-store')
    if(env.MERCADO_WORKER_AUTORIZADO!=='1')return res.status(503).json({erro:'coletor indisponível'})
    const token=req.headers?.authorization
    const agenda=req.method==='GET'
    const manual=req.method==='POST'
    const solicitada=req.query?.base
    const bases=agenda?(solicitada===undefined?BASES:[solicitada]):[req.body?.base]
    if(!agenda&&!manual)return res.status(405).json({erro:'método inválido'})
    if(agenda){
      if(!env.MERCADO_COLETA_AGENDA||env.MERCADO_COLETA_AGENDA.length<40||!eq(token,env.MERCADO_COLETA_AGENDA))
        return res.status(401).json({erro:'acesso negado'})
      if (solicitada!==undefined && !BASES.includes(solicitada)) return res.status(400).json({erro:'base inválida'})
    }else if(!/^Bearer \S+$/.test(token??'')||!BASES.includes(bases[0]))
      return res.status(400).json({erro:'pedido inválido'})
    try{
      const url=env.SUPABASE_URL||env.VITE_SUPABASE_URL
      if(env.VERCEL_ENV!=='production' && url?.replace(/\/$/,'')==='https://tbsjasyvnuylnjrqrtba.supabase.co')
        return res.status(503).json({erro:'ambiente de teste não isolado'})
      const rpc=conectarCargaMercado({url,key:env.SUPABASE_SERVICE_ROLE_KEY,fetcher,timeoutMs:10_000})
      const coletar=coletorComPrazo(produtorHttp(env,fetcher,referencia),fimColeta)
      if(manual){
        const anon=env.SUPABASE_ANON_KEY||env.VITE_SUPABASE_ANON_KEY
        if(!anon)return res.status(503).json({erro:'coletor indisponível'})
        const userRpc=async(nome,body)=>fetcher(new URL('/rest/v1/rpc/'+nome,url),{
          method:'POST',headers:{apikey:anon,Authorization:token,'Content-Type':'application/json'},
          body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8_000),
        })
        const acesso=await userRpc('admin_dados_mercado_status',{})
        if(!acesso.ok)return res.status(403).json({erro:'acesso negado'})
        if(!await rpc('svc_dados_mercado_sinal',{p_base:bases[0]}))
          return res.status(503).json({erro:'base indisponível'})
        const resposta=await userRpc('admin_dados_mercado_pedir',{p_base:bases[0]})
        if(!resposta.ok)return res.status(502).json({erro:'não foi possível registrar a atualização'})
        const p=await resposta.json()
        if(p.acao!=='agendada')return res.status(200).json(p)
      }
      const resultados=[]
      for(const base of bases)resultados.push(await validarEAplicarCarga({base,rpc,coletar,basePublicada:referencia}))
      return res.status(200).json({acao:'processada',resultados})
    }catch(erro){
      console.error('mercado-carga-nao-confirmada',{
        bases,origem:agenda?'automatica':'manual',rpc:erro?.rpc,
        status:erro?.status,codigo:erro?.codigo,natureza:erro?.natureza,
      })
      return res.status(503).json({erro:'carga não confirmada'})
    }
  }
}
export default criarCargaHttp()
