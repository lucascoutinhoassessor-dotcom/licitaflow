const apps = 'Configurações do Android → Apps → LicitaForce Sentinela'
const tresEstados = (v, sim, nao) => v === true ? sim : v === false ? nao : 'Não foi possível verificar neste app.'

export function prepararChecklistVigia({ permissoes: p, bateriaLegada, portalLogado, vigiaLigado, inicioConferido } = {}) {
  const bateria = typeof p?.bateria === 'boolean' ? p.bateria : bateriaLegada
  const itens = [
    {
      id: 'vigia', titulo: 'Vigia ligado', estado: vigiaLigado ? 'Ativo no celular' : 'Vigia desligado',
      urgente: !vigiaLigado, acao: 'Ir ao controle do vigia',
      passo: 'Necessário para acompanhar pelo celular. Use o botão “Ligar o vigia” nesta tela.',
    },
    {
      id: 'portal', titulo: 'Sessão no Compras.gov.br', estado: portalLogado ? 'Sessão detectada; confira a última leitura' : 'Sem sessão confirmada',
      urgente: !portalLogado, acao: 'Abrir Compras.gov.br',
      passo: 'Necessário para ler o chat autenticado. Entre no site oficial; se o portal encerrar a sessão, entre novamente.',
    },
    {
      id: 'notificacoes', titulo: 'Notificações do Sentinela', ajuste: 'notificacoes', acao: 'Abrir notificações',
      estado: tresEstados(p?.notificacoes, 'Permissão do app liberada', 'Bloqueadas no Android'), urgente: p?.notificacoes === false,
      passo: 'Necessário para avisos na barra, não para consultar o sino. Se o atalho não abrir: ' + apps + ' → Notificações → Permitir. No Android 13 ou superior, aceite a permissão se o sistema pedir.',
    },
    {
      id: 'canal', titulo: 'Canal “Avisos do Sentinela”', ajuste: 'notificacoes', acao: 'Conferir canal',
      estado: 'Conferência manual. O app não confirma a entrega pela barra.',
      passo: apps + ' → Notificações → Categorias de notificação (ou Canais) → Avisos do Sentinela. Confirme que está ativado. Se aparecer apenas a notificação fixa do Vigia, confira este canal separadamente.',
    },
    {
      id: 'bateria', titulo: 'Bateria e segundo plano', ajuste: 'bateria', acao: 'Abrir ajustes de bateria',
      estado: tresEstados(bateria, 'Sem otimização de bateria para este app', 'O Android está otimizando este app'),
      passo: 'Recomendado para que o Vigia continue com a tela apagada. Se o atalho falhar: ' + apps + ' → Bateria → Sem restrições ou Permitir atividade em segundo plano. Os nomes variam. Não é garantia de funcionamento contínuo.',
    },
  ]
  if (p?.inicio === true) itens.push({
    id: 'inicio', titulo: 'Início automático do fabricante', ajuste: 'inicio', acao: 'Abrir início automático',
    estado: inicioConferido ? 'Conferência registrada por você; o Android não confirma' : 'Conferência manual; o Android não informa se foi liberado',
    passo: 'Recomendado se o fabricante bloquear a retomada. Se o atalho falhar, procure “Início automático” ou “Apps em suspensão” nas configurações do seu aparelho e confira a regra para LicitaForce Sentinela. Se o aparelho não oferecer essa opção, prossiga.',
  })
  if (p?.sobrepor === false) itens.push({
    id: 'sobrepor', titulo: 'Exibição sobre outros apps', ajuste: 'sobrepor', acao: 'Abrir acesso opcional',
    estado: 'Opcional: não é necessário para receber avisos ou para a leitura normal.',
    passo: 'Só considere se precisar da retomada automática da tela e se o fabricante exigir. Se o atalho falhar, a opção fica em Acesso especial de apps → Exibir sobre outros apps. Não habilite acessibilidade nem configurações restritas para o Vigia.',
  })
  const pendentes = itens.filter((i) => i.urgente).length
  const resumo = pendentes
    ? pendentes + (pendentes === 1 ? ' ajuste necessário pendente. ' : ' ajustes necessários pendentes. ') + 'Confira também o canal e o segundo plano.'
    : typeof p?.notificacoes !== 'boolean'
      ? 'Não foi possível verificar a permissão do app. Confira as notificações e o canal nos ajustes do Android.'
      : 'Nenhum bloqueio obrigatório foi detectado. Ainda confira o canal e os ajustes de segundo plano; este painel não confirma a entrega.'
  return { itens, resumo, inicioConferido: !!inicioConferido }
}
