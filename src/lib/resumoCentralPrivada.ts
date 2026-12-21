// Respostas privadas extraidas somente do resultado autorizado; nao enviadas ao provedor.
type ResultadoPrivado = {estado:string;parcial?:boolean;lista?:Record<string,unknown>[];financeiro?:{recebido?:number;previsto?:number;atrasado?:number}}
const moeda=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
function titulo(valor: unknown) {
  if (typeof valor !== 'string') return ''
  return Array.from(valor, caractere => {
    const codigo = caractere.charCodeAt(0)
    return codigo < 32 || codigo === 127 ? ' ' : caractere
  }).join('').trim().slice(0, 110)
}
const data=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d\d-\d\d(?:T|$)/.test(x)?x.slice(0,10).split('-').reverse().join('/'):''
const periodo:Record<string,string>={dia:'hoje',semana:'nesta semana',mes:'neste mês'}
export function resumirConsultaCentral(assunto:string,r:ResultadoPrivado,rotulo:string):string {
 if(r.estado==='limite')return 'Você atingiu o limite de consultas do assistente.'
 if(r.estado==='repetido')return 'Esta solicitação já foi processada.'
 if(r.estado==='modulo_desligado')return 'O módulo de metas está desligado.'
 if(r.estado==='recorte_nao_disponivel')return 'O módulo calcula metas por organização. Não vou mostrar o total como se fosse desta empresa.'
 if(r.estado!=='consultado')return 'Não consegui confirmar seu acesso a esta consulta para a empresa selecionada.'
 if(assunto==='projecoes'){
  const f=r.financeiro, recebido=f?.recebido, previsto=f?.previsto, atraso=f?.atrasado
  if(typeof recebido!=='number'||typeof previsto!=='number'||typeof atraso!=='number'||![recebido,previsto,atraso].every(Number.isFinite))return 'Não consegui confirmar os valores da projeção.'
  if(!recebido&&!previsto&&!atraso)return 'Não há valores registrados que sustentem uma projeção para esta empresa.'
  return 'Neste ano, a empresa recebeu '+moeda.format(recebido)+'. Há '+moeda.format(previsto)+' a receber até dezembro e '+moeda.format(atraso)+' em atraso. Os valores a receber não são garantia de pagamento.'
 }
 const itens=(Array.isArray(r.lista)?r.lista:[]).filter(x=>x&&typeof x==='object')
 if(!itens.length)return 'Não encontrei registros para esse filtro de '+rotulo.toLocaleLowerCase('pt-BR')+'.'
 const linhas=itens.slice(0,4).map(x=>{
  const nome=titulo(x.titulo??x.nome); if(!nome)return ''
  if(assunto==='metas'){
    const feito=String(x.feito??''), alvo=String(x.alvo??''), quando=periodo[String(x.periodo??'')]
    return /^\d+$/.test(feito)&&/^[1-9]\d*$/.test(alvo)&&quando?nome+': '+feito+' de '+alvo+' '+quando:''
  }
  const prazo=data(x.validade??x.limite??x.quando), etapa=titulo(x.etapa)?.replace(/_/g,' ')
  return nome+(etapa?' ('+etapa+')':'')+(prazo?', '+(assunto==='certidoes'?'validade ':'data ')+prazo:'')
 }).filter(Boolean)
 if(!linhas.length)return 'O serviço não confirmou detalhes suficientes para resumir a consulta.'
 const extra=r.parcial||itens.length>4?'\nHá mais registros no detalhamento.':''
 return rotulo+':\n'+linhas.map(v=>'• '+v).join('\n')+extra
}
