// Modo gratuito da Central: sem Fila de IAs genérica, Vertex ou chamadas duplicadas.
import {createHash,timingSafeEqual} from 'node:crypto'
import {setTimeout as pausa} from 'node:timers/promises'
import {planejarComSdk} from './centralOrquestrador.mjs'
const modelosPermitidos=new Set(['gemini-3.8-flash','gemini-3.5-flash-lite'])
const origem='https://generativelanguage.googleapis.com/v1beta/models/'
const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const projeto=/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/
export const ambienteCotaCentral=(env={})=>({
 projeto_ref:String(env.LF_CENTRAL_FREE_PROJECT??''),
 impressao:String(env.LF_CENTRAL_FREE_KEY_SHA256??''),
 verificado_ate:String(env.LF_CENTRAL_FREE_ATTESTED_UNTIL??''),
})
export function credencialGratuitaValida(c,p,agora=Date.now()){
 const ate=Date.parse(p?.verificado_ate??'')
 if(!projeto.test(p?.projeto_ref??'')||!(/^[a-f0-9]{64}$/i.test(p?.impressao??''))||
 !Number.isFinite(ate)||ate<=agora||ate>agora+7*86400000||c?.provedor!=='google'||
 typeof c.chave!=='string'||!/^[-A-Za-z0-9_.]{15,180}$/.test(c.chave))return false
 return timingSafeEqual(createHash('sha256').update(c.chave,'utf8').digest(),Buffer.from(p.impressao,'hex'))
}
const esperaSeg=(s,agora)=>{
 if(!s)return null
 const n=/^\d{1,9}$/.test(s)?Number(s):Math.ceil((Date.parse(s)-agora)/1000)
 return Number.isFinite(n)?Math.max(1,Math.min(86400,n)):null
}
const inteiro=x=>Number.isSafeInteger(x)&&x>=0
const erro=()=>new Error('planejamento_gratuito_indisponivel')
const prazoTotal=25_000
const esperaTotal=8_000


const textoReservado = v => {
 if(typeof v!=='string')return false
 const t=v.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu,'')
 return /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i.test(t) ||
  /(?:^|[^\d])(?:\d{3}[. ]\d{3}[. ]\d{3}[- ]\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{11,14})(?!\d)/.test(t) ||
  /(?:^|[^\d])(?:\+?55[ .-]*)?\(?\d{2}\)?[ .-]+\d{4,5}[- .]+\d{4}(?!\d)/.test(t) ||
  /\b(?:senha|token|segredo|chave(?: de)? api|credencial|cpf|cnpj|telefone|e-?mail)\s*[:=]\s*\S/i.test(t) ||
  /\b(?:dados? (?:sigilosos?|confidenciais?|privados?|pessoais?)|informacao (?:sigilosa|confidencial|privada)|segredo comercial|numero de cartao|conta bancaria|chave pix)\b/i.test(t)
}
export const reservadoNoPlanejador = (pedido) => {
 if(textoReservado(pedido?.pergunta))return true
 const filtros=pedido?.contexto?.filtros
 if(!filtros||typeof filtros!=='object'||Array.isArray(filtros))return false
 return Object.values(filtros).some(a=>a&&typeof a==='object'&&Object.values(a).some(textoReservado))
}

export function criarPlanejamentoGratuito({config,perfil,interacao,chamar,fetcher,signal,registrarModelo,revalidarCredencial,agora=Date.now,aguardar=pausa}){
 return async pedido=>{
  if(reservadoNoPlanejador(pedido)||!credencialGratuitaValida(config,perfil,agora())||!id.test(interacao)||signal?.aborted)throw erro()
  const _p={p_interacao:interacao,p_projeto_ref:perfil.projeto_ref}
  const ativos=await chamar('central_modelos_gratuitos',_p)
  if(!Array.isArray(ativos))throw erro()
  // O Master já filtra os habilitados; nenhum fallback é ativado automaticamente.
  const lista=[...new Set(ativos.map(x=>x?.modelo).filter(m=>modelosPermitidos.has(m)))]
  if(!lista.length)throw erro()
  let num=0
  let indice=0
  const iniciado=agora(), usados=new Set()
  while(!signal?.aborted&&num<2&&agora()-iniciado<prazoTotal){
   const tentativas=listarRestantes()
   if(!tentativas.length)throw erro()
   let novoCiclo=false
   let quando=Infinity
   for(const modelo of tentativas){
    if(signal?.aborted||!credencialGratuitaValida(config,perfil,agora())||agora()-iniciado>=prazoTotal)throw erro()
    let estado=null,reserva=null,http=null,espera=null,uso={},resultado,terminal=false,medido=false
    const chamada=async ({sistema,mensagens,maxTokens})=>{
     if(estado!==null)throw erro()
     const payload=JSON.stringify({systemInstruction:{parts:[{text:sistema}]},
      contents:mensagens.map(m=>({role:m.papel==='ia'?'model':'user',parts:[{text:m.texto}]})),
      generationConfig:{responseMimeType:'application/json',maxOutputTokens:maxTokens,
      ...(modelo==='gemini-3.8-flash'?{thinkingConfig:{thinkingLevel:'LOW'}}:{})}})
     const tamanho=Buffer.byteLength(payload,'utf8')
     if(tamanho>16000||!inteiro(maxTokens)||maxTokens<1||maxTokens>768||signal?.aborted)throw erro()
     // Orçamento antes de enviar (bytes + margem); não reembolsa falhas/resultado incerto.
     const pedidoTokens=tamanho*2+256
     const r=await chamar('central_reservar_cota_gratuita',{..._p,p_modelo:modelo,p_tokens_entrada:pedidoTokens,p_tentativa:num+1})
     estado=r?.estado??'indisponivel'
     if(estado!=='reservado'){
      const t=Date.parse(r?.tentar_em??'')
      if(estado==='aguardar'&&Number.isFinite(t))quando=Math.min(quando,t)
      if(estado!=='aguardar')usados.add(modelo)
      throw erro()
     }
     if(!id.test(r?.reserva??'')){terminal=true;throw erro()}
     reserva=r.reserva
     usados.add(modelo);num++
     const fisica=async fim=>chamar('central_fisica',{p_interacao:interacao,p_num:num,p_fim:fim,p_http:http,
      p_motivo:fim?(http===429||http===503?'temporaria':http===null?'transporte':http===200&&!terminal?null:'recusada'):null,p_uso:uso})
     try{
      if(signal?.aborted||!await fisica(false))throw erro()
      medido=true
      if(num===1&&!await chamar('central_modelo_transporte',{p_interacao:interacao,p_fase:'iniciar',p_http:null}))throw erro()
      if(!credencialGratuitaValida(config,perfil,agora())||(revalidarCredencial&&!await revalidarCredencial()))throw erro()
      // A configuração do Master pode mudar entre a reserva e o envio.
      // Sem confirmação atual do modelo e da autorização, não toque no provedor.
      const permitidosAgora=await chamar('central_modelos_gratuitos',_p)
      if(!Array.isArray(permitidosAgora)||!permitidosAgora.some(m=>m?.modelo===modelo))throw erro()
      if(!credencialGratuitaValida(config,perfil,agora()))throw erro()
      const restante=Math.min(14000,prazoTotal-(agora()-iniciado));if(restante<=0||signal?.aborted)throw erro()
      const prazo=AbortSignal.timeout(restante)
      const resposta=await fetcher(origem+modelo+':generateContent',{method:'POST',redirect:'error',
       headers:{'Content-Type':'application/json','x-goog-api-key':config.chave},body:payload,signal:signal?AbortSignal.any([signal,prazo]):prazo})
      http=resposta.status
      espera=esperaSeg(resposta.headers?.get('retry-after'),agora())
      if(num===1)await chamar('central_modelo_transporte',{p_interacao:interacao,p_fase:'retorno',p_http:http}).catch(()=>{})
      if(http!==200||resposta.redirected){await resposta.body?.cancel?.().catch(()=>{});throw erro()}
      const corpo=await resposta.text()
      if(corpo.length>65536)throw erro()
      const j=JSON.parse(corpo),r0=j?.candidates?.[0],u=j?.usageMetadata
      if(j?.modelVersion!==modelo||r0?.finishReason!=='STOP')throw erro()
      const texto=(r0.content?.parts??[]).filter(p=>p?.thought!==true).map(p=>p?.text??'').join('').trim()
      uso={modelo,...(inteiro(u?.promptTokenCount)?{entrada:u.promptTokenCount}:{}),
        ...(inteiro(u?.candidatesTokenCount)?{saida:u.candidatesTokenCount}:{}),
        ...(inteiro(u?.thoughtsTokenCount)?{raciocinio:u.thoughtsTokenCount}:{}),
        ...(inteiro(u?.totalTokenCount)?{total:u.totalTokenCount}:{}),fimGeracao:'STOP'}
      const verificacao=texto&&texto.length<=5000?JSON.parse(texto):null
      if(!verificacao||typeof verificacao!=='object'||Array.isArray(verificacao))throw erro()
      return {texto,modelo,entrada:uso.entrada,saida:uso.saida,raciocinio:uso.raciocinio,total:uso.total,
        usoConhecido:inteiro(uso.entrada)&&inteiro(uso.saida),fimGeracao:'STOP'}
     }catch{terminal=http!==429&&http!==503;throw erro()}
     finally{
      const salvou=await chamar('central_finalizar_cota_gratuita',{p_interacao:interacao,p_reserva:reserva,p_http:http,p_espera_segundos:espera}).catch(()=>false)
      const fechou=!medido||await fisica(true).catch(()=>false)
      if(!salvou||!fechou){terminal=true;throw erro()}
     }
    }
    try{resultado=await planejarComSdk(chamada,{provedor:'google',modelo},async m=>{
      if(typeof registrarModelo==='function')await registrarModelo({interacao,...m})
    })(pedido)}catch{}
    if(resultado){
     await chamar('central_modelo_utilizado',{p_interacao:interacao,p_modelo:modelo,p_entrada:uso.entrada??null,p_saida:uso.saida??null}).catch(()=>{})
     return resultado
    }
    if(terminal||num>=2)throw erro()
    // Uma rejeição explícita permite somente outro modelo já autorizado.
    if(reserva&&http!==429&&http!==503)throw erro()
   }
   const demora=Math.max(60,quando-agora()+20)
   if(Number.isFinite(quando)&&++indice<=5&&agora()+demora-iniciado<esperaTotal){
    await aguardar(demora,undefined,{signal});novoCiclo=true
   }
   if(!novoCiclo)throw erro()
  }
  throw erro()
  function listarRestantes(){return lista.filter(m=>!usados.has(m))}
 }
}

// Consulta inequívoca: respeita ACL, reserva de ferramenta e periodização do catálogo.
const comandoPreco=/^(?:qual (?:o|e o) )?(?:preco medio|historico de precos) (?:do |da |de )?(catmat|catser|pdm)\s+([1-9][0-9]{1,9})(?:\s+(?:no|na|em)\s+(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO))?$/i
export function planoPrecoDireto(pergunta){
 const t=String(pergunta??'').trim().normalize('NFD').replace(/\p{M}/gu,'').replace(/[.!?]+$/,'').replace(/\s+/g,' ')
 const m=comandoPreco.exec(t)
 return m?{modo:'nova',passos:[{tool:'precos',args:{tipo:m[1].toLowerCase(),codigo:m[2],...(m[3]?{uf:m[3].toUpperCase()}:{})}}]}:null
}
