type Fluxo = 'juridico' | 'leitor'
type DestinoVoltar = { to: string; rotulo: string }

const CENTRAL = '/app/agentes'
const LEITOR = '/app/agentes/leitor'
const detalheEdital = /^\/app\/oportunidades\/\d{14}\/\d{4}\/\d{1,9}$/
const analiseEdital = /^\/app\/agentes\/leitor\/\d{14}\/\d{4}\/\d{1,9}$/

/** Só aceita origens internas dos fluxos conhecidos, nunca URL ou histórico arbitrário. */
export function destinoVoltarAssistente(fluxo: Fluxo, origem: unknown, doProcesso = false): DestinoVoltar {
  if (typeof origem === 'string') {
    if (fluxo === 'leitor' && detalheEdital.test(origem)) return { to: origem, rotulo: 'Voltar ao edital' }
    if (fluxo === 'juridico' && analiseEdital.test(origem)) return { to: origem, rotulo: 'Voltar à análise do edital' }
  }
  if (fluxo === 'juridico' && doProcesso) return { to: '/app/processos', rotulo: 'Voltar aos processos' }
  if (fluxo === 'leitor') return { to: LEITOR, rotulo: 'Voltar ao Leitor de editais' }
  return { to: CENTRAL, rotulo: 'Voltar à Central de assistentes' }
}

export function origemVoltarAssistente(state: unknown): string | undefined {
  if (!state || typeof state !== 'object' || !('voltarAssistente' in state)) return
  return typeof state.voltarAssistente === 'string' ? state.voltarAssistente : undefined
}
