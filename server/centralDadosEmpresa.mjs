// Respostas do WhatsApp sobre dados da própria empresa. O banco confere pessoa, empresa,
// plano e a liberação do Master; aqui só há texto. Formato inesperado vira null, nunca palpite.
const n=x=>Number.isSafeInteger(x)&&x>=0
const valorOk=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e15
const reais=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const dataHora=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'})
const qtd=(v,um,muitos)=>v+' '+(v===1?um:muitos)
const dia=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)?x.split('-').reverse().join('/'):null
const quando=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?dataHora.format(new Date(x)):null
const limpo=x=>String(x??'').replace(/(?:https?:\/\/|www\.)\S+/giu,' ').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069*~`]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,110).trimEnd()
const painel='https://licitaforce.com.br/app/'
const etapas={captacao:'captação',analise:'análise',proposta:'proposta',disputa:'disputa',habilitacao:'habilitação',recurso:'recurso'}

export const ASSUNTOS_WHATSAPP=Object.freeze(['certidoes','agenda','processos','projecoes','plataforma','empresas'])
const montar=(titulo,linhas,total,link)=>[titulo,linhas.map(x=>'• '+x).join('\n'),
  (total>linhas.length?'Mais '+(total-linhas.length)+' no painel: ':'Ver no LicitaForce: ')+painel+link].filter(Boolean).join('\n\n')

export function formatarDadosEmpresa(r){
 if(r?.estado!=='consultado')return null
 if(r.assunto==='plataforma'){
  if(![r.organizacoes,r.empresas,r.usuarios,r.pagantes,r.em_teste,r.suspensas].every(n))return null
  return 'O LicitaForce tem '+qtd(r.organizacoes,'conta de cliente','contas de clientes')+', com '+qtd(r.empresas,'empresa cadastrada','empresas cadastradas')+
   ' e '+qtd(r.usuarios,'usuário','usuários')+'.\n\n• Pagantes: '+r.pagantes+'\n• Em teste: '+r.em_teste+'\n• Suspensas: '+r.suspensas
 }
 if(r.assunto==='projecoes'){
  if(![r.faturado,r.recebido,r.previsto,r.atrasado].every(valorOk))return null
  if(![r.faturado,r.recebido,r.previsto,r.atrasado].some(Boolean))return 'Não encontrei faturas ligadas a contratos desta empresa neste ano.'
  return 'Finanças da empresa neste ano, pelas faturas ligadas a contratos:\n\n• Faturado: '+reais.format(r.faturado)+'\n• Recebido: '+reais.format(r.recebido)+
   '\n• A receber até dezembro: '+reais.format(r.previsto)+'\n• Em atraso: '+reais.format(r.atrasado)
 }
 if(!n(r.total)||!Array.isArray(r.lista)||r.lista.length>r.total)return null
 if(r.assunto==='empresas'){
  if(!r.total)return 'Não encontrei empresa ativa na sua conta.'
  return montar('Você tem '+qtd(r.total,'empresa cadastrada','empresas cadastradas')+' no LicitaForce:',
   r.lista.map(x=>(limpo(x?.nome)||'Empresa sem nome')+(x?.deste_grupo===true?' (ligada a este grupo)':'')),r.total,'empresas')+
   (n(r.plataforma)?'\n\nNa plataforma inteira há '+qtd(r.plataforma,'empresa cadastrada','empresas cadastradas')+'.':'')
 }
 if(r.assunto==='certidoes'){
  const tipo={vencidas:['certidão vencida','certidões vencidas'],a_vencer:['certidão que vence em até 15 dias','certidões que vencem em até 15 dias'],
   sem_validade:['certidão sem data de validade','certidões sem data de validade']}[r.filtro]??['certidão cadastrada','certidões cadastradas']
  if(!r.total)return 'Não encontrei '+tipo[1]+' nesta empresa.'
  return montar('Encontrei '+qtd(r.total,...tipo)+'.',r.lista.map(x=>{
   const v=dia(x?.validade)
   return (limpo(x?.nome)||'Certidão sem nome')+' · '+(!v?'sem validade informada':x.validade<r.hoje?'venceu em '+v:'vale até '+v)
  }),r.total,'documentos')
 }
 if(r.assunto==='agenda'){
  const periodo={hoje:'hoje',amanha:'amanhã'}[r.filtro]??'nos próximos 7 dias'
  if(!r.total)return 'Não há compromissos '+periodo+'.'
  return montar('Há '+qtd(r.total,'compromisso','compromissos')+' '+periodo+'.',
   r.lista.map(x=>[quando(x?.quando),limpo(x?.titulo)||'Compromisso sem título'].filter(Boolean).join(' · ')),r.total,'prazos')
 }
 if(r.assunto==='processos'){
  const e=r.etapas
  if(!e||typeof e!=='object'||Array.isArray(e)||Object.entries(e).some(([k,v])=>!Object.hasOwn(etapas,k)||!n(v)))return null
  const qual=r.filtro==='parados'?['processo parado há mais de 7 dias','processos parados há mais de 7 dias']
   :Object.hasOwn(etapas,r.filtro??'')?['processo em '+etapas[r.filtro],'processos em '+etapas[r.filtro]]:['processo ativo','processos ativos']
  if(!r.total)return 'Não encontrei '+qual[1]+' nesta empresa.'
  const resumo=Object.keys(etapas).filter(k=>e[k]>0).map(k=>e[k]+' em '+etapas[k]).join(', ')
  return montar('Há '+qtd(r.total,...qual)+(Object.hasOwn(etapas,r.filtro??'')?'.':': '+resumo+'.'),r.lista.map(x=>{
   const limite=quando(x?.limite)
   return [limpo(x?.titulo)||'Processo sem objeto',etapas[x?.etapa],limite&&'prazo '+limite].filter(Boolean).join(' · ')
  }),r.total,'processos')
 }
 return null
}
