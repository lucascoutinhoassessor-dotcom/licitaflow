import type { RecursoCatalogo } from './recursos'

type Individual = RecursoCatalogo & { prefixo?: string }

export const RECURSOS_INDIVIDUAIS: Individual[] = [
  { id: 'recurso-agente-sentinela', tela: 'Agentes de IA', rotulo: 'Sentinela', prefixo: '/app/agentes/sentinela' },
  { id: 'recurso-agente-radar', tela: 'Agentes de IA', rotulo: 'Radar de oportunidades', prefixo: '/app/agentes/radar' },
  { id: 'recurso-agente-cotador', tela: 'Agentes de IA', rotulo: 'Estudo de preços', prefixo: '/app/agentes/cotador' },
  { id: 'recurso-agente-leitor', tela: 'Agentes de IA', rotulo: 'Leitor de editais', prefixo: '/app/agentes/leitor' },
  { id: 'recurso-agente-juridico', tela: 'Agentes de IA', rotulo: 'Atalho Jurídico na Central', descricao: 'Controla apenas o atalho da Central de IA. As peças do Jurídico têm controles próprios.' },
  { id: 'recurso-agente-termometro', tela: 'Agentes de IA', rotulo: 'Saúde financeira do órgão', prefixo: '/app/agentes/termometro' },
  { id: 'recurso-agenda-semanal', tela: 'Agenda e prazos', rotulo: 'Calendário semanal' },
  { id: 'recurso-prazo-novo', tela: 'Agenda e prazos', rotulo: 'Cadastrar prazo' },
  { id: 'recurso-prazo-editar', tela: 'Agenda e prazos', rotulo: 'Editar prazo' },
  { id: 'recurso-prazo-concluir', tela: 'Agenda e prazos', rotulo: 'Concluir ou reabrir prazo' },
  { id: 'recurso-prazo-excluir', tela: 'Agenda e prazos', rotulo: 'Excluir prazo' },
  { id: 'recurso-analise-contratos-pncp', tela: 'Análise de empresas', rotulo: 'Consultar contratos da empresa no PNCP' },
  { id: 'recurso-tarefas', tela: 'Processos', rotulo: 'Tela de tarefas', prefixo: '/app/tarefas' },
  { id: 'recurso-pregao-instalador', tela: 'Pregão ao Vivo', rotulo: 'Página do instalador Windows', prefixo: '/app/pregao-ao-vivo/instalar', descricao: 'Controla o acesso à página e ao atalho do instalador. Não revoga o programa já instalado.' },
  { id: 'recurso-pav-portal-comprasgov', tela: 'Pregão ao Vivo', rotulo: 'Portal Compras.gov.br no programa', descricao: 'Neste portal o programa abre o login e acompanha a disputa. Liberado: o cliente usa. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos. Sem cadastro: Compras.gov.br fica liberado e os outros portais ficam em breve.' },
  { id: 'recurso-pav-portal-pcp', tela: 'Pregão ao Vivo', rotulo: 'Portal Portal de Compras Públicas no programa', descricao: 'Neste portal o programa abre o login e acompanha a disputa. Liberado: o cliente usa. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos. Sem cadastro: Compras.gov.br fica liberado e os outros portais ficam em breve.' },
  { id: 'recurso-pav-portal-bll', tela: 'Pregão ao Vivo', rotulo: 'Portal BLL Compras no programa', descricao: 'Neste portal o programa abre o login e acompanha a disputa. Liberado: o cliente usa. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos. Sem cadastro: Compras.gov.br fica liberado e os outros portais ficam em breve.' },
  { id: 'recurso-pav-portal-bnc', tela: 'Pregão ao Vivo', rotulo: 'Portal BNC no programa', descricao: 'Neste portal o programa abre o login e acompanha a disputa. Liberado: o cliente usa. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos. Sem cadastro: Compras.gov.br fica liberado e os outros portais ficam em breve.' },
  { id: 'recurso-pav-portal-licitanet', tela: 'Pregão ao Vivo', rotulo: 'Portal Licitanet no programa', descricao: 'Neste portal o programa abre o login e acompanha a disputa. Liberado: o cliente usa. Em breve: aparece com o selo, sem abrir. Plano/cliente: só os planos e clientes escolhidos. Sem cadastro: Compras.gov.br fica liberado e os outros portais ficam em breve.' },
  { id: 'recurso-historico-detalhes-compra', tela: 'Histórico de preços', rotulo: 'Detalhes da compra homologada', prefixo: '/app/compras' },
  { id: 'recurso-analise-detalhes-empresa', tela: 'Análise de empresas', rotulo: 'Ficha detalhada da empresa', prefixo: '/app/analise-empresas/' },
  { id: 'recurso-juridico-impugnacao', tela: 'Jurídico', rotulo: 'Impugnação', prefixo: '/app/juridico/impugnacao' },
  { id: 'recurso-juridico-esclarecimento', tela: 'Jurídico', rotulo: 'Esclarecimento', prefixo: '/app/juridico/esclarecimento' },
  { id: 'recurso-juridico-intencao-recurso', tela: 'Jurídico', rotulo: 'Intenção de recurso', prefixo: '/app/juridico/intencao-recurso' },
  { id: 'recurso-juridico-recurso', tela: 'Jurídico', rotulo: 'Recurso', prefixo: '/app/juridico/recurso' },
  { id: 'recurso-juridico-contrarrazoes', tela: 'Jurídico', rotulo: 'Contrarrazões', prefixo: '/app/juridico/contrarrazoes' },
  { id: 'recurso-juridico-modelos', tela: 'Jurídico', rotulo: 'Consultar modelos publicados' },
  { id: 'recurso-juridico-minuta', tela: 'Jurídico', rotulo: 'Escrever minuta' },
]

/** Os subendereços mantêm a barreira do módulo pai e ganham controle próprio. */
export function recursoDaRota(rota: string): `recurso-${string}` | undefined {
  const path = rota.split(/[?#]/, 1)[0]
  if (path === '/app/agentes/fornecedores' || path.startsWith('/app/agentes/fornecedores/')) return 'recurso-fornecedores-ia'
  return RECURSOS_INDIVIDUAIS.find(({ prefixo: p }) => p &&
    (p.endsWith('/') ? path.startsWith(p) && path.length > p.length : path === p || path.startsWith(p + '/')))?.id
}
