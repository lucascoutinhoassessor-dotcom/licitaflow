// Base de frases do assistente do WhatsApp: cada assunto com muitos jeitos reais de perguntar.
// Usada por scripts/central-conversa.test.mjs. Para ensinar um jeito novo, acrescente a frase aqui primeiro.
// Chave: "assunto" ou "assunto:recorte". Os começos e finais abaixo são combinados com todas elas.
export const COMECOS=['','oi, ','Bom dia! ','por favor, ','me diz ','quero saber ','queria saber ','você sabe ','consegue me dizer ','gostaria de saber ','me fala aí ','vc pode ver ','me lembra ']
export const FINAIS=['','?',' por favor',' pfv',' aí',', obrigado',' pra mim']

export const FRASES_INTERNAS={
 empresas:['qual empresa está no LicitaForce','qual empresa minha está no sistema','quais empresas eu tenho cadastradas','quais são minhas empresas','minhas empresas','minha empresa está cadastrada',
  'qual o nome da minha empresa','que empresa está cadastrada','quais empresas estão no sistema','lista das minhas empresas','nome da empresa cadastrada','qual é a minha empresa','quais empresas tenho no licita force',
  'as minhas empresas ativas','qual empresa tá no sistema','ql empresa ta cadastrada','quais as empresas da minha conta','qual empresa está ligada a esse grupo','qual empresa eu uso aqui','empresas minhas no sistema',
  'qual impresa está no sistema','quais empresa eu tenho','qual a empresa desse grupo','quais empresas aparecem no sistema','mostra minhas empresas','ver minhas empresas','tem quantas empresas minhas','qual empresa vocês tem cadastrada','a minha empresa aparece no sistema','as empresas que eu tenho','qual cnpj está cadastrado','quais cnpjs eu tenho','o nome da minha empresa cadastrada','tô com quais empresas aqui'],
 plataforma:['quantas empresas tem no LicitaForce','quantos clientes temos','quantas empresas cadastradas','número de empresas na plataforma','total de clientes','quantos usuários tem no sistema','qtas empresas tem no licitaforce',
  'quantas contas ativas existem','quantos assinantes temos hoje','quantos clientes pagantes','qnts empresas tem cadastradas','quantas empresas estão usando o sistema','quantos clientes estão em teste','total de usuários cadastrados','quantos clientes a gente tem','quantas pessoas usam o licitaforce','o total de empresas'],
 certidoes:['minhas certidões','como estão minhas certidões','quais certidões eu tenho','certidões da empresa','minha certidão está em dia','as certidões estão ok','situação das certidões','minhas cnds','minha certidao','ver certidões',
  'mostra as certidões','tem certidão cadastrada','validade das certidões','sertidões da empresa','certidoes','certidões da minha empresa estão regulares','qual a validade da minha cnd','minhas certidoes estão certas','documentos da empresa','como tá a cndt','e as certidões, como estão','certidão negativa da empresa'],
 'certidoes:vencidas':['tem certidão vencida','minhas certidões vencidas','quais certidões venceram','alguma certidão venceu','certidões vencidas','tem cnd vencida','qual certidão tá vencida','certidao ja venceu','documentos vencidos','tem alguma coisa vencida nas certidões','venceu alguma certidão'],
 'certidoes:a_vencer':['quais certidões estão vencendo','certidões que vão vencer','certidões a vencer','qual certidão vence primeiro','quando vence minha certidão','alguma certidão vencendo','quando vencem as cnds','certidão perto de vencer','documentos vencendo'],
 'certidoes:sem_validade':['certidões sem validade','certidão sem data','certidões sem vencimento'],
 agenda:['minha agenda','meus compromissos','quais meus prazos','próximos prazos','o que tem na agenda','tenho algum compromisso','tem prazo chegando','quais os prazos da semana','agenda da semana','compromissos da semana','meus próximos compromissos',
  'o que tenho essa semana','o que temos pra semana','ver agenda','mostra minha agenda','agenda','tenho reunião marcada'],
 'agenda:hoje':['o que tenho hoje','o que eu tenho pra hoje','agenda de hoje','compromissos de hoje','tenho algo hoje','tem alguma coisa hoje','o que tem hoje','prazos de hoje','oq tenho hj','meus compromissos hoje','o que vence hoje na agenda','tem disputa hoje na agenda','e hoje, o que tem','hoje tenho o quê','o que eu tenho que fazer hoje','tem compromisso hoje'],
 'agenda:amanha':['o que tenho amanhã','agenda de amanhã','compromissos de amanhã','tenho algo amanhã','prazos de amanhã','oq tem amanha','o que temos pra amanhã','tem alguma coisa amanhã','o que tem marcado amanhã','amanhã tem o que','e amanhã, tenho compromisso'],
 processos:['meus processos','como estão meus processos','quais processos eu tenho','quantos processos tenho','processos ativos','processos em andamento','como está meu funil','meu funil','status dos processos','situação dos meus processos','minhas licitações em andamento',
  'quais licitações estou participando','em quais licitações eu estou','licitações que estou participando','meus pregões','minhas licitações','andamento dos processos','quantas licitações eu tenho em andamento','ver processos','mostra os processos','meus procesos','em que pé estão as minhas licitações','estou participando de quantas licitações','quais pregões eu tô participando','tô participando de quantas licitações','como andam meus processos'],
 'processos:parados':['processos parados','tem processo parado','quais processos estão parados','algum processo parado','meus processos parados'],
 'processos:proposta':['processos em proposta','quais processos estão em proposta','meus processos na fase de proposta'],
 'processos:disputa':['processos em disputa','quais disputas eu tenho','quantos processos tenho em disputa','tem algum processo em disputa','minhas licitações em disputa'],
 'processos:habilitacao':['processos em habilitação','quais processos estão em habilitação'],
 'processos:recurso':['processos em recurso','quais processos estão em recurso'],
 projecoes:['quanto faturei','quanto faturamos esse ano','quanto tenho a receber','meu faturamento','faturamento da empresa','como está o financeiro','quanto já recebi','quanto recebemos','quanto falta receber','quanto vou receber','minhas finanças','resumo financeiro',
  'minhas faturas','tem fatura atrasada','faturas em atraso','quanto entrou esse ano','como estão as finanças','receita da empresa','qto faturei','quanto estão me devendo','tenho dinheiro pra receber','contas a receber','meu faturameto','pagamentos atrasados','quanto a empresa faturou','quanto dinheiro entrou','como tá o caixa da empresa','quanto falta entrar','quem está me devendo','tem algum cliente atrasado','quanto eu ganhei esse ano'],
}
// Pesquisas de edital: [frase, filtros esperados].
export const FRASES_EDITAIS=[
 ['Quais oportunidades tem para a semana que vem dentro do meu segmento',{termo:'seu segmento',dia:2}],
 ['oportunidades do meu segmento',{termo:'seu segmento'}],
 ['editais do meu ramo em SP',{termo:'seu segmento',uf:'SP'}],
 ['tem licitação para minha empresa hoje',{termo:'seu segmento',dia:0}],
 ['quais editais combinam com a minha empresa',{termo:'seu segmento'}],
 ['licitações que servem pra minha empresa',{termo:'seu segmento'}],
 ['o que tem no meu segmento',{termo:'seu segmento'}],
 ['meu segmento amanhã',{termo:'seu segmento',dia:1}],
 ['tem algo do meu ramo essa semana',{termo:'seu segmento',dia:4}],
 ['editais da minha área',{termo:'seu segmento'}],
 ['oportunidades para o nosso negócio',{termo:'seu segmento'}],
 ['dispensas do meu setor',{termo:'seu segmento',modalidade:8}],
 ['editais do que eu vendo',{termo:'seu segmento'}],
 ['licitações dos meus produtos em MG',{termo:'seu segmento',uf:'MG'}],
 ['me recomenda editais',{termo:'seu segmento'}],
 ['oportunidades compatíveis com minha empresa',{termo:'seu segmento'}],
 ['tem edital no meu perfil até 50 mil',{termo:'seu segmento',max:50000}],
 ['editais recomendados',{termo:'seu segmento'}],
 ['pregões do meu nicho semana que vem',{termo:'seu segmento',modalidade:6,dia:2}],
 ['toner do meu segmento',{termo:'toner'}],
 ['notebook em SP',{termo:'notebook',uf:'SP'}],['tem edital de cadeira em MG',{termo:'cadeira',uf:'MG'}],['procura licitação de limpeza no Paraná',{termo:'limpeza',uf:'PR'}],['quero vender toner para o governo da Bahia',{termo:'toner',uf:'BA'}],
 ['editais de merenda',{termo:'merenda'}],['licitações de pneus em Goiás',{termo:'pneus',uf:'GO'}],['tem alguma licitação de uniforme',{termo:'uniforme'}],['busca edital de tablet',{termo:'tablet'}],['pregão de ar condicionado no RJ',{termo:'ar condicionado',uf:'RJ',modalidade:6}],
 ['dispensa de material elétrico em SC',{termo:'material elétrico',uf:'SC',modalidade:8}],['material hospitalar até 80 mil',{termo:'material hospitalar',max:80000}],['quais editais de cimento estão abertos',{termo:'cimento'}],['me mostra editais de papel A4',{termo:'papel A4'}],
 ['tem licitacao de impressora hoje',{termo:'impressora',dia:0}],['licitação de móveis amanhã',{termo:'móveis',dia:1}],['tem licitaçao de agenda escolar',{termo:'agenda escolar'}],['edital de empresa de limpeza',{termo:'empresa de limpeza'}],['HD de 1 tb',{termo:'HD de 1 tb'}],['ver editais de água mineral em PE',{termo:'água mineral',uf:'PE'}],
 ['oportunidades de café no RS',{termo:'café',uf:'RS'}],['procuro licitação de medicamentos',{termo:'medicamentos'}],['tem algo de brinquedo em SP',{termo:'brinquedo',uf:'SP'}],['edital de software',{termo:'software'}],['licitaçoes de EPI',{termo:'EPI'}],
]
// Não são sobre os dados da conta: não podem virar um assunto interno.
export const FRASES_FORA=['caixa de papelão','quem ganhou o edital de toner','cimento em TO','qual empresa ganhou o pregão','empresa de limpeza em SP','quais empresas vendem toner','qual a previsão do tempo','me conta uma piada','quem é o presidente','qual o cnpj da concorrente','quanto custa um notebook','edital de certificado digital','cadeira de escritório','impressora']
