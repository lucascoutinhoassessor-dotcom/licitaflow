// Recebe os eventos apenas pela rede interna do Compose. Sem portas publicadas.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const instancia = 'licitaforce'
const api = 'https://licitaforce.com.br/api/push'
const segredo = process.env.CONSULTORA_TOKEN
const gancho = '/eventos/' + createHash('sha256').update('evento:' + segredo).digest('hex')
const local = 'http://evolution:8080/'
const numero = n => String(n || '').split('@')[0].split(':')[0].replace(/^(55\d{2})9(\d{8})$/, '$1$2')

export function extrair(evento, agora = Date.now()) {
  if (evento?.instance !== instancia || evento.event !== 'messages.upsert') return null
  const d = evento.data, k = d?.key
  if (!/^[0-9-]{10,60}@g\.us$/.test(k?.remoteJid) || !/^[\w-]{4,128}$/.test(k.id)) return null
  const ts = Number(d.messageTimestamp)
  if (!Number.isFinite(ts) || Math.abs(agora - ts*1000)>300000) return null
  const texto = d.message?.conversation ?? d.message?.extendedTextMessage?.text
  if (typeof texto !== 'string') return null
  if (/^ia\s/i.test(texto.trim()) && !texto.trim().startsWith('IA ')) return null
  const m = texto.trim().match(/^(?:@?licitaforce|\/?ia)(?:[\s,:!?-]+)([\s\S]{1,1200})$/i)
  if (!m?.[1].trim()) return null
  return { grupo:k.remoteJid, evento:k.id, pergunta:m[1].trim(), proprio:k.fromMe===true,
    remetente:k.participant, alternativo:k.participantAlt }
}

export function identificar(d, membros, permissao) {
  const permitidos = new Set(permissao.numeros.map(numero))
  const telefone = p => [p.phoneNumber,p.id,p.jid].find(v=>typeof v==='string' && v.endsWith('@s.whatsapp.net'))
  const fones = membros.map(p=>numero(telefone(p)))
  if (!fones.length || fones.some(n=>!n || !permitidos.has(n)) || !fones.includes(numero(permissao.dono))) return null
  if (d.proprio) return permissao.dono
  const membro = membros.find(p=>[p.id,p.phoneNumber,p.jid,p.lid].some(id=>id && (id===d.remetente || id===d.alternativo)))
  return membro && telefone(membro)?.split('@')[0].split(':')[0]
}

async function json(url, op, tempo=20000) {
  const r = await fetch(url,{...op,redirect:'error',signal:AbortSignal.timeout(tempo)})
  if (!r.ok) throw Error('HTTP ' + r.status)
  return r.json()
}
function painel(body) {
  return json(api,{method:'POST',headers:{'content-type':'application/json','x-consultora':segredo},
    body:JSON.stringify({acao:'whatsapp-consultora',instancia,...body})},60000)
}
function evo(rota, body) {
  return json(local + rota,{headers:{'content-type':'application/json',apikey:process.env.CHAVE},
    ...(body ? {method:'POST',body:JSON.stringify(body)} : {})})
}
async function membros(grupo) {
  const r = await evo('group/findGroupInfos/' + instancia + '?groupJid=' + encodeURIComponent(grupo))
  if (r.id !== grupo || !Array.isArray(r.participants)) throw Error('Grupo indisponível')
  return r.participants
}

export async function atender(d, canal = painel, consultar = membros, enviar = evo) {
  const ref = { grupo:d.grupo,evento:d.evento }
  const a = await canal({tipo:'acesso',grupo:d.grupo})
  if (!a.numeros) return
  const autor = identificar(d,await consultar(d.grupo),a)
  if (!autor) return
  const r = await canal({tipo:'pergunta',...ref,autor,pergunta:d.pergunta})
  if (!r.texto) return
  let enviada=false
  try {
    if (identificar(d,await consultar(d.grupo),{...a,numeros:r.numeros}) !== autor) return
    await enviar('message/sendText/' + instancia,{number:d.grupo,text:r.texto})
    enviada=true
  } finally { await canal({tipo:'resultado',...ref,enviada}) }
}

async function configurar() {
  if (!/^[a-f0-9]{64}$/.test(segredo || '') || !process.env.CHAVE) throw Error('Configuração ausente')
  const url = 'http://consultora:8787' + gancho
  const atual = await evo('webhook/find/' + instancia)
  if (atual?.url && !atual.url.startsWith('http://consultora:8787/')) throw Error('Webhook já utilizado')
  if (atual?.url !== url || !atual.enabled || !atual.events?.includes('MESSAGES_UPSERT')) {
    await evo('webhook/set/' + instancia,{webhook:{enabled:true,url,byEvents:false,base64:false,events:['MESSAGES_UPSERT']}})
  }
  const config = await evo('settings/find/' + instancia)
  if (config.groupsIgnore) await evo('settings/set/' + instancia,{...config,groupsIgnore:false})
  return painel({tipo:'saude'})
}

const marcadorCentral = /^\s*central(?:[\s,:!?-]+|$)/i
const marcadorConsultora = /^(?:@?licitaforce|\/?ia)(?:[\s,:!?-]+|$)/i
const conversaCentral = /^(?:tem edit(?:al|ais) de |(?:e )?at[eé]\s+(?:R\$\s*)?\d)/iu
const grupoCentral = /^[0-9-]{10,60}@g\.us$/
const idEvento = /^[\w-]{4,128}$/
// Mensagens digitadas no celular (Android e iPhone). As enviadas pela Evolution ou pelo WhatsApp Web
// começam com 3EB0 e não se distinguem entre si: nunca são tratadas como pergunta.
const idCelular = /^(?:3A[0-9A-F]{18}|(?!3E)[0-9A-F]{32})$/i
const foneCentral = v => typeof v === 'string' && /^(55\d{10,11})(?::\d+)?@s\.whatsapp\.net$/.exec(v)?.[1]
const numeroBr = v => typeof v === 'string' && /^55\d{10,11}$/.test(v) ? numero(v) : ''
const idMembro = p => [p.id,p.jid,p.lid,p.phoneNumber].filter(x=>typeof x==='string'&&x.length<=120)

export function criarRelayCentral({grupo,servico,token,consultar,identidade,chamar,enviar,recibosIndividuais=false,conversaLivre=false,proprioNumero=false,marca=null,atrasoMaximo=300000,agora=Date.now,diagnosticar=()=>{}}) {
  const service = numeroBr(servico)
  if (!grupoCentral.test(grupo??'') || !service || !/^[a-f0-9]{64}$/.test(token??'') ||
      ![consultar,identidade,chamar,enviar,agora].every(f=>typeof f==='function')) return null

  const ids = new Map(), acks = new Map(), enviados = new Map()
  function expirar() {
    const t = agora()
    for(const m of [ids,acks,enviados]) for(const [id,v] of m) if(v.expira<=t)m.delete(id)
  }
  async function verificar(autorIds,proprio) {
    const conta = await identidade()
    if (numeroBr(foneCentral(conta))!==service) return null
    const info = await consultar(grupo)
    if(info?.id!==grupo || !Array.isArray(info.participants) || info.size!==info.participants.length ||
      info.participants.length!==2) return null
    const pessoas = info.participants.map(p=>{
      if(!p||typeof p!=='object')return null
      const aliases=idMembro(p), fones=[...new Set(aliases.map(foneCentral).filter(Boolean).map(numeroBr))]
      return fones.length===1?{aliases,numero:fones[0]}:null
    })
    if (pessoas.some(p=>!p) || new Set(pessoas.map(p=>p.numero)).size!==2) return null
    const contas = pessoas.filter(p=>p.numero===service)
    // O dono do número conectado conversa em nome do único cliente autorizado deste grupo de duas pessoas.
    const autores = pessoas.filter(p=>proprio?p.numero!==service:p.aliases.some(id=>autorIds.includes(id)))
    if (contas.length!==1 || autores.length!==1 || autores[0].numero===service) return null
    return {autor:autores[0].numero,presentes:[autores[0].numero],
      audiencia_grupo:pessoas.map(p=>p.numero).sort(),numero_servico:service}
  }
  // Computador ou WhatsApp Web usa o mesmo tipo de id dos envios automáticos: só conta como pessoa sem o sinal do sistema.
  const digitadoNoComputador=d=>!!marca&&!idCelular.test(d.key.id??'')&&
    !(d.message?.conversation??d.message?.extendedTextMessage?.text??marca).includes(marca)
  const cmd=(tipo,evento,body={})=>chamar({acao:'whatsapp-central-piloto',tipo,evento,grupo,instancia,
    protocolo_grupo:'central-piloto-v1',audiencia_protocolo:'completa-v1',...body},token)
  return {
    reservar(ev) {
      const dados=ev?.data
      if(ev?.instance!==instancia || dados?.key?.remoteJid!==grupo) return false
      if(ev.event==='messages.update') return recibosIndividuais
      const texto=dados?.message?.conversation??dados?.message?.extendedTextMessage?.text
      if(ev.event!=='messages.upsert'||typeof texto!=='string')return false
      if(marcadorCentral.test(texto)||conversaCentral.test(texto.trim()))return true
      if(dados.key.fromMe===true) {
        expirar()
        if(!texto.trim()||enviados.has(texto.trim())||marcadorConsultora.test(texto.trim()))return false
        const celular=idCelular.test(dados.key.id??'')
        if(proprioNumero&&conversaLivre&&(celular||digitadoNoComputador(dados)))return true
        try { diagnosticar(celular?'ignorada_numero_do_assistente':'ignorada_automatica_ou_whatsapp_web') } catch {}
        return false
      }
      // Só neste grupo exato, de duas pessoas: toda mensagem de texto do cliente é conversa,
      // menos o chamado explícito da Consultora. As próprias respostas nunca voltam ao assistente.
      return conversaLivre&&dados.key.fromMe===false&&!!texto.trim()&&!marcadorConsultora.test(texto.trim())
    },
    async atender(ev) {
      const d=ev.data, k=d.key
      expirar()
      if(ev.event==='messages.update') {
        // Só efeitos após confirmação explícita e correlação com aceite desta ponte.
        if(!recibosIndividuais || k.fromMe!==true || !idEvento.test(k.id??''))return false
        const ack=acks.get(k.id)
        if(!ack || ack.registrando || d.update?.status!=='DELIVERY_ACK' ||
            numeroBr(foneCentral(d.update.participant))!==ack.autor)return false
        try {
          ack.registrando=true
          const escopo=await verificar(ack.autorIds)
          if(!escopo||escopo.autor!==ack.autor)return false
          const v=await cmd('recibo',ack.evento,{...escopo,destinatario:ack.autor,confirmacao_recibo:'destinatario-confirmado-v1',id:k.id,estado:'entrega',em:new Date(agora()).toISOString()})
          if (v?.ok===true) acks.delete(k.id)
        } finally {ack.registrando=false}
        return true
      }
      // Diagnostico apenas por etapa. Nunca registrar mensagem, numero, token, URL ou ID.
      const proprio=proprioNumero&&conversaLivre&&k.fromMe===true&&(idCelular.test(k.id??'')||digitadoNoComputador(d))
      const parar=(etapa,http)=>{
        try { diagnosticar(etapa, http) } catch {}
        return false
      }
      const classificar=e=>/^(?:HTTP )([1-5][0-9]{2})$/.exec(e?.message??'')?.[1]
      const verificarComSinal=async(autorIds,etapa)=>{
        try {
          return await verificar(autorIds,proprio) || parar(etapa)
        } catch(e) { return parar(etapa, classificar(e)) }
      }
      const chamarComSinal=async(tipo,corpo)=>{
        try { return await cmd(tipo,k.id,corpo) }
        catch(e) { return parar(tipo+'_http',classificar(e)) }
      }
      if ((k.fromMe!==false&&!proprio) || !idEvento.test(k.id??'') ||
          !Number.isFinite(Number(d.messageTimestamp)) || Number(d.messageTimestamp)*1000-agora()>300000||agora()-Number(d.messageTimestamp)*1000>atrasoMaximo)
        return parar('evento_invalido')
      if (ids.has(k.id)) return false
      if (ids.size>=256 || acks.size>=256) return parar('limite_local')
      const texto=d.message?.conversation??d.message?.extendedTextMessage?.text
      const pergunta=typeof texto==='string'?texto.replace(marcadorCentral,'').trim():''
      if(!pergunta||pergunta.length>1200)return parar('pergunta_invalida')
      ids.set(k.id,{expira:agora()+600000})
      const autorIds=[k.participant,k.participantAlt].filter(x=>typeof x==='string')
      const escopo=await verificarComSinal(autorIds,'audiencia_inicial')
      if(!escopo)return false
      const a=await chamarComSinal('acesso',escopo)
      if(a===false)return false
      // O receptor do #229 nao negocia audiencia completa.
      if (a?.central!==true || a.audiencia_protocolo!=='completa-v1' ||
          !Array.isArray(a.numeros) || a.numeros.length!==1 || numeroBr(a.numeros[0])!==escopo.autor)
        return parar('acesso_nao_confirmado')
      const r=await chamarComSinal('pergunta',{...escopo,pergunta})
      if(r===false)return false
      if(typeof r?.texto!=='string'||!r.texto.trim()||r.texto.length>12000)return parar('sem_resposta')
      const antes=await verificarComSinal(autorIds,'audiencia_final')
      if(!antes)return false
      if(JSON.stringify(antes)!==JSON.stringify(escopo))return parar('audiencia_alterada')
      const validar=await chamarComSinal('validar_envio',escopo)
      if(validar===false)return false
      if(validar?.ok!==true)return parar('envio_nao_autorizado')
      let resultado_envio='desconhecido', id
      enviados.set(r.texto.trim(),{expira:agora()+600000})
      try {
        const resposta=await enviar('message/sendText/'+instancia,{number:grupo,text:r.texto})
        if(resposta?.key?.remoteJid===grupo&&resposta.key.fromMe===true){
          if(resposta.status==='ERROR')resultado_envio='rejeitado'
          else if (idEvento.test(resposta.key.id??'')) {id=resposta.key.id;resultado_envio='aceito'}
        }
      } catch {/* não repetir envio incerto */}
      if(resultado_envio!=='aceito')parar('envio_'+resultado_envio)
      await chamarComSinal('resultado',{...escopo,id,resultado_envio,enviada:resultado_envio==='aceito'})
      if(id&&recibosIndividuais)acks.set(id,{evento:k.id,autor:escopo.autor,autorIds,expira:agora()+600000})
      return resultado_envio
    },
  }
}

export function selecionarEventoConsultora(ev, relay) {
  if (relay?.reservar(ev)) return {grupo:ev.data.key.remoteJid, central:true, executar:()=>relay.atender(ev)}
  const d=extrair(ev)
  return d?{grupo:d.grupo,dados:d,executar:(legado=atender)=>legado(d)}:null
}

function relayConfigurado(env=process.env) {
  if(env.LF_PONTE_CENTRAL_PILOTO!=='1'||! /^[a-f0-9]{64}$/.test(segredo??''))return null
  return criarRelayCentral({grupo:env.LF_PONTE_CENTRAL_GRUPO,servico:env.LF_PONTE_CENTRAL_NUMERO_SERVICO,
    token:env.LF_PONTE_CENTRAL_TOKEN,
    consultar:grupo=>evo('group/findGroupInfos/'+instancia+'?groupJid='+encodeURIComponent(grupo)),
    identidade:async()=>{
      const dados=await evo('instance/fetchInstances?instanceName='+encodeURIComponent(instancia))
      return Array.isArray(dados)&&dados.length===1&&dados[0]?.name===instancia&&dados[0]?.connectionStatus==='open'?dados[0].ownerJid:null
    },
    // Evolution 2.3.8 não exporta o recibo individual de grupo; não assinar MESSAGES_UPDATE.
    recibosIndividuais:false,
    conversaLivre:env.LF_PONTE_CENTRAL_CONVERSA==='1',
    proprioNumero:env.LF_PONTE_CENTRAL_PROPRIO==='1',
    diagnosticar:(etapa,http)=>console.info('Central WhatsApp:',etapa,http??''),
    enviar:evo,
    chamar:(body,token)=>json(api,{method:'POST',headers:{'content-type':'application/json','x-central-pilot':token},
      body:JSON.stringify(body)},body.tipo==='pergunta'?55000:10000)})
}

export async function diagnostico(grupo) {
  const a = await painel({tipo:'acesso',grupo,instancia})
  if (!a.numeros) return { autorizado:false }
  const lista = await membros(grupo)
  const membrosValidos = !!identificar({proprio:true},lista,a)
  return { autorizado:true, membrosValidos, ...await painel({tipo:'diagnostico',grupo,instancia}) }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  let pronto=false
  const filas = new Map()
  const relay=relayConfigurado()
  createServer(async (req,res)=>{
    if (req.url==='/saude') {res.writeHead(pronto?200:503).end();return}
    if (req.method!=='POST' || req.url!==gancho) {res.writeHead(404).end();return}
    try {
      const partes=[]
      let bytes=0
      for await (const p of req) {
        bytes+=p.length
        if (bytes>256000) {res.writeHead(204).end();return}
        partes.push(p)
      }
      const d=selecionarEventoConsultora(JSON.parse(Buffer.concat(partes).toString()),relay)
      res.writeHead(200).end('ok')
      if (!d) return
      if (d.central) console.info('Central WhatsApp:','recebida')
      const f=(filas.get(d.grupo) || Promise.resolve()).then(()=>d.executar()).then(r=>{if(d.central&&r==='aceito')console.info('Central WhatsApp:','respondida')}).catch(e=>console.warn('Falha ao responder',e.name))
      filas.set(d.grupo,f)
      await f
      if (filas.get(d.grupo)===f) filas.delete(d.grupo)
    } catch { if(!res.headersSent) res.writeHead(400).end() }
  }).listen(8787)
  async function sincronizar() {
    try { pronto=!!(await configurar()).ok; console.log('Consultora conectada') }
    catch(e) { pronto=false; console.warn('Aguardando conexão',e.name,/^HTTP \d+$/.test(e.message)?e.message:'') }
    setTimeout(sincronizar,pronto?300000:30000)
  }
  sincronizar()
}
