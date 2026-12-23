// Interpretação local da conversa do WhatsApp. Só propõe consultas do catálogo
// público ou uma fala fixa: não lê dados, não autoriza nada e não chama modelos.
// Retorna {plano} | {fala} | null. Com null, quem chama decide se usa o planejador de IA.
const ESTADOS='AC:acre|AL:alagoas|AP:amapa|AM:amazonas|BA:bahia|CE:ceara|DF:distrito federal|ES:espirito santo|GO:goias|MA:maranhao|MT:mato grosso|MS:mato grosso do sul|MG:minas gerais|PB:paraiba|PR:parana|PE:pernambuco|PI:piaui|RJ:rio de janeiro|RN:rio grande do norte|RS:rio grande do sul|RO:rondonia|RR:roraima|SC:santa catarina|SP:sao paulo|SE:sergipe|TO:tocantins'
  .split('|').map(x=>x.split(':')).sort((a,b)=>b[1].length-a[1].length)
const SIGLAS=[...ESTADOS.map(([uf])=>uf),'PA'].join('|')
// Capitais com o mesmo nome do estado (São Paulo, Rio de Janeiro) ficam como estado.
const CAPITAIS='AC:rio branco|AL:maceio|AP:macapa|AM:manaus|BA:salvador|CE:fortaleza|DF:brasilia|ES:vitoria|GO:goiania|MA:sao luis|MT:cuiaba|MS:campo grande|MG:belo horizonte|PA:belem|PB:joao pessoa|PR:curitiba|PE:recife|PI:teresina|RN:natal|RS:porto alegre|RO:porto velho|RR:boa vista|SC:florianopolis|SE:aracaju|TO:palmas'
  .split('|').map(x=>x.split(':'))
const LIGA='(?:(?:para|pra|pro|em|no|na|nos|nas|do|da|de)\\s+(?:o\\s+|a\\s+)?(?:estado\\s+(?:do|da|de)\\s+)?)'

// Um caractere por caractere: os índices do texto sem acento valem no original.
const semAcento=s=>[...s].map(c=>{const b=c.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();return b.length===1?b:c}).join('')

const MODALIDADES=[
  [/\bdispensas?(?:\s+(?:eletronicas?|de\s+licitac(?:ao|oes)))?\b/,8],
  [/\binexigibilidades?\b/,9],
  [/\bcredenciamentos?\b/,12],
  [/\bconcorrencias?\s+presencia(?:l|is)\b/,5],
  [/\bconcorrencias?(?:\s+eletronicas?)?\b/,4],
  [/\bpreg(?:ao|oes)\s+presencia(?:l|is)\b/,7],
  [/\bpreg(?:ao|oes)(?:\s+eletronicos?)?\b/,6],
]
const ESFERAS=[
  [/\b(?:(?:somente|so|apenas)\s+)?(?:(?:da|na|de|do)\s+)?(?:esfera\s+)?(?:municipa(?:l|is)|prefeituras?)\b/,'M'],
  [/\b(?:(?:da|na|de)\s+)?(?:esfera\s+)?estadua(?:l|is)\b/,'E'],
  [/\b(?:(?:da|na|de)\s+)?(?:esfera\s+)?federa(?:l|is)\b/,'F'],
  [/\b(?:(?:da|na|de)\s+)?(?:esfera\s+)?distrita(?:l|is)\b/,'D'],
]
const PORTAL='(?:(?:do|no|pelo|da|na|pela|em|de)\\s+)?(?:(?:portal|site|plataforma)\\s+(?:do\\s+|da\\s+)?)?'
const PORTAIS=[['comprasnet','compras ?net|compras\\.gov(?:\\.br)?|compras ?gov'],['pcp','(?:portal de )?compras publicas'],['licitacoes-e','licitacoes-e'],
  ['licitanet','licitanet'],['bll','bll(?: compras)?'],['bnc','bnc'],['bbmnet','bbmnet'],['licitardigital','licitar digital'],['banrisul','banrisul']]
  .map(([id,re])=>[new RegExp('\\b'+PORTAL+'(?:'+re+')(?![\\w-])'),id])
const ANTES='(?:(?:para|pra|pro|de|do|da|em|na|no|ate)\\s+(?:a\\s+|o\\s+)?)?'
const PERIODOS=[
  [new RegExp('\\b'+ANTES+'(?:proxima semana|semana que vem)\\b'),2],
  [new RegExp('\\b'+ANTES+'(?:proximo mes|mes que vem)\\b'),3],
  [/\b(?:nesta|nessa|desta|dessa|esta|essa) semana\b/,4],
  [new RegExp('\\b'+ANTES+'amanha\\b'),1],
  [new RegExp('\\b'+ANTES+'hoje\\b'),0],
]
const NUM='(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d{1,12}(?:[.,]\\d{1,2})?)'
const UNIDADE='(?:\\s*(mil|k|milhao|milhoes|mi)\\b)?(?:\\s+(?:de\\s+)?reais\\b)?'
// Depois do número só pode vir fim, pontuação ou preposição: "mais de 100 cadeiras" não é preço.
const FIM='(?=\\s*(?:$|[?!,;]|\\.(?:\\s|$)|(?:em|no|na|e|para|pra|de|do|da|ate|hoje|amanha|nesta|nessa|esta|essa)\\s?\\b))'
const MAXIMO=new RegExp('\\b(?:de\\s+|por\\s+)?(?:ate(?:\\s+no\\s+maximo)?|no maximo|abaixo de|menos de|menor(?:es)? (?:que|de)|teto de|inferior(?:es)? a)\\s*(r\\$)?\\s*'+NUM+UNIDADE+FIM)
const MINIMO=new RegExp('\\b(?:de\\s+|com\\s+)?(?:acima de|mais de|a partir de|maior(?:es)? (?:que|de)|no minimo|minimo de|superior(?:es)? a)\\s*(r\\$)?\\s*'+NUM+UNIDADE+FIM)
const FAIXA=new RegExp('\\bentre\\s*(r\\$)?\\s*'+NUM+UNIDADE+'\\s+e\\s*(?:r\\$)?\\s*'+NUM+UNIDADE+FIM)
const valor=(n,un)=>{
  const base=Number(/^\d{1,3}(?:\.\d{3})+(?:,|$)/.test(n)?n.replaceAll('.','').replace(',','.'):n.replace(',','.'))
  const v=base*(/^(?:mil|k)$/.test(un??'')?1e3:un?1e6:1)
  return Number.isFinite(v)&&v>=0&&v<=1e12?Math.round(v*100)/100:null
}

const BUSCA=/\b(?:edita(?:l|is)|licitac(?:ao|oes)|oportunidades?|certames?|preg(?:ao|oes)|dispensas?|inexigibilidades?|concorrencias?|credenciamentos?)\b/
const PROCURA=/^(?:(?:pode|consegue|poderia|quero|queria|preciso)\s+)?(?:busc|procur|pesquis|encontr|ach)(?:a|e|ar|ue|que)\b|\b(?:vend(?:o|er|emos)|forne(?:co|cer|cemos)|trabalh(?:o|amos) com|atu(?:o|amos) com)\b/
const PERGUNTA=/\b(?:qual|quais|quant[oa]s?|o que|como|quando|onde|quem|por ?que)\b/
const NUMERO_SOLTO=/\b(?:ate|mais de|menos de|acima de|abaixo de|a partir de|no maximo|no minimo)\s+(?:r\$\s*)?\d/
const CABECA=/^(?:[\s,.:;!?-]+|(?:e|agora|entao|mas|tambem|ai|eu|nos|a gente|minha empresa|nossa empresa|vend(?:o|e|er|emos)|forne(?:co|ce|cer|cemos)|trabalh(?:o|a|amos)|atu(?:o|a|amos)|a|o|as|os|um|uma|uns|umas|por favor|pfv|pf|por gentileza|gostaria|queria|quero|preciso|pode(?:ria)?|consegue|conseguiria|voce|vc|me|mim|para mim|pra mim|ver|saber|se|tem|teria|temos|ha|existem?|quais|qual|quantos|quantas|sao|algum|alguma|alguns|algumas|algo|alguma coisa|alguma oportunidade|novos?|novas?|mais|todos|todas|busc(?:a|ar|ue|que)|procur(?:a|ar|e)|pesquis(?:a|ar|e)|encontr(?:a|ar|e)|ach(?:a|ar|e)|mostr(?:a|ar|e)|list(?:a|ar|e)|mand(?:a|ar|e)|traz(?:er)?|traga|edita(?:l|is)|licitac(?:ao|oes)|oportunidades?|certames?|abert[ao]s?|em aberto|disponive(?:l|is)|public[ao]s?|publicad[ao]s?|somente|so|apenas|com|sobre|relacionad[ao]s?|referentes?|ligad[ao]s?|de|do|da|dos|das|para|pra|pro|em|no|na|nos|nas|que|valor(?:es)?|preco|abertura|abrem|abrindo|vencendo)(?=[\s,.:;!?-]|$))/
const CAUDA=/(?:[\s,.:;!?-]+|(?:^|\s)(?:e|de|do|da|dos|das|em|no|na|nos|nas|para|pra|pro|com|por favor|pfv|pf|por gentileza|abert[ao]s?|em aberto|disponive(?:l|is)|publicad[ao]s?|ai|tambem|somente|so|apenas|no estado|valor|valores|com valor|que abrem|abrindo|edita(?:l|is)|licitac(?:ao|oes)|para mim|pra mim|obrigad[ao]))$/
// Frases sobre pessoas, dúvidas ou ações não viram termo de busca.
const NAO_TERMO=/\b(?:eu|vou|estou|to|fui|sou|voce|vc|ele|ela|eles|elas|nos|nao|sim|como|porque|por que|quando|onde|quem|quanto|qual|quais|que|meu|minha|meus|minhas|nosso|nossa|explica\w*|significa|funciona\w*|envi\w+|adicion\w+|colo[cq]\w+|cri[ae]r?|agend\w+|lembr\w+|avis\w+|liga(?:r)?|apag\w+|exclu\w+|cancel\w+|mostr\w+|ignor\w+|ganh\w+|vend\w+|particip\w+|depois|ontem|passad[ao]|ultim[ao]s?|entre|exceto|menos|acho|sera|seria|pregoeiro|recurso|impugna\w+)\b/

const SAUDACAO=/^(?:(?:oi+e?|ola|opa|e ai|eai|bom dia|boa tarde|boa noite|alo|hey|tudo bem|tudo bom|td bem|como vai|blz)(?=[\s,.!?-]|$)[\s,.!?-]*)+/
const EXEMPLOS='• notebooks em SP amanhã\n• pregões de limpeza no Rio Grande do Sul esta semana\n• material de escritório até 50 mil'
export const FALAS=Object.freeze({
  saudacao:'Olá! Diga o produto ou serviço e, se quiser, o estado, o período e o valor. Eu procuro os editais abertos. Por exemplo:\n\n'+EXEMPLOS,
  ajuda:'Eu procuro editais abertos na base do LicitaForce. Você pode pedir por produto, estado, período, modalidade e valor. Por exemplo:\n\n'+EXEMPLOS+'\n\nDepois é só ajustar: “e em MG?”, “até 20 mil”, “só dispensa” ou “link do segundo”.\n\nCom a liberação do Master, também respondo sobre certidões, agenda, processos e finanças da empresa.',
  agradecimento:'Por nada! Quando quiser outra busca, é só escrever.',
  identidade:'Sou o assistente automatizado do LicitaForce. Procuro editais abertos para você por aqui.',
  semProduto:'Qual produto ou serviço devo procurar? Pode incluir o estado e o período, como “notebooks em SP amanhã”.',
  mais:'Por aqui eu mostro até três editais por busca. A lista completa está em https://licitaforce.com.br/app/oportunidades. Se preferir, ajuste o estado, o período ou o valor que eu procuro de novo.',
  plataformaRestrita:'Os números da plataforma são restritos à administração do LicitaForce.',
  dadosIndisponiveis:'Não consegui consultar isso agora. Tente de novo em instantes.',
  naoEntendi:'Não entendi bem o pedido. Por aqui eu procuro editais abertos. Tente algo como:\n\n'+EXEMPLOS,
})
// Assuntos internos: o orquestrador responde só com o link autenticado, sem consultar nada.
const PRIVADOS=[
  [/\b(?:certid(?:ao|oes)|cnds?|cndt)\b/,'certidoes'],
  [/\b(?:agenda|compromissos?|prazos?)\b|\bo que (?:eu |a gente |nos )?(?:tenho|temos|tem)(?: (?:pra|para|marcado|de))* (?:hoje|amanha)\b/,'agenda'],
  [/\b(?:tarefas?|pendencias?)\b/,'tarefas'],
  [/\b(?:funil|kanban)\b/,'funil'],
  [/\b(?:(?:meus?|nossos?|quant[oa]s|quais(?: sao)?(?: os)?|os) processos?|processos? (?:da|em|parados?|ativos?))\b|^\s*processos?[\s?.!]*$/,'processos'],
  [/\b(?:faturamento|faturei|faturamos|faturas?|financeiro|financas?|a receber|recebi|recebemos|recebimentos?|projec(?:ao|oes)|lucro|receita)\b/,'projecoes'],
  [/\b(?:minhas?|nossas?|as) metas?\b/,'metas'],
  [/\b(?:meu radar|radar da empresa)\b/,'radar'],
  [/\b(?:fornecedor(?:es)?|distribuidor(?:es)?)\b/,'fornecedores'],
  [/\b(?:cotac(?:ao|oes)|cotar|preco medio|historico de precos?|precos? (?:homologados?|praticados?))\b/,'cotador'],
  [/\b(?:recursos?|impugnac(?:ao|oes)|contrarrazo(?:es))\b/,'juridico'],
]
// Recorte do assunto, com os mesmos nomes aceitos pelo painel e pelo banco. Sem recorte claro, nada é acrescentado.
const RECORTES={
  certidoes:[[/\bsem (?:data|validade|vencimento)\b/,'sem_validade'],[/\bvencid[ao]s?\b|\bvenceu|\bvenceram\b/,'vencidas'],[/\bvenc(?:e|em|er|endo|erao)\b/,'a_vencer']],
  agenda:[[/\bhoje\b/,'hoje'],[/\bamanha\b/,'amanha']],
  processos:[[/\bparad[ao]s?\b/,'parados'],[/\bpropostas?\b/,'proposta'],[/\bdisputas?\b/,'disputa'],[/\bhabilitac(?:ao|oes)\b/,'habilitacao'],[/\brecursos?\b/,'recurso']],
}
const ACAO=/\b(?:coloc\w+|adicion\w+|mov[ae]\w*|cri[ae]r?|inclu\w+|bot[ae]r?|poe|por|exclu\w+|apag\w+|remov\w+|marc[ae]r?|agend[ae]r|cadastr[ae]r?|renov\w+|envi\w+|mand\w+)\b/
const privado=(t,assunto)=>{
  // Pedido de ação continua no painel: por aqui só há leitura.
  if(ACAO.test(t))return {modo:'privado',assunto}
  const alvo=assunto==='funil'?'processos':assunto
  const filtro=RECORTES[alvo]?.find(([re])=>re.test(t))?.[1]
  return {modo:'privado',assunto:alvo,...(filtro?{filtro}:{})}
}
// "Quantas empresas tem no LicitaForce?": só quando a frase inteira é sobre a plataforma.
const CONTAGEM=/\b(?:quant[oa]s|numero de|total de)\s+(?:sao\s+)?(?:os\s+|as\s+)?(?:empresas?|clientes?|contas?|organizac(?:ao|oes)|usuari[oa]s?|assinantes?|pagantes?)\b/
const PALAVRAS_CONTAGEM=/^(?:\s|[?!.,]|\b(?:e|me|diz|diga|fala|saber|quero|queria|voce|sabe|qual|o|a|os|as|ja|eu|nos|a gente|tem|temos|tenho|ha|existem?|estao|sao|sendo|usam|usando|no|na|do|da|de|em|meu|minha|nosso|nossa|licita ?force|licita ?flow|plataforma|sistema|site|app|aplicativo|base|cadastrad[ao]s?|registrad[ao]s?|ativ[ao]s?|pagantes?|assinantes?|clientes?|empresas?|usuari[oa]s?|teste|suspens[ao]s?|hoje|agora|atualmente|ao todo|total|la|ai|aqui|tinham?)\b)*$/
const POSICAO=/^(?:(?:e|agora|por favor|quero|queria|ver|abr(?:e|a|ir)|mostr(?:a|e|ar)|mand(?:a|e|ar)|repita|envi(?:a|e|ar)|me|o|a|os|link|url|oficial|pncp|edital|detalhes?|do|da|de|no|numero|opcao|item)\s+)*(primeir[ao]|segund[ao]|terceir[ao]|[123])(?:\s+(?:edital|opcao|link|item|resultado|por favor))*[\s.!?]*$/

/** @param {{aguardaTermo?:boolean,temBusca?:boolean}} contexto estado da última busca desta conversa */
export function interpretarConversa(pergunta,{aguardaTermo=false,temBusca=true}={}){
  if(typeof pergunta!=='string')return null
  const original=pergunta.normalize('NFC').replace(/\s+/gu,' ').trim()
  if(!original||original.length>300||/https?:|www\.|@/i.test(original))return null
  const plano=(modo,tool,args)=>({plano:{modo,passos:[{tool,args}]}})
  const fala=k=>({fala:FALAS[k]})
  let t=semAcento(original)
  if(t.length!==original.length)return null
  // Mascara trechos reconhecidos mantendo as posições do texto original.
  const tirar=re=>{const m=re.exec(t);if(!m)return null;t=t.slice(0,m.index)+' '.repeat(m[0].length)+t.slice(m.index+m[0].length);return m}

  if(/^(?:(?:muito|ok|certo|show|beleza|blz|valeu|vlw|obrigad[ao]|obg|perfeito|otimo|entendi|entendido|top|legal|boa|joia|grat[ao]|tchau|ate mais|ate logo)[\s,.!]*)+$/.test(t))return fala('agradecimento')
  if(/^(?:oi[\s,]*)?(?:quem (?:e|eh) voce|voce (?:e|eh) (?:um |uma )?(?:robo|ia|humano|pessoa|bot))\b/.test(t))return fala('identidade')
  const saudou=!!tirar(SAUDACAO)
  if(!t.trim())return fala('saudacao')
  if(/^\s*(?:ajuda|help|menu|(?:o )?que (?:voce|vc) (?:faz|sabe|consegue)|como (?:funciona|(?:te )?uso|usar)|(?:me|pode me|voce pode me) ajuda(?:r)?)\b[^,]{0,25}[?.!\s]*$/.test(t))return fala('ajuda')

  const pos=POSICAO.exec(t.trim())?.[1]
  if(pos)return plano('continuar','edital',{posicao:/^(?:p|1)/.test(pos)?1:/^(?:s|2)/.test(pos)?2:3})
  if(/^\s*(?:(?:e|tem|quero|mostr[ae]|manda|ver|me|os|as)\s+)*(?:mais|proxim[ao]s|outr[ao]s|restantes?|todos|todas)(?:\s+(?:resultados?|editais|opcoes|oportunidades))?[\s?.!]*$/.test(t))return fala('mais')

  // Valor e prazo vêm em cada resultado: perguntar por eles repete a busca atual.
  if(temBusca&&/^\s*(?:(?:e|qual|quais|quanto|me|diz|diga|mostra|manda|ver|sao|e|o|os|a|as|foi|seria)\s+)*(?:valor(?:es)?|precos?|prazos?|custam?|valem?|datas?)(?:\s+(?:estimados?|de abertura|de encerramento))?(?:\s+(?:d?el[ae]s?|d?ess[ae]s?|dest[ae]s?|d[ao]s?)(?:\s+(?:oportunidades?|edita(?:l|is)|licitac(?:ao|oes)|resultados?|dispensas?|preg(?:ao|oes)))?)[\s?.!]*$/.test(t))
    return plano('continuar','oportunidades',{})

  const trocaExplicita=/^\s*(?:e|agora|entao|mas)\b/.test(t)
  const procura=BUSCA.test(t)||PROCURA.test(t.trim())
  const pediuEditais=/\b(?:edita(?:l|is)|licitac(?:ao|oes)|oportunidades?|certames?)\b/.test(t)
  if(CONTAGEM.test(t)&&PALAVRAS_CONTAGEM.test(t.replace(CONTAGEM,' ')))return {plano:{modo:'privado',assunto:'plataforma'}}
  if(!procura)for(const [re,assunto] of PRIVADOS)if(re.test(t))return {plano:privado(t,assunto)}
  // Exclusões e outros períodos mudam o sentido: não responder uma busca diferente da pedida.
  if(/\b(?:depois de amanha|ontem|passad[ao]s?|ultim[ao]s|exceto|menos (?:em|no|na)|sem ser)\b/.test(t))return null

  const args={}
  const faixa=tirar(FAIXA)
  if(faixa){
    const max=valor(faixa[4],faixa[5]), min=valor(faixa[2],faixa[3]??faixa[5])
    if(min===null||max===null||min>max)return null
    args.min=min;args.max=max
  }else{
    const mx=tirar(MAXIMO), mn=tirar(MINIMO)
    if(mx){args.max=valor(mx[2],mx[3]);if(args.max===null)return null}
    if(mn){args.min=valor(mn[2],mn[3]);if(args.min===null)return null}
    if(args.min>args.max)return null
  }
  for(const [re,dia] of PERIODOS)if(tirar(re)){args.dia=dia;break}
  for(const [re] of PERIODOS)if(re.test(t))return null // dois períodos: ambíguo
  for(const [re,p] of PORTAIS)if(tirar(re)){args.portal=p;break}
  for(const [re] of PORTAIS)if(re.test(t))return null // só há um filtro de portal
  for(const [re,m] of MODALIDADES)if(tirar(re)){args.modalidade=m;break}
  for(const [re] of MODALIDADES)if(re.test(t))return null // só há um filtro de modalidade

  // Mais de um estado também não cabe em um único filtro.
  const ufs=[]
  const municipio=/\b(?:(?:em|no|na|do|da|de|para)\s+)?(?:o\s+)?(?:municipio|cidade|prefeitura)\s+d[eoa]\s+([a-z][a-z' -]{1,60}?)(?=\s*(?:$|[,?!./]|\s-\s|\b(?:em|no|na)\b))/.exec(t)
  if(municipio){
    const inicio=municipio.index+municipio[0].lastIndexOf(municipio[1])
    args.municipio=original.slice(inicio,inicio+municipio[1].length).trim()
    t=t.slice(0,municipio.index)+' '.repeat(municipio[0].length)+t.slice(municipio.index+municipio[0].length)
  }else for(const [uf,nome] of CAPITAIS){
    const m=tirar(new RegExp('\\b(?:em|no|na|para|pra|de)\\s+'+nome+'\\b'))
    if(m){args.municipio=original.slice(m.index,m.index+m[0].length).replace(/^\S+\s+/,'');ufs.push(uf);break}
  }
  for(const [re,e] of ESFERAS)if(tirar(re)){args.esfera=e;break}
  const pais=!!tirar(/\b(?:(?:em|no|na|para|pra)\s+)?(?:todo\s+(?:o\s+)?)?(?:brasil(?:\s+(?:todo|inteiro))?|(?:pais\s+(?:todo|inteiro)|todo o pais)|(?:todos os|qualquer|qualquer um dos) estados?)\b/)
  if(NUMERO_SOLTO.test(t)||(!procura&&PERGUNTA.test(t)))return null
  for(const [uf,nome] of ESTADOS)if(tirar(new RegExp('\\b'+LIGA+'?'+nome+'\\b')))ufs.push(uf)
  // "para" é preposição; Pará só com acento ou depois de "no/do".
  const para=/(?:^|[^\p{L}])((?:no |do |em |estado do )*pará)(?![\p{L}])/iu.exec(original)??/\b((?:no|do) para)(?=\s*(?:$|[?!.,]))/i.exec(original)
  if(para){const i=para.index+para[0].indexOf(para[1]);t=t.slice(0,i)+' '.repeat(para[1].length)+t.slice(i+para[1].length);ufs.push('PA')}
  const gritado=original===original.toUpperCase()
  const sigla=new RegExp('(?:\\b'+LIGA+'|[/,(-]\\s*|^\\s*(?:e\\s+)?)('+SIGLAS+')\\b(?=\\s*(?:$|[?!.,)/-]|e\\b|ate\\b|com\\b|de\\b|hoje\\b|amanha\\b|\\s))','i')
  for(let m;(m=tirar(sigla));)ufs.push(m[1].toUpperCase())
  if(!gritado)for(let i=0;i<4;i++){
    const m=[...original.matchAll(new RegExp('(?<![\\p{L}\\d])('+SIGLAS+')(?![\\p{L}\\d])','gu'))].find(x=>t.slice(x.index,x.index+2).trim())
    if(!m)break
    ufs.push(m[1]);t=t.slice(0,m.index)+'  '+t.slice(m.index+2)
  }
  const unicas=[...new Set(ufs)]
  if(unicas.length>1)return null
  if(unicas.length)args.uf=unicas[0]

  let de=0, ate=t.length
  for(let m;(m=CABECA.exec(t.slice(de,ate)))&&m[0].length;)de+=m[0].length
  for(let m;(m=CAUDA.exec(t.slice(de,ate)))&&m[0].length;)ate-=m[0].length
  const resto=t.slice(de,ate)
  let termo=null
  if(resto.trim()){
    // Trecho reconhecido no meio deixa um vão; "notebook [em SP] com garantia" não é um termo contínuo.
    if(/\s{2,}/.test(resto)||!/^[\p{L}\d][\p{L}\d .,/()+-]*$/u.test(resto)||resto.length<2||resto.length>80||resto.split(' ').length>8
      ||NAO_TERMO.test(resto)||/\b(?:em|no|na)\s/.test(resto)||/\d{5,}/.test(resto))return null
    termo=original.slice(de,ate)
    if(/^(?:(?:produtos|equipamentos|suprimentos|materiais) de )?informatica$/.test(resto)){args.categoria='informatica'}
    else args.termo=termo
  }
  const filtros=Object.keys(args).length
  if(!filtros)return procura?fala('semProduto'):saudou?fala('saudacao'):null
  // "No Brasil todo" vale para busca nova; não há como retirar o estado de uma busca em andamento.
  if(pais&&(!termo||args.uf||trocaExplicita))return null
  if(aguardaTermo&&termo)return plano('continuar','oportunidades',args)
  // "só dispensa" ou "e pregão?" ajustam a busca atual; "editais em MG" começa outra.
  const outraBusca=procura&&!trocaExplicita&&filtros>1&&/^\s*(?:tem|ha|existem?|quais)\b/.test(semAcento(original))
  const ajuste=!outraBusca&&!termo&&!pediuEditais||trocaExplicita&&!pediuEditais
  if(ajuste&&temBusca)return plano('continuar','oportunidades',args)
  if(!termo&&!procura)return fala('semProduto')
  if(procura)return plano('nova','oportunidades',args)
  // Produto solto ("notebook em SP", "cadeiras"): curto o bastante para não ser uma frase.
  return resto.split(' ').filter(p=>p.length>2&&p!=='com'&&p!=='para').length<=4&&!/^(?:sim|ok+|k{2,}|(?:ha|he|rs)+|teste)$/.test(resto)?plano('nova','oportunidades',args):null
}
