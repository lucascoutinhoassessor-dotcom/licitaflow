import {createHash} from 'node:crypto'
const BASE='https://compras.api.portaldecompraspublicas.com.br'
const sem=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
/** Somente identifica o portal; nunca acessa uma URL arbitrária informada pelo cliente. */
export function codigoChatPcp(origem){try{const u=new URL(origem);if(!['portaldecompraspublicas.com.br','www.portaldecompraspublicas.com.br'].includes(u.hostname)||u.protocol!=='https:')return null;const n=u.searchParams.get('codigoLicitacao')??/-(\d{1,12})\/?$/.exec(u.pathname)?.[1];return n&&/^\d{1,12}$/.test(n)?n:null}catch{return null}}
export function mensagemPublicaPcp(f){
 if(!f||typeof f.frase!=='string'||!f.frase.trim())return null
 const texto=f.frase.trim().slice(0,4000),autor=String(f.apelido??'').slice(0,80),s=String(f.dataHoraFrase??'')
 const quando=Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(s)?s:s+'-03:00');if(!Number.isFinite(quando))return null
 const normal=sem(texto),convocacao=/convoc|solicit[oa].*(?:envio|envi|document|proposta)|prazo.*(?:anexo|proposta|document)/.test(normal)
 const importante=convocacao||/desclassific|inabilit|intencao de recurso|fase recursal|suspens|retomad|negoci|prazo.*encerr|prazo.*recurso/.test(normal)
 return {id:createHash('sha256').update(autor+'|'+quando+'|'+texto).digest('hex'),autor,texto,quando:new Date(quando).toISOString(),convocacao,importante,doOrgao:!/^(f\.|fornecedor)/i.test(autor)&&/\b(?:pregoeir[oa]|agente|comissao|sistema|operador[ae]?|equipe|condutor[ae]?)\b/.test(sem(autor))}
}
export async function consultarChatPublico(origem,anterior,{fetcher=fetch,agora=new Date()}={}){
 const codigo=codigoChatPcp(origem)
 if(!codigo)return {fonte:'conector',estado:'conector_necessario',ultima_leitura:null,motivo:'O chat deste portal precisa de um conector autorizado. Consultar publicações não confirma leitura do chat.'}
 try{
  const r=await fetcher(`${BASE}/v1/licitacao/${codigo}/chat?pagina=1`,{headers:{Accept:'application/json','User-Agent':'LicitaForce/1.0'},signal:AbortSignal.timeout(12000)})
  if(!r.ok)throw Error(`Portal respondeu ${r.status}`)
  const j=await r.json();if(!Array.isArray(j.frasesChat))throw Error('Resposta de chat inválida')
  const mensagens=j.frasesChat.map(mensagemPublicaPcp).filter(Boolean).sort((a,b)=>Date.parse(a.quando)-Date.parse(b.quando)).slice(-300)
  return {fonte:'pcp',estado:'consultado',ultima_leitura:agora.toISOString(),mensagens,parcial:j.frasesChat.length>=300,erro:null}
 }catch(e){return {...(anterior??{}),fonte:'pcp',estado:'falha',erro:e instanceof Error?e.message:'Não foi possível ler o chat',tentado_em:agora.toISOString()}}
}
/** Primeira leitura registra a referência; mensagens históricas não viram convocações novas. */
export function eventosChatPublico(antes,depois,agora=new Date()){
 if(!antes?.ultima_leitura||depois?.estado!=='consultado')return []
 const vistos=new Set((antes.mensagens??[]).map(m=>m.id)),desde=Date.parse(antes.ultima_leitura)-5*60e3
 return (depois.mensagens??[]).filter(m=>!vistos.has(m.id)&&m.doOrgao&&Date.parse(m.quando)>=desde&&Date.parse(m.quando)<=agora.getTime()+60000).map(m=>({tipo:'chat',nivel:m.importante?'alto':'medio',titulo:m.convocacao?'Convocação publicada no chat':m.importante?'Mensagem de atenção no chat':'Mensagem do órgão no chat',detalhe:{fonte:'pcp',mensagem_id:m.id,autor:m.autor,texto:m.texto,quando:m.quando,convocacao:m.convocacao,orientacao:m.convocacao?'Confira a empresa e os itens convocados, o documento solicitado e o prazo exato da mensagem no portal.':'Leia a mensagem completa no portal para conferir se exige uma ação da sua empresa.'}}))
}

/** Fila por aparelho: falha em um destino não repete os pushes já confirmados. */
export async function enviarAlertasChat({token,rpc,chamar,webpush}){
 const fila=(await rpc('sentinela_chat_retirar',{p_token:token}))??[]
 if(!fila.length)return {enviados:0,falhas:0}
 const[chave]=(await chamar('/rest/v1/push_vapid?select=publica,privada&id=eq.true'))??[]
 let enviados=0,falhas=0
 if(chave)webpush.setVapidDetails('https://licitaforce-app.vercel.app',chave.publica,chave.privada)
 for(let de=0;de<fila.length;de+=10)await Promise.all(fila.slice(de,de+10).map(async f=>{
  let status=503
  if(chave)try{await webpush.sendNotification({endpoint:f.endpoint,keys:{p256dh:f.p256dh,auth:f.auth}},JSON.stringify(f.payload),{TTL:1800,urgency:'high',timeout:10000});status=201;enviados++}catch(e){status=e?.statusCode||503;falhas++}
  else falhas++
  await rpc('sentinela_chat_concluir',{p_token:token,p_id:f.id,p_reserva:f.reserva,p_status:status})
 }))
 return {enviados,falhas}
}
