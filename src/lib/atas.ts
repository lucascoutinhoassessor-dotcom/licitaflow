import { fetchComSessao, supabase } from './supabase'

export type TipoOcorrencia = 'desclassificacao' | 'inabilitacao' | 'recusa' | 'sem_proposta'
export interface OcorrenciaAta {
  tipo: TipoOcorrencia; empresa: string | null; cnpj: string | null; itens: string | null
  data: string | null; motivo: string; documento: string; url: string | null; controle?: string | null
  idCompra?: string | null; numeroItem?: number | null; numeroItemPortal?: boolean
}
export interface DocumentoAta { titulo: string; url: string; lido: boolean; paginas?: number; ocorrencias?: number; aviso?: string }
export interface SituacaoAta { tipo: TipoOcorrencia; itens: string | null; motivo: string }
export interface ParticipanteAta { cnpj: string; nome: string | null; mencoes: number; documento: string; url: string; colocacao?: number | null; situacoes?: SituacaoAta[] }
/** Empresa de um item: lida no termo de julgamento enviado ou capturada no Compras.gov.br (fonte 'portal', com mais campos). */
export interface EmpresaItemAta {
  cnpj: string; nome: string | null; valor: number | null; situacao: 'classificada' | 'participou' | 'recusa' | 'desclassificacao' | 'inabilitacao'; motivo: string | null
  colocacao?: number | null; valorOfertado?: number | null; valorTotal?: number | null; valorInicial?: number | null; marca?: string | null; modelo?: string | null; quantidade?: number | null
  uf?: string | null; meEpp?: boolean; adjudicada?: boolean
}
/** Empresas de um item (ou grupo): do termo de julgamento enviado ou das propostas do Compras.gov.br (fonte 'portal'). */
export interface ItemAta { tipo: 'item' | 'grupo'; numero: number; fonte?: 'portal' | 'dados-abertos' | 'termo-comprasgov'; empresas: EmpresaItemAta[] }
/**
 * Propostas registradas no próprio Compras.gov.br: capturadas no portal pelo app/extensão ('portal', com marca e motivo)
 * ou vindas da base oficial de dados abertos ('dados-abertos', com a classificação oficial). Usam a numeração do portal.
 */
export const doComprasGov = (fonte?: ItemAta['fonte']) => fonte === 'portal' || fonte === 'dados-abertos'
/** Ordem de leitura das seções: portal (mais completo), dados abertos e, por fim, termos e atas lidos. */
export const pesoFonte = (fonte?: ItemAta['fonte']) => fonte === 'portal' ? 2 : fonte === 'dados-abertos' ? 1 : 0
export interface DecisaoDoTermo {
  tipo: 'item' | 'grupo'; numero: number; cnpj: string; nome: string
  situacao: 'desclassificacao' | 'inabilitacao' | 'recusa'; data: string | null; motivo: string | null
  documento: string; url: string | null
}
export interface AtasCompra { controle: string; documentos: DocumentoAta[]; ocorrencias: OcorrenciaAta[]; participantes?: ParticipanteAta[]; itens?: ItemAta[]; decisoes?: DecisaoDoTermo[] }
export interface AtaEnviada { hash: string; arquivo: string; created_at: string; resultado: Omit<AtasCompra, 'controle'> }
export type OcorrenciaEmpresa = Pick<OcorrenciaAta, 'tipo' | 'cnpj' | 'itens' | 'data' | 'motivo' | 'controle' | 'idCompra' | 'numeroItem' | 'numeroItemPortal'>
export interface AtasEmpresa {
  cnpj: string; ocorrencias: OcorrenciaEmpresa[]
  propostas?: number; marcas?: { marca: string; n: number }[]
  consultaParcial?: boolean
  cobertura?: { semAtaDeDecisao: boolean; arquivoNaoInterpretado: boolean; novaTentativaUtil: boolean }
  importadasIndisponiveis?: boolean; importadasIncompletas?: boolean; importadasParciais?: boolean
}

export const NOME_TIPO: Record<TipoOcorrencia, string> = { desclassificacao: 'Desclassificação', inabilitacao: 'Inabilitação', recusa: 'Proposta recusada', sem_proposta: 'Não enviou proposta' }

async function chamar<T>(qs: URLSearchParams, signal?: AbortSignal): Promise<T> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ler as atas.')
  // A ficha precisa refletir a ata recém-importada, mesmo quando o navegador já consultou este CNPJ.
  const r = await fetch(`/api/atas?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, ...(qs.has('cnpj') ? { cache: 'no-store' as const } : {}) })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível ler as atas agora.')
  return corpo as T
}

/** Lê as atas publicadas no PNCP de uma compra e separa desclassificações, inabilitações e motivos. */
export const atasDaCompra = (controle: string, signal?: AbortSignal) => chamar<AtasCompra>(new URLSearchParams({ controle }), signal)

/** Lê as atas das compras de uma empresa e devolve só o que fala dela. */
export const atasDaEmpresa = (cnpj: string, nome: string, controles: string[], signal?: AbortSignal) =>
  chamar<AtasEmpresa>(new URLSearchParams({ cnpj, nome, controles: controles.slice(0, 15).join(',') }), signal)

async function comLogin() {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta.')
  return { Authorization: `Bearer ${data.session.access_token}` }
}

/** Termos de julgamento / atas enviados pelos usuários para uma compra federal. */
export async function atasEnviadas(idCompra: string, signal?: AbortSignal): Promise<AtaEnviada[]> {
  const r = await fetch(`/api/atas?acao=enviadas&idCompra=${encodeURIComponent(idCompra)}`, { headers: await comLogin(), signal })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível buscar as atas enviadas.')
  return corpo.enviadas as AtaEnviada[]
}

export const MAX_ATA_ENVIO = 3 * 1024 * 1024

/** Envia o PDF baixado no portal da compra; o servidor lê e guarda a leitura para todos. */
export async function enviarAta(idCompra: string, controle: string | null, arquivo: File): Promise<AtaEnviada> {
  if (arquivo.size > MAX_ATA_ENVIO) throw new Error('Envie um PDF de até 3 MB.')
  const bytes = new Uint8Array(await arquivo.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  const r = await fetch(`/api/atas?acao=enviar&idCompra=${encodeURIComponent(idCompra)}`, {
    method: 'POST', headers: { ...(await comLogin()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ arquivo: arquivo.name, controle, pdf: btoa(bin) }),
  })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível ler o arquivo.')
  return corpo as AtaEnviada
}

/** Propostas capturadas pelo botão favorito no Compras.gov.br (formato curto do coletor). */
export interface PropostasColetadas { v: 1; idCompra: string; itens: { t: 'i' | 'g'; n: number; d?: string | null; p: unknown[] }[] }

/** Grava na compra as propostas capturadas; o servidor junta com as que já estavam guardadas. */
export async function enviarPropostas(dados: PropostasColetadas): Promise<AtaEnviada & { novos: number }> {
  const signal = AbortSignal.timeout(25_000)
  const r = await fetchComSessao(`/api/atas?acao=propostas&idCompra=${encodeURIComponent(dados.idCompra)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itens: dados.itens }), signal,
  }).catch(erro => {
    if (signal.aborted) throw new Error('O LicitaForce demorou para salvar as propostas. Tente novamente.')
    throw erro
  })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível gravar as propostas.')
  return corpo
}

/** Junta as atas do PNCP com as enviadas pelos usuários num só conjunto. */
export function juntarAtas(pncp: AtasCompra | undefined, enviadas: AtaEnviada[] = []): AtasCompra | undefined {
  if (!enviadas.length) return pncp
  const base: AtasCompra = pncp ?? { controle: '', documentos: [], ocorrencias: [], participantes: [] }
  return {
    ...base,
    documentos: [...base.documentos, ...enviadas.flatMap((e) => e.resultado.documentos ?? [])],
    ocorrencias: [...base.ocorrencias, ...enviadas.flatMap((e) => e.resultado.ocorrencias ?? [])],
    participantes: [...(base.participantes ?? []), ...enviadas.flatMap((e) => e.resultado.participantes ?? [])],
    itens: [...(base.itens ?? []), ...enviadas.flatMap((e) => e.resultado.itens ?? [])],
    decisoes: [...(base.decisoes ?? []), ...enviadas.flatMap((e) => e.resultado.decisoes ?? [])],
  }
}
