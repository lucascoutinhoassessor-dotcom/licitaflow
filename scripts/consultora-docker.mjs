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
      const d=extrair(JSON.parse(Buffer.concat(partes).toString()))
      res.writeHead(200).end('ok')
      if (!d) return
      const f=(filas.get(d.grupo) || Promise.resolve()).then(()=>atender(d)).catch(e=>console.warn('Falha ao responder',e.name))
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
