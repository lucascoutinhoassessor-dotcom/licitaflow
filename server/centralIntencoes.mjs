// Reconhece o assunto interno (dados da própria conta) nos muitos jeitos de perguntar pelo WhatsApp.
// Só texto: não lê dados nem autoriza nada. A base de frases conferida fica em scripts/central-frases.mjs.

// Abreviações e erros comuns. Só entram palavras que não servem como produto nem como estado
// ("tb" é terabyte e "ce" é Ceará, por exemplo, e ficam como foram escritos).
const ESCRITA=Object.fromEntries(Object.entries({
  'você':'vc','vocês':'vcs','qual':'ql','quais':'qls','quantos':'qtos qts qntos','quantas':'qtas qntas qnts','quanto':'qto qnto','o que':'oq oque','que':'q','hoje':'hj hje','amanhã':'amnha amanah amanhan','está':'ta',
  'empresa':'impresa enpresa empreza enpreza empesa','empresas':'impresas enpresas emprezas enprezas empesas','certidão':'sertidao certidaum certdao certidoe certidam','certidões':'sertidoes certidaos certidoens certidoess certdoes sertidaos certidois',
  'processo':'proceso prosseso prosesso','processos':'procesos prossesos prosessos','faturamento':'faturameto faturmento fatoramento','licitação':'licitasao lisitacao licitaco licitacaum','licitações':'licitasoes lisitacoes licitacaos licitacoens',
  'compromisso':'conpromisso compromiso','compromissos':'conpromissos compromisos','agenda':'ajenda agemda','edital':'edtal editau','editais':'editas edtais editals','vencida':'vensida','vencidas':'vensidas','vencendo':'vensendo','oportunidades':'oportunidade oportunidads',
}).flatMap(([certo,erros])=>erros.split(' ').map(e=>[e,certo])))
const chave=w=>w.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
// "to" sem acento é Tocantins; só "tô" e "eu to" viram "estou".
export const corrigirEscrita=s=>s.replace(/(?<!\p{L})(?:tô|(?<=\beu )to)(?!\p{L})/giu,'estou').replace(/\p{L}+/gu,w=>{
  const k=chave(w), certo=Object.hasOwn(ESCRITA,k)?ESCRITA[k]:null
  return !certo?w:w.length>1&&w===w.toUpperCase()?certo.toUpperCase():certo
})

const VER='(?:dizer|falar|informar|mostrar|passar|ver|saber|consultar|conferir|responder|listar|explicar)'
const COMECO=new RegExp('^(?:[\\s,.:;!?-]+|(?:por favor|pfv|pf|por gentileza|(?:sera que )?(?:voce |tu )?(?:pode(?:ria)?|consegue|conseguiria)(?: me)?(?: '+VER+')+|voce sabe(?: me)?(?: dizer)?|me (?:diz|diga|fala|fale|informa|informe|mostr[ae]|passa|passe|responde|manda|mande|lista|liste)|me (?:lembra|lembre|ajuda a ver)|(?:eu )?(?:quero|queria|gostaria(?: de)?|preciso|posso)(?: '+VER+')+|mostr[ae]|ver|consultar|conferir|ai|se)(?=[\\s,.:;!?-]|$))')
const FINAL=/(?:[\s,.:;!?-]+|(?:^|\s)(?:por favor|pfv|pf|por gentileza|ai|obrigad[ao]|obg|valeu|vlw|(?:pra|para) mim|viu|hein))$/
/** Troca a cortesia do começo e do fim por espaços: os índices do texto não mudam. */
export function semCortesia(t){
  let de=0, ate=t.length
  for(let m;de<ate&&(m=COMECO.exec(t.slice(de,ate)));)de+=m[0].length
  for(let m;de<ate&&(m=FINAL.exec(t.slice(de,ate)));)ate-=m[0].length
  return ' '.repeat(de)+t.slice(de,ate)+' '.repeat(t.length-ate)
}

// "Dentro do meu segmento": a busca usa as palavras-chave da empresa (centralMotor.mjs). Este texto é o
// termo guardado na conversa; assim "e em MG?" continua no segmento.
export const SEGMENTO='seu segmento'
const RAMO='(?:segmentos?|ramos?|setor|nicho|perfil|negocio|atividades?|produtos|servicos)(?: de atuacao)?(?: da (?:minha |nossa )?empresa)?'
const MINHA='(?:minha|nossa) (?:empresa|area(?: de atuacao)?|atividade)'
export const PEDE_SEGMENTO=new RegExp('\\b(?:(?:que )?(?:sejam?|sao|estao|esta|estejam|combin(?:a|am|em)|serv(?:e|em)|encaix(?:a|am|em)|tem a ver|compative(?:l|is)|indicad[ao]s?|dentro)\\s+)*(?:(?:do|no|pro|ao|com o|para o|pra o|para|pra|dos|nos|com|o|os)\\s+)?(?:(?:meus?|nossos?) '+RAMO+'|(?:da|na|a) (?:minha|nossa) (?:area|atividade)(?: de atuacao)?|(?:para|pra|com|na|a)(?: a)? '+MINHA+')\\b|\\b(?:o )?que (?:eu |a gente |nos |minha empresa |a minha empresa )?(?:vendo|vendemos|vende|forneco|fornecemos|fornece|trabalho|trabalhamos)\\b(?=\\s*(?:$|[?!.,]|hoje|amanha|esta|essa|semana|em|no|na|para|pra))|\\brecomend(?:a|e|ar|acao|acoes|ad[ao]s?)\\b')

const PERTO='(?:(?: marcad[ao])?(?: (?:pra|para|de|em|na))?(?: a)? (?:hoje|amanha|(?:ess[ae] |est[ae] |ness[ae] |nest[ae] )?semana))'
const ASSUNTOS=[
  [/\b(?:certid(?:ao|oes)|cnds?|cndt|meus documentos|documentos? (?:da (?:minha |nossa )?empresa|vencid[ao]s?|vencendo|a vencer))\b/,'certidoes'],
  [new RegExp('\\bagenda\\b(?! escolar)|\\b(?:compromissos?|prazos?|reuniao|reunioes)\\b|\\bo que (?:eu |a gente |nos )?(?:tenho|temos|tem)(?: (?:que|pra|para) fazer)?'+PERTO+'|^\\s*(?:e )?(?:pra |para )?(?:hoje|amanha),? (?:(?:eu )?(?:tenho|temos|tem) )?o que\\b(?: (?:eu )?(?:tenho|temos|tem)\\b)?|^\\s*(?:eu )?(?:tenho|temos|tem) (?:algo|alguma coisa|nada)'+PERTO+'\\s*$'),'agenda'],
  [/\b(?:tarefas?|pendencias?)\b/,'tarefas'],
  [/\b(?:funil|kanban)\b/,'funil'],
  [/\bprocessos?\b(?! seletivos?)/,'processos'],
  [/\b(?:faturamento|faturei|faturamos|faturas?|financeiro|financas?|(?:a|falta|vou|vamos|pra|para) receber|recebi|recebemos|recebimentos?|projec(?:ao|oes)|lucro|receita|(?:quanto|empresa|gente) (?:ja )?(?:faturou|recebeu|ganhou)(?! (?:o|a|um|uma) )|quanto (?:eu |a gente |nos )?(?:ja )?(?:ganhei|ganhamos)|quanto (?:de )?(?:dinheiro |grana )?(?:ja )?entrou|clientes? (?:atrasad[ao]s?|em atraso|devedor(?:es)?)|devendo|falta entrar|(?:o|meu|nosso) caixa(?: da empresa)?(?=\s*(?:$|[?!.,]))|me devem|pagamentos? (?:atrasados?|pendentes?|em atraso))\b/,'projecoes'],
  [/\b(?:minhas?|nossas?|as) metas?\b/,'metas'],
  [/\b(?:meu radar|radar da empresa)\b/,'radar'],
  [/\b(?:fornecedor(?:es)?|distribuidor(?:es)?)\b/,'fornecedores'],
  [/\b(?:cotac(?:ao|oes)|cotar|preco medio|historico de precos?|precos? (?:homologados?|praticados?))\b/,'cotador'],
  [/\b(?:recursos?|impugnac(?:ao|oes)|contrarrazo(?:es))\b/,'juridico'],
]
// Licitações de que a conta já participa são os processos dela, não uma busca nova.
const L='(?:licitac(?:ao|oes)|preg(?:ao|oes)|disputas?)'
const PARTICIPO=new RegExp('\\b(?:estou|estamos) participando de (?:quais|quantas|quantos|que|alguma?|algum) '+L+'\\b|\\b(?:quais|quantas|que) disputas (?:eu |nos |a gente )?(?:tenho|temos)\\b|\\b(?:minhas?|nossas?|meus?|nossos?) '+L+'\\b|\\b'+L+' (?:em )?(?:que )?(?:eu |nos |a gente )?(?:estou|estamos|participo|participamos)\\b|\\b'+L+' (?:eu |nos |a gente )?(?:tenho|temos) em (?:andamento|disputa)\\b')
// Recorte do assunto, com os mesmos nomes aceitos pelo painel e pelo banco. Sem recorte claro, nada é acrescentado.
const RECORTES={
  certidoes:[[/\bsem (?:data|validade|vencimento)\b/,'sem_validade'],[/\bvencid[ao]s?\b|\bvenceu|\bvenceram\b/,'vencidas'],[/\bvenc(?:e|em|er|endo|erao)\b/,'a_vencer']],
  agenda:[[/\bhoje\b/,'hoje'],[/\bamanha\b/,'amanha']],
  processos:[[/\bparad[ao]s?\b/,'parados'],[/\bpropostas?\b/,'proposta'],[/\bdisputas?\b/,'disputa'],[/\bhabilitac(?:ao|oes)\b/,'habilitacao'],[/\brecursos?\b/,'recurso']],
}
const ACAO=/\b(?:coloc\w+|adicion\w+|mov[ae]\w*|cri[ae]r?|inclu\w+|bot[ae]r?|poe|por(?! (?:favor|gentileza)\b)|exclu\w+|apag\w+|remov\w+|marc[ae]r?|agend[ae]r|cadastr[ae]r?|renov\w+|envi\w+|mand\w+)\b/
const privado=(t,assunto)=>{
  // Pedido de ação continua no painel: por aqui só há leitura.
  if(ACAO.test(t))return {modo:'privado',assunto}
  const alvo=assunto==='funil'?'processos':assunto
  const filtro=RECORTES[alvo]?.find(([re])=>re.test(t))?.[1]
  return {modo:'privado',assunto:alvo,...(filtro?{filtro}:{})}
}
// "Quantas empresas tem no LicitaForce?" e "qual empresa minha está no sistema?": só quando a frase
// inteira é sobre isso. Qualquer palavra fora da lista ("qual empresa ganhou o pregão?") desfaz a leitura.
const CONTAGEM=/\b(?:quant[oa]s|numero de|total de)\s+(?:sao\s+)?(?:os\s+|as\s+)?(?:empresas?|clientes?|contas?|pessoas|organizac(?:ao|oes)|usuari[oa]s?|assinantes?|pagantes?)\b/
const DA_CONTA=/\b(?:empresas?|cnpjs?)\b.*\b(?:tenho|minhas?)\b|\bminhas? empresas?\b/
const NOMES=/\b(?:quais|qual|que|meus?|minhas?|nossas?|nomes?|lista)\b.*\b(?:empresas?|cnpjs?)\b|\bempresas? que (?:eu )?tenho\b|\bempresas? (?:minhas?|nossas?)\b/
const SO_CONTA=/^(?:\s|[?!.,]|\b(?:e|me|diz|diga|fala|saber|quero|queria|voces?|sabe|quais|qual|que|nomes?|lista|o|a|os|as|ja|eu|nos|a gente|tem|temos|tenho|ha|existem?|estao|esta|estou|com|sao|sendo|usam|usando|uso|aparecem?|ligad[ao]s?|vinculad[ao]s?|no|na|nas|nos|do|da|das|dos|de|em|ao|esse|este|nesse|neste|desse|deste|grupo|minhas?|meu|meus|nossas?|nosso|licita ?force|licita ?flow|plataforma|sistema|site|app|aplicativo|base|cadastr[ao]s?|cadastrad[ao]s?|registrad[ao]s?|ativ[ao]s?|pagantes?|assinantes?|clientes?|empresas?|cnpjs?|contas?|(?:pra|para) mim|usuari[oa]s?|teste|suspens[ao]s?|hoje|agora|atualmente|ao todo|total|la|ai|aqui|tinham?)\b)*$/

/** @param {string} t texto sem acento e sem cortesia @param {boolean} procura a frase pede busca de editais */
export function assuntoInterno(t,procura){
  const conta=SO_CONTA.test(t.replace(CONTAGEM,' '))
  if(conta&&CONTAGEM.test(t)&&!DA_CONTA.test(t))return {modo:'privado',assunto:'plataforma'}
  if(conta&&(NOMES.test(t)||(CONTAGEM.test(t)&&DA_CONTA.test(t))))return {modo:'privado',assunto:'empresas'}
  if(PARTICIPO.test(t))return privado(t,'processos')
  if(!procura)for(const [re,assunto] of ASSUNTOS)if(re.test(t))return privado(t,assunto)
  return null
}
