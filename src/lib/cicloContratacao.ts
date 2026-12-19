import { dataPncp } from './pncp'

/**
 * Ciclo de vida da contratação: uma única leitura da situação, compartilhada pela página da oportunidade, pela página
 * da compra (Histórico de Preços) e pelo pedido de propostas ao app/extensão. Nenhum componente deve deduzir a fase
 * da compra sozinho a partir de uma data: a data de abertura no PNCP é o INÍCIO do recebimento de propostas, não a
 * sessão. Ordem de evidência: situação oficial da compra > situação/resultados dos itens > datas (horário de Brasília).
 */
export type FaseContratacao =
  /** Publicada, recebimento de propostas ainda não começou. */
  | 'futura'
  /** Recebendo propostas: nada de concorrentes é público ainda. */
  | 'recebendo-propostas'
  /** Propostas encerradas e sem resultado publicado: sessão/julgamento/habilitação. */
  | 'em-andamento'
  /** Há resultado publicado (adjudicação/homologação em ao menos um item). */
  | 'com-resultado'
  | 'suspensa'
  /** Revogada, anulada ou cancelada. */
  | 'cancelada'
  /** Todos os itens desertos ou fracassados (ou mistura dos dois com cancelados). */
  | 'deserta'
  | 'fracassada'
  /** Dados insuficientes ou contraditórios: não se presume a fase. */
  | 'nao-confirmada'

export interface EntradaCiclo {
  /** PNCP: 1 Divulgada, 2 Revogada, 3 Anulada, 4 Suspensa. */
  situacaoId?: number | null
  /** Nome da situação da compra (PNCP ou Compras.gov.br). */
  situacaoNome?: string | null
  /** Início do recebimento de propostas (PNCP manda em horário de Brasília sem fuso). */
  abertura?: string | null
  /** Fim do recebimento de propostas = sessão pública. */
  encerramento?: string | null
  /** PNCP: existe resultado publicado na compra. */
  existeResultado?: boolean | null
  itens?: { situacao?: string | null; temResultado?: boolean | null }[] | null
  agora?: Date
}

export interface CicloContratacao {
  fase: FaseContratacao
  rotulo: string
  /** Prazo de propostas já passou (com data confirmada). */
  propostasEncerradas: boolean
  /** Concorrentes, classificação e propostas podem já ser públicos: mostrar as seções de concorrentes. */
  concorrentesPublicos: boolean
  /** Faz sentido pedir ao app/extensão que traga as propostas do Compras.gov.br. */
  permiteCapturaPropostas: boolean
  /** Ainda dá para participar (cotação, proposta). */
  aceitaPropostas: boolean
  /** Texto discreto para quando os concorrentes ainda não são públicos. */
  aviso: string | null
  /** Fontes ou campos que se contradizem (mostrado como observação, nunca como fato). */
  divergencia: string | null
}

const sem = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

type Termo = 'cancelada' | 'suspensa' | 'deserta' | 'fracassada' | 'homologada' | 'andamento' | null
function termoSituacao(nome: string | null | undefined): Termo {
  const t = sem(nome)
  if (!t) return null
  if (/revogad|anulad|cancelad/.test(t)) return 'cancelada'
  if (/suspens/.test(t)) return 'suspensa'
  if (/desert/.test(t)) return 'deserta'
  if (/fracassad/.test(t)) return 'fracassada'
  if (/homologad|adjudicad|encerrad|conclu/.test(t)) return 'homologada'
  if (/andamento|divulgad|publicad|aberta|vigente/.test(t)) return 'andamento'
  return null
}

const ROTULO: Record<FaseContratacao, string> = {
  futura: 'Propostas a partir da abertura',
  'recebendo-propostas': 'Recebendo propostas',
  'em-andamento': 'Em andamento',
  'com-resultado': 'Resultado publicado',
  suspensa: 'Suspensa',
  cancelada: 'Revogada, anulada ou cancelada',
  deserta: 'Deserta',
  fracassada: 'Fracassada',
  'nao-confirmada': 'Situação não confirmada',
}

export const AVISO_PROPOSTAS_FUTURAS = 'As propostas e a classificação dos participantes serão disponibilizadas conforme a divulgação oficial da contratação.'

function instante(s: string | null | undefined) {
  const iso = dataPncp(s)
  return iso ? Date.parse(iso) : null
}

export function classificarContratacao(e: EntradaCiclo): CicloContratacao {
  const agora = (e.agora ?? new Date()).getTime()
  const abertura = instante(e.abertura)
  const encerramento = instante(e.encerramento)
  const itens = e.itens ?? []
  const termosItens = itens.map(i => termoSituacao(i.situacao))
  const algumResultado = !!e.existeResultado || itens.some(i => i.temResultado) || termosItens.includes('homologada')
  const situacaoCompra: Termo = e.situacaoId === 2 || e.situacaoId === 3 ? 'cancelada' : e.situacaoId === 4 ? 'suspensa' : termoSituacao(e.situacaoNome)
  const propostasEncerradas = encerramento != null && encerramento <= agora
  const prazoFuturo = encerramento != null && encerramento > agora
  let divergencia: string | null = null

  let fase: FaseContratacao
  if (situacaoCompra === 'cancelada') fase = 'cancelada'
  else if (situacaoCompra === 'suspensa') fase = 'suspensa'
  else if (algumResultado) {
    fase = 'com-resultado'
    if (prazoFuturo) divergencia = 'A fonte oficial informa resultado, mas o prazo de propostas ainda não terminou. Pode ter havido reabertura ou retificação.'
  } else if (itens.length && termosItens.every(t => t === 'cancelada' || t === 'deserta' || t === 'fracassada')) {
    fase = termosItens.every(t => t === 'cancelada') ? 'cancelada' : termosItens.includes('fracassada') ? 'fracassada' : 'deserta'
  } else if (situacaoCompra === 'deserta' || situacaoCompra === 'fracassada') fase = situacaoCompra
  else if (situacaoCompra === 'homologada' && !prazoFuturo) fase = 'com-resultado'
  else if (encerramento == null) fase = 'nao-confirmada'
  else if (prazoFuturo) {
    fase = abertura != null && abertura > agora ? 'futura' : 'recebendo-propostas'
    if (situacaoCompra === 'homologada') divergencia = 'A situação informada pela fonte não combina com o prazo de propostas em aberto.'
  } else fase = 'em-andamento'

  // Depois do prazo, propostas e classificação podem estar públicas no Compras.gov.br. Deserta: não houve propostas.
  const concorrentesPublicos = fase === 'em-andamento' || fase === 'com-resultado' || fase === 'fracassada' || fase === 'nao-confirmada'
    || ((fase === 'suspensa' || fase === 'cancelada') && propostasEncerradas)
  const permiteCapturaPropostas = propostasEncerradas && fase !== 'deserta' && fase !== 'nao-confirmada'
  const aceitaPropostas = fase === 'futura' || fase === 'recebendo-propostas'
  return {
    fase, rotulo: ROTULO[fase], propostasEncerradas, concorrentesPublicos, permiteCapturaPropostas, aceitaPropostas,
    aviso: aceitaPropostas ? AVISO_PROPOSTAS_FUTURAS : null,
    divergencia,
  }
}
