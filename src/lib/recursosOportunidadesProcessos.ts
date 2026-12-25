import type { RecursoCatalogo } from './recursos'

export const RECURSOS_OPORTUNIDADES_PROCESSOS: RecursoCatalogo[] = [
  { id: 'recurso-sem-propostas', tela: 'Oportunidades', rotulo: 'Sem propostas', descricao: 'Aba de editais com indícios de falta de propostas, separada de Itens sem vencedor.', padrao: 'liberado' },
  { id: 'recurso-ver-itens-edital', tela: 'Oportunidades', rotulo: 'Atalho para os itens do edital', descricao: 'Botão Ver itens nos resultados da busca. Não oculta os itens no detalhe.', padrao: 'liberado' },
  { id: 'recurso-abrir-edital-portal', tela: 'Oportunidades e processos', rotulo: 'Abrir edital no portal de origem', descricao: 'Link externo Acessar no portal. O botão Edital do processo abre a oportunidade no LicitaForce e só usa o link externo quando ela não existe aqui.', padrao: 'liberado' },
  { id: 'recurso-arquivos-edital', tela: 'Oportunidades e processos', rotulo: 'Arquivos oficiais do edital', descricao: 'Atalho e seção com edital e anexos publicados no portal, incluindo o leitor de arquivos. Não controla a análise com IA.', padrao: 'liberado' },
  { id: 'recurso-concorrentes-edital', tela: 'Oportunidades', rotulo: 'Analisar concorrentes e classificações', descricao: 'Empresas na disputa, classificações, propostas e atas da oportunidade, por edital, item ou grupo. Não oculta a lista de itens.', padrao: 'liberado' },
  { id: 'recurso-anexos-processo', tela: 'Processos', rotulo: 'Anexos da equipe no processo', descricao: 'Seção para ver, abrir e adicionar anexos da equipe, sem alterar os arquivos oficiais do edital.', padrao: 'liberado' },
  { id: 'recurso-puxar-dados-edital', tela: 'Processos', rotulo: 'Puxar dados do edital', descricao: 'Atualiza um processo com dados e itens da fonte oficial.', padrao: 'liberado' },
  { id: 'recurso-acompanhar-preparacao', tela: 'Processos', rotulo: 'Acompanhar preparação da oportunidade', descricao: 'Painel de avaliação da preparação, incluindo análise e reavaliação automática com IA enquanto o processo estiver aberto.', padrao: 'liberado' },
]

/** O botão de monitorar depende tanto da liberação da ação quanto da Sentinela. */
export function combinarEstadoMonitor(acao: string, sentinela: string) {
  if (acao === 'oculto' || sentinela === 'oculto') return 'oculto'
  if (acao === 'em_breve' || sentinela === 'em_breve') return 'em_breve'
  return 'liberado'
}

const SELOS: Record<string, RecursoCatalogo['id']> = {
  sentinela: 'recurso-agente-sentinela',
  'leitor-editais': 'recurso-agente-leitor',
  radar: 'recurso-agente-radar',
  cotador: 'recurso-agente-cotador',
}

export function recursosDosSelosAtivos(estado: (id: string) => string): string[] {
  return Object.keys(SELOS).filter(agente => estado(SELOS[agente]) === 'liberado')
}
