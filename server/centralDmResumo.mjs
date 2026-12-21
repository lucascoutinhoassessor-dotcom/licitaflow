import {links} from './centralFerramentasCatalogo.mjs'
const reais=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const n=x=>Number.isSafeInteger(x)&&x>=0
const etapas={captacao:'captação',analise:'análise',proposta:'proposta',disputa:'disputa',habilitacao:'habilitação',recurso:'recurso'}
const quantidade=(v,um,muitos=um+'s')=>v+' '+(v===1?um:muitos)
export function formatarResumoDm(r){
 if(r?.estado!=='consultado'||!n(r.total))return null
 if(r.ferramenta==='radar'){
  if(!n(r.encerrando_amanha)||r.encerrando_amanha>r.total)return null
  if(!r.total)return 'O Radar não tem recomendações abertas para esta empresa.'
  const inicio='O Radar tem '+quantidade(r.total,'recomendação aberta','recomendações abertas')+'. '+r.encerrando_amanha+' encerrando amanhã.'
  const itens=Array.isArray(r.lista)?r.lista.slice(0,3):[]
  const linhas=itens.flatMap(x=>{
    const url=typeof x?.controle==='string'?links(x.controle)?.oficial:null
    const texto=typeof x?.titulo==='string'?x.titulo.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120):''
    return url&&texto&&!/https?:|www\.|@/i.test(texto)?['• '+texto+'\n'+url]:[]
  })
  return inicio+(linhas.length?'\n'+linhas.join('\n'):'')
 }
 if(r.ferramenta==='metas'){
  if(!n(r.batidas)||r.batidas>r.total)return null
  if(!r.total)return 'Não encontrei metas empresariais ativas neste recorte.'
  return 'A empresa cumpriu '+r.batidas+' de '+r.total+' metas ativas. Restam '+(r.total-r.batidas)+'.'
 }
 if(r.ferramenta==='projecoes'){
  if(![r.recebido,r.previsto,r.atrasado].every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e15))return null
  if(!r.recebido&&!r.previsto&&!r.atrasado)return 'Não há valores registrados que sustentem uma projeção para esta empresa.'
  return 'A empresa recebeu '+reais.format(r.recebido)+' neste ano. Há '+reais.format(r.previsto)+
   ' a receber até dezembro e '+reais.format(r.atrasado)+' em atraso. O valor a receber é uma previsão, não uma garantia.'
 }
 if(r.ferramenta==='certidoes'){
  if(![r.vencidas,r.vence15,r.sem_data].every(n)||r.vencidas+r.vence15+r.sem_data>r.total)return null
  if(!r.total)return 'Não encontrei certidões cadastradas para esta empresa.'
  return 'Encontrei '+quantidade(r.total,'certidão','certidões')+'. '+r.vencidas+' com validade vencida, '+r.vence15+' vencendo nos próximos 15 dias e '+r.sem_data+' sem data de validade.'
 }
 if(r.ferramenta==='agenda'){
  if(r.dias!==7)return null
  return r.total?'Há '+quantidade(r.total,'compromisso')+' nos próximos 7 dias, incluindo hoje.':'Não encontrei compromissos nos próximos 7 dias, incluindo hoje.'
 }
 if(r.ferramenta==='processos'){
  if(!r.etapas||typeof r.etapas!=='object'||Array.isArray(r.etapas))return null
  const linhas=Object.entries(r.etapas)
  if(linhas.some(([k,v])=>!Object.hasOwn(etapas,k)||!n(v))||linhas.reduce((a,[,v])=>a+v,0)!==r.total)return null
  if(!r.total)return 'Não encontrei processos ativos para esta empresa.'
  return 'Há '+quantidade(r.total,'processo ativo','processos ativos')+': '+Object.keys(etapas).filter(k=>r.etapas[k]>0).map(k=>r.etapas[k]+' em '+etapas[k]).join(', ')+'.'
 }
 return null
}

// O transporte dedicado resolve o hash apenas no remetente autenticado do evento.
export function criarRespostaDm(enviarPrivado){
 if(typeof enviarPrivado!=='function')throw new TypeError('Transporte DM não configurado')
 return async ({interacao,ferramenta,remetenteHash,resumo,revalidar},{signal}={})=>{
   if(typeof remetenteHash!=='string'||!/^[a-f0-9]{64}$/.test(remetenteHash)||signal?.aborted||!await revalidar())return null
   const dado=await resumo()
   const texto=dado?.ferramenta===ferramenta?formatarResumoDm(dado):null
   if(!texto||signal?.aborted||!await revalidar()||signal?.aborted)return null
   // Sem retentativa: aceite e recibos do provedor são observações distintas.
   return enviarPrivado({interacao,remetenteHash,texto},{signal})
 }
}


const textosDm={
 radar:/^(?:radar|meu radar|resumo do (?:meu )?radar|o que tem no (?:meu )?radar|quais oportunidades o radar encontrou|quantas recomendacoes tenho no radar)$/,
 metas:/^(?:minhas metas|metas empresariais|resumo das (?:minhas )?metas|como estao (?:as )?(?:minhas )?metas|quantas metas (?:eu )?bati|quanto falta para bater (?:as )?(?:minhas )?metas)$/,
 projecoes:/^(?:projecao financeira|minha projecao financeira|resumo financeiro|como esta (?:a )?(?:minha )?projecao(?: financeira)?|quanto tenho a receber ate dezembro|quanto (?:a empresa )?recebeu neste ano)$/,
 certidoes:/^(?:minhas certidoes|resumo das (?:minhas )?certidoes|como estao (?:as )?(?:minhas )?certidoes|tem certidoes vencidas|quais certidoes estao (?:vencidas|a vencer))$/,
 agenda:/^(?:minha agenda|resumo da (?:minha )?agenda|o que (?:eu )?tenho na (?:minha )?agenda(?: esta semana)?|quais (?:sao )?(?:os )?(?:meus )?proximos compromissos)$/,
 processos:/^(?:processos ativos|resumo dos (?:meus )?processos|como estao (?:os )?(?:meus )?processos|quantos processos ativos (?:eu )?tenho)$/
}
export function ferramentaDm(d){
 const temPergunta=Object.hasOwn(d??{},'pergunta')
 if(!temPergunta)return Object.hasOwn(textosDm,d?.ferramenta)?d.ferramenta:null
 if(Object.hasOwn(d,'ferramenta')||typeof d.pergunta!=='string'||d.pergunta.length>160)return null
 const s=d.pergunta.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase().trim().replace(/[.!?]+$/,'').replace(/\s+/g,' ')
 return Object.keys(textosDm).find(k=>textosDm[k].test(s))??null
}

const codigoDm=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export function codigoVinculoDm(d){
 if(Object.hasOwn(d??{},'ferramenta')||typeof d?.pergunta!=='string'||d.pergunta.length>60)return null
 const codigo=d.pergunta.trim().match(/^vincular ([0-9a-f-]{36})$/i)?.[1]
 return codigoDm.test(codigo??'')?codigo:null
}
export function criarRespostaVinculoDm(enviarPrivado){
 return async ({evento,remetenteHash,codigoRetorno},{signal}={})=>{
  if(signal?.aborted||!codigoDm.test(codigoRetorno??'')||!/^[a-f0-9]{64}$/.test(remetenteHash??''))return false
  const r=await enviarPrivado({interacao:evento,remetenteHash,tipo:'pareamento',texto:'Confirme o vínculo no painel do LicitaForce com este código: '+codigoRetorno},{signal})
  return typeof r?.id==='string'&&/^[A-Za-z0-9_.:@-]{3,128}$/.test(r.id)
 }
}
