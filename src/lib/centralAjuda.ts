/** Conteúdo da Central de Ajuda: categorias, tutoriais passo a passo, vídeos e perguntas frequentes. */

import { LINK_APP_ANDROID, LINK_APP_LICITAFORCE } from './triadeVigia'

export type CategoriaAjuda = 'primeiros' | 'oportunidades' | 'processos' | 'analise' | 'ia' | 'documentos' | 'conta' | 'sentinela'

export const CATEGORIAS_AJUDA: { id: CategoriaAjuda; rotulo: string; descricao: string }[] = [
  { id: 'primeiros', rotulo: 'Primeiros passos', descricao: 'Configure a conta, a empresa e a equipe.' },
  { id: 'oportunidades', rotulo: 'Oportunidades', descricao: 'Encontre editais e leve-os para o funil.' },
  { id: 'sentinela', rotulo: 'Sentinela no Android', descricao: 'Instale o vigia, configure o celular e retome a leitura.' },
  { id: 'processos', rotulo: 'Processos e prazos', descricao: 'Acompanhe cada licitação até o resultado.' },
  { id: 'analise', rotulo: 'Análise e preços', descricao: 'Mercado, concorrentes e preços homologados.' },
  { id: 'ia', rotulo: 'Agentes de IA', descricao: 'Leitor de editais, jurídico e assistentes.' },
  { id: 'documentos', rotulo: 'Documentos', descricao: 'Certidões e habilitação sempre em dia.' },
  { id: 'conta', rotulo: 'Plano e cobrança', descricao: 'Limites, faturas e dados da conta.' },
]

export interface Tutorial {
  id: string
  categoria: CategoriaAjuda
  titulo: string
  resumo: string
  minutos: number
  passos: string[]
  dica?: string
  rota?: string
  rotuloRota?: string
  download?: { url: string; rotulo: string }
}

export const TUTORIAL_SENTINELA = {
  instalar: 'sentinela-instalar-android',
  permissoes: 'sentinela-ajustes-android',
  conexao: 'sentinela-retomar-leitura',
} as const

export function linkTutorialAjuda(id: string) {
  return '/suporte?' + new URLSearchParams({ tutorial: id }).toString()
}

export function encontrarTutorialAjuda(id: string | null) {
  return TUTORIAIS.find((t) => t.id === id) ?? null
}

export const TUTORIAIS: Tutorial[] = [
  {
    id: 'analise-empresas', categoria: 'analise', titulo: 'Consulte a análise de uma empresa',
    resumo: 'Pesquise fornecedores e confira o recorte e as fontes dos resultados.', minutos: 2,
    passos: [
      'Abra Análise de empresas e pesquise pelo nome ou CNPJ. Use o filtro de UF para restringir os órgãos compradores do recorte.',
      'Confira quantos contratos estão no índice, o valor total e as datas informadas. A cobertura exibida é parcial; ausência no índice não comprova que a empresa nunca contratou.',
      'Se “Ver análise completa” estiver liberado, abra a ficha. Confira os períodos de cada quadro antes de comparar contratos, vitórias ou participações identificadas.',
      'Use “Ver contratos” para conferir os registros na fonte oficial do PNCP quando essa ação estiver disponível. Participação identificada não equivale automaticamente a derrota ou taxa de vitória.',
      'Se uma ficha ou ação não aparece, confira a função no guia de liberação do Painel e solicite orientação à administração da conta.',
    ],
    rota: '/app/analise-empresas', rotuloRota: 'Abrir Análise de empresas',
  },
  {
    id: 'planilhas-uso', categoria: 'processos', titulo: 'Use as planilhas e exporte o trabalho',
    resumo: 'Consulte a Curva ABC do processo ou prepare um orçamento com seus dados.', minutos: 3,
    passos: [
      'Abra Planilhas. Na Curva ABC, selecione um processo que tenha itens. Se estiver vazio, cadastre os itens no processo ou use o Estudo de preços para importar os itens do edital.',
      'Confira quantidades, valores e o processo selecionado antes de baixar a Curva ABC.',
      'Se Planilhas de serviços e engenharia estiver liberada para seu papel e sua conta, expanda essa seção. Preencha título, itens, unidades, quantidades e custos; os custos são informados por você e não vêm de uma base automática de referências.',
      'Se for usar BDI, ative “Aplicar meu BDI” e escolha taxa ou componentes. Confira a memória de cálculo, os totais e as etapas do cronograma antes de exportar.',
      'Baixe os arquivos disponíveis em Excel ou PDF e confira o resultado. O orçamento de engenharia não é salvo na plataforma; exporte antes de sair ou trocar a empresa.',
      'Se a seção não aparece, confira Planilhas e Planilhas de engenharia no guia do Painel. O responsável pela conta precisa verificar sua liberação e seu papel na equipe.',
    ],
    rota: '/app/planilhas', rotuloRota: 'Abrir Planilhas',
  },

  {
    id: 'liberar-funcionalidades', categoria: 'conta', titulo: 'Libere uma função para a sua conta',
    resumo: 'Confira a disponibilidade antes de configurar ou contratar.', minutos: 2,
    passos: [
      'Ao entrar, consulte “Libere e configure suas funções” no Painel. Pesquise o nome da função, ação ou filtro. A lista mostra a liberação da organização selecionada.',
      'Abra “Meu plano e uso” para conferir o plano e os limites. Uma função indisponível pode depender da administração ou ainda estar em preparação; o aviso não significa, por si só, que basta pagar para liberá-la.',
      'Se você administra a conta, peça ao suporte a conferência da função e das condições de acesso. Se faz parte da equipe, peça ao responsável pela organização que faça essa conferência. Informe o nome da função que aparece no guia.',
      'Somente aceite uma mudança de plano depois de conferir preço e condições. Aguarde a liberação para sua organização, volte ao Painel e confira o estado atualizado.',
      'Depois da liberação, abra o tutorial de uso da função e siga a configuração. As permissões do Android, o login no portal e uma conexão de IA são configurações próprias e não substituem a liberação da conta.',
    ],
    rota: '/app/plano', rotuloRota: 'Conferir meu plano e uso',
  },
  {
    id: 'ativar-notificacoes', categoria: 'primeiros', titulo: 'Ative e confira os avisos no Android e iPhone',
    resumo: 'Prepare o aparelho e confira o sino da organização certa.', minutos: 2,
    passos: [
      'Entre na organização que deve receber os avisos. Abra o sino para conferir os avisos e marque como lidos somente os que já verificou.',
      'No Android, permita as notificações do app LicitaForce nas configurações do sistema. Confira os canais do app e o modo Não perturbe se precisar de som. Se usa o Sentinela, confira também os avisos dele em “Configurar o celular”.',
      'No iPhone, abra o LicitaForce no Safari e adicione-o à Tela de Início pelo menu de compartilhamento. Abra pelo ícone instalado e aceite a solicitação de notificações quando aparecer. A disponibilidade depende da versão do iOS e do aparelho.',
      'Volte ao LicitaForce e use a opção de receber avisos quando ela for exibida. Confira se o aviso aparece na barra e corresponde à organização e aos avisos do sino. O ícone e a quantidade exibida dependem do sistema e do launcher.',
      'Se houver diferença, informe ao suporte o app usado, a versão, o modelo do aparelho e qual aviso faltou. Para configurar o trabalho do Vigia com a tela apagada, siga também o tutorial de bateria do Sentinela.',
    ],
    rota: '/app/avisos', rotuloRota: 'Conferir avisos',
  },
  {
    id: 'configurar-ia', categoria: 'ia', titulo: 'Configure sua conexão de IA',
    resumo: 'Diferencie o assistente da conta dos agentes liberados no plano.', minutos: 2,
    passos: [
      'Abra o botão flutuante “Minha IA”. Se já houver uma conversa, abra “Conexões de IA”. Confira a organização selecionada.',
      'O administrador da conta escolhe uma conexão disponível do LicitaForce ou cadastra a chave do provedor que deseja usar. Confira os custos e os créditos antes de ativar; uma assinatura de chat não garante créditos de API.',
      'Siga as opções que aparecem na conexão e confirme o resultado do teste. Não compartilhe sua chave com a equipe ou com o suporte por mensagem.',
      'Envie uma pergunta simples para conferir a conexão. Para Leitor, Cotador, Jurídico e outros agentes, confira também a liberação da função e o saldo em “Meu plano e uso”.',
    ],
    rota: '/app/plano', rotuloRota: 'Conferir limites e uso',
  },
  {
    id: 'pregao-conectar-portal', categoria: 'sentinela', titulo: 'Conecte o Pregão ao Vivo e o portal oficial',
    resumo: 'Prepare o computador e confirme o acesso antes de acompanhar uma disputa.', minutos: 3,
    passos: [
      'Confira a liberação do Pregão ao Vivo para sua conta no Painel. Depois, abra a opção “Instalar o programa” na seção Disputa e use o instalador oficial para Windows.',
      'Abra o programa e entre na sua conta LicitaForce. Use a opção de abrir o portal no próprio programa e faça seu login na página oficial do governo. A senha, o captcha e os códigos do portal são preenchidos por você.',
      'Abra a sala da compra correta e confira órgão, número e itens. Verifique o estado da conexão e a leitura de mensagens antes de configurar qualquer acompanhamento.',
      'Antes de ligar automações, revise limites e configurações dos itens no programa. A conexão do LicitaForce não substitui o login no portal, e um sinal de aparelho ligado não comprova uma leitura recente do chat.',
      'Se o computador for desligado, o Sentinela no Android só pode assumir quando estiver instalado, configurado e conectado ao portal no próprio celular. Confira “Quem está vigiando” e a última leitura confirmada.',
    ],
    rota: '/app/pregao-ao-vivo/instalar', rotuloRota: 'Instalar o programa oficial',
  },

  {
    id: TUTORIAL_SENTINELA.instalar,
    categoria: 'sentinela',
    titulo: 'Instale ou atualize o Sentinela no Android',
    resumo: 'Escolha o app do vigia e conecte as duas contas certas.',
    minutos: 2,
    passos: [
      'No Android, abra este guia pelo site oficial do LicitaForce. Use o botão abaixo para baixar o LicitaForce Sentinela, o app que vigia o Compras.gov.br. O app LicitaForce sem “Sentinela” é o painel da conta, não o vigia.',
      'Abra o arquivo baixado e confirme a instalação ou a atualização. Se aparecer uma faixa de atualização no Sentinela, siga o link oficial nela. Se o Android bloquear a instalação, não desative o Play Protect nem instale uma cópia recebida por mensagem.',
      'Abra o LicitaForce Sentinela, entre na sua conta LicitaForce e confira a empresa que aparece no painel.',
      'Toque em “Entrar no Compras.gov.br” e faça o login na página oficial do portal. Volte ao painel, toque em “Ligar o vigia” e confira os processos que serão acompanhados.',
    ],
    dica: 'Não envie senha nem código do gov.br ao suporte. Se a instalação continuar bloqueada, use o LicitaForce no navegador enquanto pede orientação à equipe.',
    download: { url: LINK_APP_ANDROID, rotulo: 'Baixar o Sentinela oficial' },
  },
  {
    id: TUTORIAL_SENTINELA.permissoes,
    categoria: 'sentinela',
    titulo: 'Configure os avisos e a bateria do Sentinela',
    resumo: 'Entenda o que cada ajuste faz antes de ativar.',
    minutos: 2,
    passos: [
      'No app LicitaForce Sentinela, abra “Configurar o celular”. Toque em “Liberar” apenas no ajuste de que precisa. Os nomes das telas variam de acordo com a versão do Android e a marca do aparelho.',
      'Permita as notificações para ver os avisos do app. Se também usa o app LicitaForce para receber o sino da conta, confira as notificações nele.',
      'Se o sinal parar com a tela apagada, confira “Bateria sem restrição” para o Sentinela. Isso permite que o app continue trabalhando em segundo plano e pode aumentar o consumo de bateria.',
      'Libere “Aparecer sobre outros apps” para o Sentinela: sem isso, o Android congela o vigia poucos minutos depois de você sair do app, mesmo com a tela ligada. Em celulares que oferecem “Início automático”, habilite-o apenas para o Sentinela se quiser que ele tente voltar sozinho. Só toque em “Já liberei” depois de conferir a configuração.',
      'Volte ao painel e confira se o vigia está ligado. Se precisar manter as restrições, acompanhe pelo Pregão ao Vivo no computador ou consulte o portal oficial.',
    ],
    dica: 'Não é preciso ativar um serviço de acessibilidade nem escolher “Permitir configurações restritas” para seguir este guia.',
    rota: '/app/agentes/sentinela',
    rotuloRota: 'Abrir Sentinela',
  },
  {
    id: TUTORIAL_SENTINELA.conexao,
    categoria: 'sentinela',
    titulo: 'O Sentinela desconectou? Confira a leitura do chat',
    resumo: 'Veja como restaurar a conexão e distinguir sinal de leitura confirmada.',
    minutos: 2,
    passos: [
      'Abra o LicitaForce Sentinela e confirme que o celular tem internet. Se estiver em “Vigia desligado”, toque em “Ligar o vigia”. Se o problema aparece com a tela apagada, confira “Configurar o celular”.',
      'Se aparecer “Sem login no portal”, toque em “Entrar no Compras.gov.br” e conclua o login na página do governo. Estar logado no LicitaForce não substitui o login no Compras.gov.br.',
      '“De reserva” quer dizer que outro aparelho assume a leitura. Abra “Quem está vigiando o Compras.gov.br” no Sentinela do painel para saber qual.',
      'Quando o celular estiver responsável, confira “Última leitura pelo celular”. Sinal recente só indica que o aparelho se comunicou com o LicitaForce. Se aparecer “Leitura não confirmada” ou se o horário da última leitura não avançar, consulte o chat diretamente no Compras.gov.br; não espere um aviso durante a disputa.',
      'Se continuar sem funcionar, anote a mensagem exibida, a versão do app, o modelo do aparelho e se aconteceu com a tela apagada. Esses dados ajudam o suporte sem precisar compartilhar sua senha.',
    ],
    rota: '/app/agentes/sentinela',
    rotuloRota: 'Ver quem está vigiando',
  },
  {
    id: 'pdf-contratos-financeiro',
    categoria: 'documentos',
    titulo: 'Baixe e encontre os PDFs de Contratos e Financeiro',
    resumo: 'Gere o relatório e saiba em que pasta procurá-lo.',
    minutos: 1,
    passos: [
      'Abra um contrato ou entre em Financeiro, confira a empresa e o período, e toque em “Baixar relatório PDF”. No Financeiro, é preciso haver contratos no recorte para gerar o relatório.',
      'No app LicitaForce no Android, abra “Arquivos” ou “Meus arquivos” e consulte “Downloads”. Se o sistema pedir onde salvar, procure na pasta que você escolheu.',
      'Se o app não conseguir salvar, atualize o app LicitaForce pelo botão oficial abaixo ou tente baixar pelo navegador. Se o botão não aparece, confira com o administrador da conta se a exportação está liberada.',
    ],
    download: { url: LINK_APP_LICITAFORCE, rotulo: 'Baixar o app LicitaForce oficial' },
  },
  {
    id: 'configurar-empresa',
    categoria: 'primeiros',
    titulo: 'Cadastre a sua empresa',
    resumo: 'O CNPJ que participa das licitações é a base das buscas, dos documentos e das propostas.',
    minutos: 2,
    passos: [
      'Abra o menu do usuário, no canto superior direito, e entre em "Minhas empresas".',
      'Clique em "Nova empresa" e informe o CNPJ, a razão social e os dados de contato.',
      'Salve. Se você participa com mais de um CNPJ, repita o cadastro para cada um.',
    ],
    dica: 'Mantenha os dados iguais aos do SICAF: eles são usados nas minutas e propostas.',
    rota: '/app/empresas',
    rotuloRota: 'Abrir Minhas empresas',
  },
  {
    id: 'convidar-equipe',
    categoria: 'primeiros',
    titulo: 'Convide a sua equipe',
    resumo: 'Dê acesso a quem trabalha com você e defina o que cada pessoa pode fazer.',
    minutos: 2,
    passos: [
      'Entre em "Equipe" pelo menu do usuário.',
      'Clique em "Convidar pessoa", informe o e-mail e escolha o papel.',
      'Copie o link gerado e envie para a pessoa. O convite vale por 7 dias.',
      'Convites pendentes ficam listados na mesma tela, onde podem ser copiados de novo ou cancelados.',
    ],
    rota: '/app/equipe',
    rotuloRota: 'Abrir Equipe',
  },
  {
    id: 'instalar-app',
    categoria: 'primeiros',
    titulo: 'Instale o LicitaForce no celular e no computador',
    resumo: 'Use como aplicativo, com ícone próprio e notificações.',
    minutos: 1,
    passos: [
      'Abra o LicitaForce no Chrome, Edge ou Safari (não pelo navegador interno do Instagram ou WhatsApp).',
      'No Android e no computador, toque em "Instalar app" quando o aviso aparecer, ou use o menu do navegador.',
      'No iPhone, toque em Compartilhar e depois em "Adicionar à Tela de Início".',
      'Depois, abra sempre pelo ícone criado e permita as notificações para receber os alertas.',
    ],
  },
  {
    id: 'buscar-oportunidades',
    categoria: 'oportunidades',
    titulo: 'Encontre oportunidades',
    resumo: 'Busque editais abertos nos portais de compras com filtros por objeto, estado e modalidade.',
    minutos: 3,
    passos: [
      'Entre em Oportunidades > "Encontrar oportunidades".',
      'Digite o produto ou serviço que você vende e ajuste os filtros (estado, modalidade, período, valor).',
      'Clique em "Buscar oportunidades". Os resultados mostram órgão, objeto, datas e valor estimado.',
      'Abra uma oportunidade para ver os itens, os arquivos do edital e as empresas que costumam disputar.',
    ],
    dica: 'Use palavras curtas e específicas, como "luva nitrílica" em vez de "material hospitalar".',
    rota: '/app/oportunidades',
    rotuloRota: 'Buscar oportunidades',
  },
  {
    id: 'importar-processo',
    categoria: 'oportunidades',
    titulo: 'Leve uma oportunidade para os seus processos',
    resumo: 'Transforme um edital encontrado em um processo que a equipe acompanha.',
    minutos: 1,
    passos: [
      'Na lista de oportunidades, clique em "Adicionar aos processos".',
      'O processo é criado com órgão, objeto, datas e itens do edital.',
      'Abra o processo em Negócios > Processos para definir responsável, preços-limite e etapa.',
    ],
    rota: '/app/oportunidades',
    rotuloRota: 'Abrir Oportunidades',
  },
  {
    id: 'funil-processos',
    categoria: 'processos',
    titulo: 'Use o funil e o kanban de processos',
    resumo: 'Acompanhe cada licitação da captação ao resultado.',
    minutos: 3,
    passos: [
      'Entre em Negócios > Processos. Cada coluna é uma etapa: captação, análise, proposta, disputa, habilitação, recurso e resultado.',
      'Arraste o cartão para a próxima etapa conforme o processo avança.',
      'Abra o processo para registrar itens, preços-limite, anotações e acompanhar a linha do tempo.',
      'Para cadastrar um processo que não veio da busca, clique em "Novo processo".',
    ],
    rota: '/app/processos',
    rotuloRota: 'Abrir Processos',
  },
  {
    id: 'agenda-prazos',
    categoria: 'processos',
    titulo: 'Nunca perca um prazo',
    resumo: 'Sessões, impugnações, esclarecimentos, recursos, entregas e vigências num só calendário.',
    minutos: 2,
    passos: [
      'Entre em Negócios > Agenda e prazos.',
      'Clique em "Novo prazo", escolha o tipo, a data e, se quiser, o processo relacionado.',
      'Os prazos também podem ser lançados de dentro de cada processo e das minutas do Jurídico.',
      'Ative as notificações do navegador para ser avisado antes do vencimento.',
    ],
    rota: '/app/prazos',
    rotuloRota: 'Abrir Agenda e prazos',
  },
  {
    id: 'historico-precos',
    categoria: 'analise',
    titulo: 'Pesquise preços homologados',
    resumo: 'Veja quanto o governo pagou por um produto, com marca, fornecedor e órgão.',
    minutos: 2,
    passos: [
      'Entre em Análise > Histórico de preços.',
      'Pesquise o produto ou serviço e escolha o item do catálogo que corresponde ao que você vende.',
      'Filtre por estado do órgão e período. Abra uma compra para ver todos os lances e o vencedor.',
    ],
    dica: 'Use o histórico para definir o preço-limite do processo antes da disputa.',
    rota: '/app/historico-precos',
    rotuloRota: 'Abrir Histórico de preços',
  },
  {
    id: 'analise-mercado',
    categoria: 'analise',
    titulo: 'Entenda o mercado do seu produto',
    resumo: 'Valor contratado por estado e por mês, principais órgãos, empresas vencedoras e marcas.',
    minutos: 3,
    passos: [
      'Entre em Análise > Análise de mercado.',
      'Pesquise o produto e clique em "Analisar".',
      'Use os filtros de período, estado, esfera e modalidade para focar no que interessa.',
      'Em Análise de empresas, consulte um CNPJ concorrente para ver onde e quanto ele vende.',
    ],
    rota: '/app/analise-mercado',
    rotuloRota: 'Abrir Análise de mercado',
  },
  {
    id: 'leitor-edital',
    categoria: 'ia',
    titulo: 'Leia um edital com IA',
    resumo: 'Riscos, prazos, documentos de habilitação e condições de proposta em minutos.',
    minutos: 2,
    passos: [
      'Abra uma oportunidade ou um processo que tenha os arquivos do edital.',
      'Acione o Leitor de editais. A IA lê o documento e organiza o resumo por seção.',
      'Confira riscos e pontos de atenção, datas, documentos exigidos e regras da proposta.',
      'Use "Ver edital" para conferir o trecho original sempre que precisar.',
    ],
    dica: 'A IA ajuda, mas a decisão é sua: confira no edital os pontos que definem a participação.',
    rota: '/app/agentes',
    rotuloRota: 'Ver Agentes de IA',
  },
  {
    id: 'minutas-juridicas',
    categoria: 'ia',
    titulo: 'Gere impugnações e recursos',
    resumo: 'Minutas com base na Lei 14.133, preenchidas com os dados do processo e com o prazo legal.',
    minutos: 3,
    passos: [
      'Entre em Jurídico e escolha o tipo: impugnação, esclarecimento, intenção de recurso, recurso ou contrarrazões.',
      'Selecione o processo e descreva o motivo com as suas palavras.',
      'Revise a minuta gerada, copie ou baixe o documento.',
      'Clique em lançar prazo para colocar a data-limite na agenda.',
    ],
    dica: 'Revise sempre o texto final com o seu jurídico antes de protocolar.',
    rota: '/app/juridico/impugnacao',
    rotuloRota: 'Abrir Jurídico',
  },
  {
    id: 'documentos-validade',
    categoria: 'documentos',
    titulo: 'Controle certidões e validades',
    resumo: 'Cadastre os documentos de habilitação e receba aviso antes de vencer.',
    minutos: 2,
    passos: [
      'Entre em Documentos pelo menu do usuário.',
      'Clique em "Novo documento", escolha a categoria, informe a validade e anexe o arquivo.',
      'O painel mostra o que está vencido ou vence em breve. Clique em "Ver" para filtrar.',
    ],
    rota: '/app/documentos',
    rotuloRota: 'Abrir Documentos',
  },
  {
    id: 'plano-uso',
    categoria: 'conta',
    titulo: 'Acompanhe o seu plano e o uso',
    resumo: 'Veja os limites contratados, o consumo de IA e as cobranças.',
    minutos: 1,
    passos: [
      'Entre em "Meu plano e uso" pelo menu do usuário para ver o plano e os limites.',
      'Em "Cobranças do LicitaForce" ficam as cobranças e a situação de cada pagamento.',
      'Para mudar de plano, abra uma solicitação nesta página.',
    ],
    rota: '/app/plano',
    rotuloRota: 'Abrir Meu plano',
  },
]

export interface VideoAjuda {
  id: string
  categoria: CategoriaAjuda
  titulo: string
  descricao: string
  duracao: string
  /** ID do vídeo no YouTube. Sem ID, o cartão aparece como "em produção". */
  youtube?: string
}

export const VIDEOS: VideoAjuda[] = [
  { id: 'tour', categoria: 'primeiros', titulo: 'Tour pelo LicitaForce', descricao: 'Uma visão geral do painel, dos menus e do que cada módulo faz.', duracao: '4 min' },
  { id: 'buscar', categoria: 'oportunidades', titulo: 'Como encontrar boas oportunidades', descricao: 'Filtros, palavras-chave e como avaliar um edital antes de entrar.', duracao: '6 min' },
  { id: 'funil', categoria: 'processos', titulo: 'Organizando o funil de processos', descricao: 'Do edital ao resultado, com prazos e responsáveis.', duracao: '5 min' },
  { id: 'precos', categoria: 'analise', titulo: 'Definindo o preço com dados reais', descricao: 'Histórico de preços e análise de concorrentes na prática.', duracao: '7 min' },
  { id: 'leitor', categoria: 'ia', titulo: 'Leitor de editais com IA', descricao: 'Como ler um edital em minutos sem deixar passar exigências.', duracao: '4 min' },
  { id: 'juridico', categoria: 'ia', titulo: 'Impugnações e recursos', descricao: 'Gerando e revisando minutas jurídicas com prazo calculado.', duracao: '6 min' },
]

export interface PerguntaFrequente {
  categoria: CategoriaAjuda
  pergunta: string
  resposta: string
}

export const PERGUNTAS: PerguntaFrequente[] = [
  { categoria: 'oportunidades', pergunta: 'De onde vêm as oportunidades?', resposta: 'Dos portais oficiais de compras públicas, principalmente o PNCP (Portal Nacional de Contratações Públicas), que reúne as licitações publicadas pela nova Lei 14.133. A base é atualizada várias vezes ao dia.' },
  { categoria: 'oportunidades', pergunta: 'Não encontrei um edital que sei que existe. O que fazer?', resposta: 'Tente palavras mais curtas, amplie o período e remova filtros de estado ou modalidade. Editais retirados ou suspensos pelo órgão podem deixar de aparecer. Se mesmo assim não encontrar, abra uma solicitação com o número do edital e o órgão.' },
  { categoria: 'processos', pergunta: 'Qual a diferença entre oportunidade e processo?', resposta: 'Oportunidade é qualquer edital publicado. Processo é uma oportunidade que a sua equipe decidiu acompanhar: ele ganha etapa, responsável, preços-limite, prazos e histórico.' },
  { categoria: 'analise', pergunta: 'Os preços do histórico são confiáveis?', resposta: 'São os valores homologados informados pelos próprios órgãos nas compras públicas. Use-os como referência: condições de entrega, quantidade e marca mudam o preço de uma compra para outra.' },
  { categoria: 'ia', pergunta: 'A IA substitui a leitura do edital?', resposta: 'Não. Os agentes de IA aceleram a análise e apontam riscos e exigências, mas a conferência final do edital e das minutas deve ser feita por você ou pelo seu jurídico.' },
  { categoria: 'ia', pergunta: 'Existe limite de uso da IA?', resposta: 'Sim, cada plano tem um limite mensal de uso dos agentes de IA. O consumo atual aparece em "Meu plano e uso".' },
  { categoria: 'documentos', pergunta: 'Os meus documentos ficam seguros?', resposta: 'Sim. Os arquivos ficam guardados em armazenamento privado e só pessoas da sua organização com acesso conseguem abri-los.' },
  { categoria: 'primeiros', pergunta: 'Posso usar mais de um CNPJ?', resposta: 'Sim. Cadastre cada empresa em "Minhas empresas". Todas ficam na mesma organização e a equipe trabalha com todas.' },
  { categoria: 'primeiros', pergunta: 'Esqueci a minha senha.', resposta: 'Na tela de entrada, clique em "Esqueci minha senha" e informe o seu e-mail. Você recebe um link para criar uma nova senha.' },
  { categoria: 'conta', pergunta: 'Como cancelo ou mudo de plano?', resposta: 'Abra uma solicitação de suporte nesta página informando o que deseja. A equipe responde por aqui e você acompanha tudo na lista de solicitações.' },
  { categoria: 'conta', pergunta: 'Onde vejo as minhas faturas?', resposta: 'Em "Cobranças do LicitaForce", no menu do usuário, com a situação de cada pagamento.' },
]

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** true quando todas as palavras da busca aparecem no texto (sem acento e sem diferenciar maiúsculas). */
export function combinaBusca(busca: string, ...textos: string[]) {
  const palavras = normalizar(busca).split(/\s+/).filter(Boolean)
  if (!palavras.length) return true
  const alvo = normalizar(textos.join(' '))
  return palavras.every((p) => alvo.includes(p))
}
