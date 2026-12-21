import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { validarSnapshotMercado } from './validar-snapshot-mercado.mjs'

const MAX_BYTES=12*1024*1024
const NOMES={
  pca:{indice:'indice.json'},
  homologadas:{panorama:'mercado-panorama-amostra.json',indicadores:'mercado-panorama-indicadores.json'},
}

export async function lerArtefatosLocais(base,diretorio) {
  if(!Object.hasOwn(NOMES,base))throw new Error('Base desconhecida.')
  const pares=[]
  for(const [tipo,arquivo] of Object.entries(NOMES[base])){
    const file=await open(join(diretorio,arquivo),'r')
    try{
      const st=await file.stat()
      if(!st.isFile()||st.size<=0||st.size>MAX_BYTES)throw new Error('Artefato fora do limite.')
      const buf=Buffer.alloc(st.size+1)
      let pos=0
      while(pos<buf.length){const read = await file.read(buf,pos,buf.length-pos,pos);if(!read.bytesRead)break;pos+=read.bytesRead;}
      if(pos!==st.size)throw new Error('Artefato mudou durante a leitura.')
      pares.push([tipo,buf.subarray(0,pos)])
    }finally{await file.close()}
  }
  return Object.fromEntries(pares)
}

function referenciaAtiva(res,base) {
  if(!res?.snapshot&&!res?.versao)return null
  const a=res.snapshot
  if(a?.base!==base||!a?.arquivos||typeof a.digestDoAcervo!=='string'||!res.versao)throw new Error('Referência ativa inconsistente.')
  return { files:Object.fromEntries(Object.entries(a.arquivos).map(([k,v])=>[k,Buffer.from(v,'utf8')])),digest:a.digestDoAcervo }
}

export async function validarEAplicarCarga({base,rpc,coletar,basePublicada}) {
  if(!Object.hasOwn(NOMES,base))throw new Error('Base desconhecida.')
  const p=await rpc('svc_dados_mercado_proxima',{p_base:base})
  if(!p)return { estado:'sem_pedido',base }
  const args={p_id:p.id,p_reserva:p.reserva}
  const finalizar=async(motivo)=>{
    if(!await rpc('svc_dados_mercado_concluir',{...args,p_motivo:motivo}))throw new Error('A rodada perdeu a reserva; nenhum resultado foi confirmado.')
  }
  try {
  let candidate,dbref,active
  try{dbref=await rpc('svc_dados_mercado_snapshot',{p_base:base});active=referenciaAtiva(dbref,base)}
  catch {await finalizar('validacao');return {estado:'mantida',motivo:'referência ativa indisponível'};}
  try{candidate=await coletar(base,active?.files ?? null)}
  catch(erro){
    const permitidas=['pca_sem_confirmacao','pca_limite','homologadas_http','homologadas_volume']
    const codigo=permitidas.includes(erro?.diagnosticoFonte)?erro.diagnosticoFonte:
      erro?.name==='TimeoutError'?'prazo':erro?.name==='AbortError'?'cancelado':
      erro?.name==='SyntaxError'?'resposta_invalida':'indeterminada'
    await finalizar('fonte')
    console.warn('mercado-carga-fonte',{base,codigo})
    return {estado:'mantida',motivo:'fonte indisponível'}
  }
  let referencia=active
  if(!referencia){
    try {
      const files=await basePublicada(base)
      const v=validarSnapshotMercado(base,files)
      if(v.decision!=='accept')throw new Error('Base publicada inválida')
      referencia={files,digest:v.metadata.digest}
    } catch {await finalizar('validacao');return {estado:'mantida',motivo:'base publicada indisponível para comparação'};}
  }
  const v=validarSnapshotMercado(base,candidate,referencia)
  if(v.decision==='unchanged'){
    if(!await rpc('svc_dados_mercado_concluir',{...args,p_versao_esperada:dbref?.versao??null,p_sem_alteracao:true}))throw new Error('A rodada perdeu a reserva; nenhum resultado foi confirmado.')
    return {estado:'sem_alteracao',base}
  }
  if(v.decision==='keep'){await finalizar('validacao');return {estado:'mantida',motivo:v.reason};}
  if(v.decision==='accept' && v.expectedDigest!==referencia.digest){await finalizar('validacao');return {estado:'mantida',motivo:'versão ativa mudou'};}
  const json=JSON.stringify({versao:1,base,escopo:'parcial',digestDoAcervo:v.metadata.digest,
    arquivos:Object.fromEntries(Object.entries(candidate).map(([k,vv])=>[k,vv.toString('utf8')]))})
  const ate=base==='pca'?v.metadata.dataColeta:v.metadata.ultimoDia
  const linhas=base==='pca'?v.metadata.itens:JSON.parse(candidate.panorama.toString('utf8')).dias.reduce((s,x)=>s+x.outcomes,0)
  if(Buffer.byteLength(json)>MAX_BYTES){await finalizar('validacao');return {estado:'mantida',motivo:'artefato acima do limite'};}
  const ok=await rpc('svc_dados_mercado_concluir',{...args,p_snapshot:json,p_ate:ate,p_linhas:linhas,p_versao_esperada:dbref?.versao??null})
  if(!ok)throw new Error('A rodada perdeu a reserva; a nova carga não foi confirmada.')
  return {estado:'concluida',base,linhas,ate,escopo:'parcial'}
  } catch (erro) {
    // Uma recusa/queda ao confirmar a candidata também precisa liberar a reserva.
    // A RPC só altera uma rodada ainda em andamento com a mesma reserva: se a
    // confirmação anterior já gravou, esta tentativa não apaga o resultado.
    try { await finalizar('validacao') } catch { /* preserva a falha original */ }
    throw erro
  }
}
