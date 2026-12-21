export const dimensoesMonitoramento = [
  ['processo', 'Processo da ponte local'],
  ['autenticacao', 'Autenticação da integração'],
  ['conectividade', 'Conectividade com o serviço'],
  ['painel', 'Resposta do servidor LicitaForce'],
  ['whatsapp', 'Conexão com WhatsApp'],
  ['rota', 'Rota da integração'],
  ['provedor', 'Resposta do provedor'],
] as const
export const dimensoesHistorico = [
  ['recebimento', 'Recebimento de mensagens'],
  ['envio', 'Aceitação de envios pelo provedor'],
  ['entrega', 'Entrega ao solicitante'],
  ['atividade', 'Atividade recente da empresa'],
  ['processamento', 'Resultado do último processamento'],
] as const
type Dimensao = (typeof dimensoesMonitoramento)[number][0] | (typeof dimensoesHistorico)[number][0]
type Carimbo = { observado_em: string; expira_em: string }
type Sinal = Carimbo & { estado: 'ok' | 'falha'; motivo?: string }
type Janela = Carimbo & { valor: number; inicio: string; fim: string }
export type MonitoramentoCentral = Partial<Record<Dimensao, Sinal>> & {
  versao?: Carimbo & { valor: string }
  versao_assistente?: Carimbo & { valor: string }
  downtime?: Janela
  reconexoes?: Janela
}

const limiteEmMs = 10 * 60_000
const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/
function lerData(valor: unknown) {
  return typeof valor === 'string' && iso.test(valor) ? Date.parse(valor) : NaN
}

export function evidenciaAtual(sinal: Carimbo | undefined | null, agora: number, historico = false) {
  const observado = lerData(sinal?.observado_em)
  const expira = lerData(sinal?.expira_em)
  return Number.isFinite(observado) && Number.isFinite(expira) &&
    observado <= agora && agora < expira && agora - observado < (historico ? 24 * 60 * 60_000 : limiteEmMs)
}

export function sinalMonitoramento(sinal: Sinal | undefined, agora: number, historico = false) {
  if (!evidenciaAtual(sinal, agora, historico)) return 'desconhecido'
  return sinal?.estado === 'ok' || sinal?.estado === 'falha' ? sinal.estado : 'desconhecido'
}

export function versaoMonitoramento(sinal: MonitoramentoCentral['versao'], agora: number) {
  return evidenciaAtual(sinal, agora) && typeof sinal?.valor === 'string' &&
    /^[a-z0-9][a-z0-9._+ -]{0,63}$/i.test(sinal.valor) ? sinal : null
}

export function janelaMonitoramento(sinal: Janela | undefined, tipo: 'downtime' | 'reconexoes', agora: number) {
  if (!sinal || !evidenciaAtual(sinal, agora) || !Number.isSafeInteger(sinal.valor) || sinal.valor < 0) return null
  const inicio = lerData(sinal.inicio)
  const fim = lerData(sinal.fim)
  if (!Number.isFinite(inicio) || !Number.isFinite(fim) || inicio >= fim || fim > lerData(sinal.observado_em)) return null
  if (tipo === 'downtime' && sinal.valor > (fim - inicio) / 1000) return null
  return sinal
}

const motivosSeguro: Record<string, string> = {
  tempo_limite: 'Tempo limite atingido',
  indisponivel: 'Serviço indisponível',
  nao_autorizado: 'Solicitação não autorizada',
  rota_inesperada: 'Rota diferente da esperada',
  resposta_invalida: 'Resposta inválida do serviço',
  desconectado: 'Desconectado',

  sem_resposta: 'Sem resposta da integração',
  credencial_expirada: 'Autorização expirada',
  acesso_negado: 'Acesso negado',
  falha_rede: 'Falha de conectividade',
  sessao_desconectada: 'Sessão desconectada',
  erro_provedor: 'Falha informada pelo provedor',
  processo_parado: 'Processo parado',
  entrega_nao_confirmada: 'Sem confirmação de entrega',
  manutencao: 'Em manutenção',
}
export function motivoMonitoramento(sinal: Sinal | undefined, agora: number, historico = false) {
  const motivo = sinal?.motivo
  return sinalMonitoramento(sinal, agora, historico) === 'falha' && typeof motivo === 'string' &&
    Object.prototype.hasOwnProperty.call(motivosSeguro, motivo) ? motivosSeguro[motivo] : null
}
