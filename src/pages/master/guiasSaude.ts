type Guia = { passos: string[]; interno?: { href: string }; externo?: { href: string; titulo: string }[] }

const gerarGemini = { href: 'https://aistudio.google.com/apikey', titulo: 'Gerar chave no Google AI Studio' }
const passosGemini = [
  'Use uma chave do Google AI Studio destinada à plataforma. Não é preciso alterar a conexão pessoal de Minha IA.',
  'No cartão Google Gemini, cole a chave, clique em Consultar modelos desta chave, escolha o modelo padrão e use Testar conexão. O teste pode consumir sua cota.',
  'Em Gemini por cliente, selecione primeiro somente sua empresa e clique em Liberar para este cliente.',
  'Marque Ativar conexão para clientes autorizados no Gemini e clique em Salvar configuração.',
]

export const GUIAS_SAUDE: Partial<Record<string, Guia>> = {
  'ia-agentes': {
    passos: [...passosGemini, 'Teste um agente com sua empresa e confira que outro cliente não autorizado não recebeu acesso ao Gemini. Ativar o Gemini substitui a conexão anterior dos agentes, se houver.'],
    interno: { href: '/master/ias-agentes#conexao-google' },
    externo: [gerarGemini],
  },
  'ia-assistente': {
    passos: [...passosGemini, 'Confira Condições do assistente para habilitar o uso previsto no plano. A lista do robô é independente da lista dos agentes. Não é preciso ativar a venda de créditos para o piloto.'],
    interno: { href: '/master/ias#conexao-google' },
    externo: [gerarGemini],
  },
  asaas: {
    passos: [
      'Para simular assinaturas, mantenha Sandbox. A conta e a chave de Produção são separadas.',
      'No Asaas, abra Integrações → Chaves de API. No Master, cole a chave no cartão do mesmo ambiente, clique em Salvar e depois em Testar conexão.',
      'Siga a seção Webhook nesse mesmo formulário: use a URL, o token do ambiente correto e a lista de eventos indicada no Master. Teste a confirmação do pagamento no Sandbox.',
      'Só quando quiser receber pagamentos reais, configure e teste a conta de Produção e revise as regras de atraso. Mudar o ambiente em uso pode cancelar pedidos pendentes de teste e liberar cobranças reais. Faça a troca apenas quando estiver pronto.',
    ],
    interno: { href: '/master/integracoes#asaas' },
    externo: [
      { href: 'https://sandbox.asaas.com/', titulo: 'Abrir Asaas Sandbox' },
      { href: 'https://www.asaas.com/', titulo: 'Abrir Asaas Produção' },
      { href: 'https://docs.asaas.com/docs/chaves-de-api', titulo: 'Guia de chaves do Asaas' },
    ],
  },
  autocorrecao: {
    passos: [
      'Se só precisa conferir tabelas e colunas, mantenha a conferência parcial, sem salvar token.',
      'Para configurar a conferência completa, gere um Access Token de prazo curto, restrito ao projeto do LicitaForce. O painel precisa consultar o projeto e executar SQL pela API de Gestão. Se for apenas diagnóstico, comece com leitura e não conceda escrita se o painel recusar.',
      'Antes de salvar, confirme que a configuração de saúde já existe e que Corrigir sozinho está desligado. Se ela não existir, Salvar chave pode tentar aplicar a migração inicial; não use esse fluxo só para diagnóstico nesse caso.',
      'Antes de qualquer correção, revise as migrações e confirme um backup restaurável. Só ligue Corrigir sozinho se quiser que verificações futuras possam alterar o banco.',
    ],
    interno: { href: '#chave-supabase' },
    externo: [
      { href: 'https://supabase.com/dashboard/account/tokens', titulo: 'Abrir Access Tokens no Supabase' },
      { href: 'https://supabase.com/docs/guides/platform/personal-access-tokens', titulo: 'Guia oficial de permissões' },
    ],
  },
  smtp: {
    passos: [
      'Se o SMTP já está ativo, deixe a senha salva e use Enviar e-mail de teste. Confirme o recebimento.',
      'Para reconfigurar com Gmail, habilite a verificação em duas etapas e gere uma senha de app. Não use a senha normal da conta.',
      'No Master, preencha o Gmail e o nome do remetente, cole a senha de app, salve e envie um teste. O padrão da tela é smtp.gmail.com na porta 465.',
    ],
    interno: { href: '/master/integracoes#smtp' },
    externo: [{ href: 'https://myaccount.google.com/apppasswords', titulo: 'Gerar senha de app no Google' }],
  },
  push: {
    passos: ['Abra o LicitaForce no aparelho que deve receber os avisos e permita notificações.', 'As chaves são criadas na primeira ativação. Confira a permissão do site no navegador e do app no aparelho se o aviso não aparecer.'],
    interno: { href: '/master/notificacoes' },
  },
  turso: {
    passos: ['Identifique o banco Turso atual do LicitaForce. Não troque a base por uma vazia.', 'No projeto de produção da Vercel, confira TURSO_DATABASE_URL e TURSO_AUTH_TOKEN. Use um token do banco correto, não da conta inteira.', 'Depois de publicar a configuração, teste a busca com um edital encerrado conhecido. Não remova a credencial antiga antes de validar a nova.'],
    externo: [{ href: 'https://app.turso.tech/', titulo: 'Abrir Turso' }, { href: 'https://vercel.com/dashboard', titulo: 'Abrir Vercel' }],
  },
  cifra: {
    passos: ['Não adicione nem troque CREDENCIAIS_CHAVE só para apagar o aviso. A troca pode impedir a leitura das chaves já salvas.', 'Planeje o recadastro das credenciais de Asaas, SMTP e IA. Valide a mudança fora de produção e teste as três conexões após uma rotação planejada.'],
    externo: [{ href: 'https://vercel.com/dashboard', titulo: 'Abrir Vercel' }],
  },
  transparencia: {
    passos: ['Cadastre ou recupere sua chave da API oficial do Portal da Transparência.', 'No projeto de produção da Vercel, guarde a chave apenas no servidor, na variável PORTAL_TRANSPARENCIA_CHAVE.', 'Depois de publicar a configuração, confira a consulta de sanções na análise de empresas. Essa API não fornece a classificação ou os motivos de uma disputa.'],
    externo: [{ href: 'https://portaldatransparencia.gov.br/api-de-dados', titulo: 'Abrir API do Portal da Transparência' }, { href: 'https://vercel.com/dashboard', titulo: 'Abrir Vercel' }],
  },
}
