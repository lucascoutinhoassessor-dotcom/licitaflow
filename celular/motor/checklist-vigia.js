const apps = 'Configurações do Android → Apps → LicitaForce Sentinela'
const tresEstados = (v, sim, nao, indefinido = 'Não foi possível verificar neste app.') =>
  v === true ? sim : v === false ? nao : indefinido

export function prepararChecklistVigia({ permissoes: p, bateriaLegada, portalLogado, vigiaLigado, inicioConferido } = {}) {
  const bateria = typeof p?.bateria === 'boolean' ? p.bateria : bateriaLegada
  const itens = [
    {
      id: 'vigia', titulo: 'Vigia ligado', estado: vigiaLigado ? 'Ativo no celular' : 'Vigia desligado',
      liberado: !!vigiaLigado, urgente: !vigiaLigado, acao: 'Ir ao controle do vigia',
      passo: 'Necessário para acompanhar pelo celular. Use o botão “Ligar o vigia” nesta tela.',
    },
    {
      id: 'portal', titulo: 'Sessão no Compras.gov.br', estado: portalLogado ? 'Sessão detectada; confira a última leitura' : 'Sem sessão confirmada',
      liberado: !!portalLogado, urgente: !portalLogado, acao: 'Abrir Compras.gov.br',
      passo: 'Necessário para ler o chat autenticado. Entre no site oficial; se o portal encerrar a sessão, entre novamente.',
    },
    {
      id: 'notificacoes', titulo: 'Notificações do Sentinela', ajuste: 'notificacoes',
      acao: p?.pedirNotificacoes ? 'Pedir permissão ao Android' : 'Abrir notificações no Android',
      alternativa: p?.pedirNotificacoes ? 'notificacoes-config' : null,
      liberado: p?.notificacoes,
      estado: tresEstados(p?.notificacoes, 'Permissão do app liberada', 'Bloqueadas no Android'), urgente: p?.notificacoes === false,
      passo: 'Para receber avisos na barra, toque em “Permitir” se o Android mostrar uma pergunta. Se a pergunta já tiver sido recusada ou a tela fechar, use ' + apps + ' → Notificações → Permitir.',
    },
    {
      id: 'canal', titulo: 'Canal “Avisos do Sentinela”', ajuste: 'canal', acao: 'Abrir canal no Android',
      liberado: p?.canalAvisos,
      estado: tresEstados(p?.canalAvisos, 'Canal ativado no Android', 'Canal bloqueado no Android', 'Conferência manual'),
      urgente: p?.notificacoes === true && p?.canalAvisos === false,
      passo: apps + ' → Notificações → Categorias de notificação (ou Canais) → Avisos do Sentinela. Confira se a categoria está ativa para receber os avisos do chat.',
    },
    {
      id: 'bateria', titulo: 'Bateria e segundo plano', ajuste: 'bateria', acao: 'Abrir ajuste de bateria',
      alternativa: 'detalhes', liberado: bateria,
      estado: tresEstados(bateria, 'Sem otimização de bateria para este app', 'O Android está otimizando este app'),
      passo: 'Se aparecer uma pergunta do Android, confirme apenas se quiser reduzir as restrições em segundo plano. Se abrir uma lista de otimização, exiba todos os apps, escolha LicitaForce Sentinela e desative a otimização para ele. Você também pode abrir ' + apps + ' → Bateria e conferir “Sem restrições” ou “Permitir atividade em segundo plano”, se disponível. O Vigia confere a exceção ao voltar; ela não garante funcionamento contínuo.',
    },
  ]
  if (p?.inicio === true) itens.push({
    id: 'inicio', titulo: 'Início automático do fabricante', confirmacaoManual: true,
    estado: inicioConferido ? 'Conferência registrada por você; o Android não confirma' : 'Conferência manual; o Android não informa se foi liberado',
    passo: p.marca === 'samsung'
      ? 'Nas configurações do aparelho, procure “Limites de uso em segundo plano”. Em “Apps que nunca entram em suspensão”, confira se o LicitaForce Sentinela está na lista.'
      : 'Nas configurações do aparelho, procure “Início automático” ou “Apps em suspensão”. Confira a regra para LicitaForce Sentinela. Se o aparelho não oferecer essa opção, você pode fechar este guia.',
  })
  if (typeof p?.sobrepor === 'boolean') itens.push({
    id: 'sobrepor', titulo: 'Exibição sobre outros apps', ajuste: 'sobrepor', acao: p.sobrepor ? 'Abrir ajuste' : 'Liberar agora',
    liberado: p.sobrepor,
    ...(p.sobrepor ? {} : { urgente: true }),
    estado: p.sobrepor ? 'Liberado: o vigia segue lendo com o app fechado' : 'Necessário · sem isto o vigia para poucos minutos depois de fechar o app',
    passo: 'Com o app fechado, o Android congela a página do vigia em poucos minutos e o celular fica sem sinal. Este acesso deixa o vigia numa janela invisível de 1 pixel e ele continua lendo. Se o botão abrir a lista do Android, escolha LicitaForce Sentinela e ative. O caminho manual é Configurações → Apps → Acesso especial de apps → Exibir sobre outros apps.',
  })
  const pendentes = itens.filter((i) => i.urgente).length
  const resumo = pendentes
    ? pendentes + (pendentes === 1 ? ' ajuste necessário pendente. ' : ' ajustes necessários pendentes. ') + 'Confira também o canal e o segundo plano.'
    : typeof p?.notificacoes !== 'boolean'
      ? 'Não foi possível verificar a permissão do app. Confira as notificações e o canal nos ajustes do Android.'
      : 'Nenhum bloqueio obrigatório foi detectado. Ainda confira o canal e os ajustes de segundo plano; este painel não confirma a entrega.'
  return { itens, resumo, inicioConferido: !!inicioConferido }
}
