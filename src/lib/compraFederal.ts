import { fetchComSessao, supabase } from './supabase'

export interface ResultadoItemFederal {
  fornecedor: string | null; cnpj: string | null; porte: string | null; quantidade: number | null
  valorUnitario: number | null; valorTotal: number | null; ordem: number | null; meEpp: boolean; desconto: number | null; situacao: string | null
  /** Só nos resultados cancelados. */
  motivoCancelamento?: string | null; cancelamento?: string | null
  uf?: string | null
}
export interface ItemCompraFederal {
  numero: number; descricao: string; resumo: string | null; tipo: string | null; quantidade: number | null; unidade: string | null
  valorEstimado: number | null; sigiloso: boolean; situacao: string | null; criterio: string | null; beneficio: string | null
  grupo: number | null; marca: string | null; resultados: ResultadoItemFederal[]
  numeroPortal?: number | null
  /** Resultados cancelados depois de informados (ex.: vencedora que caiu). Ausente em respostas antigas do cache. */
  cancelados?: ResultadoItemFederal[]
}
export interface CompraFederal {
  idCompra: string | null; controle: string | null; objeto: string | null; orgao: string | null; unidade: string | null
  uf: string | null; municipio: string | null; modalidade: string | null; numero: string | null; ano: number | null; srp: boolean | null
  modalidadeIdPncp?: number | null; modoDisputaIdPncp?: number | null
  situacao: string | null; valorEstimado: number | null; valorHomologado: number | null; abertura: string | null
  encerramento: string | null; publicacao: string | null; itens: ItemCompraFederal[]
}

/** Compra federal completa (itens, vencedores, marcas), consultada na hora nos dados abertos. */
export async function abrirCompra(idCompra: string, signal?: AbortSignal): Promise<CompraFederal> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver a compra.')
  const r = await fetch(`/api/compra?idCompra=${encodeURIComponent(idCompra)}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível abrir a compra agora.')
  return corpo as CompraFederal
}

/** Página pública de acompanhamento da compra no Compras.gov.br. */
export function linkCompraComprasGov(idCompra: string) {
  return `https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra?compra=${encodeURIComponent(idCompra)}`
}

export interface ContatoFornecedor {
  endereco: string | null; telefones: string[]; email: string | null
  razaoSocial: string | null; nomeFantasia: string | null; situacao: string | null; abertura: string | null
  porte: string | null; naturezaJuridica: string | null; atividadePrincipal: string | null
}

export async function consultarContatoFornecedor(cnpj: string, signal?: AbortSignal): Promise<ContatoFornecedor | null> {
  const r = await fetchComSessao(`/api/compra?so=contato&cnpj=${encodeURIComponent(cnpj)}`, { signal })
  const corpo = await r.json().catch(() => null)
  if (!r.ok) throw new Error(corpo?.error ?? 'Não foi possível consultar o contato agora.')
  return corpo?.contato ?? null
}

/** Número de controle do PNCP de uma compra federal (para abrir a página do edital). */
export async function controleDaCompra(idCompra: string, signal?: AbortSignal): Promise<string> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta.')
  const r = await fetch(`/api/compra?so=controle&idCompra=${encodeURIComponent(idCompra)}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const corpo = await r.json().catch(() => null)
  if (!r.ok || !corpo?.controle) throw new Error(corpo?.error ?? 'Não foi possível abrir o edital desta compra.')
  return corpo.controle as string
}


/** Identificação oficial quando a URL de origem não inclui o parâmetro compra. */
export async function idCompraPorControle(controle: string, signal?: AbortSignal): Promise<string | null> {
  const r = await fetchComSessao(`/api/compra?so=id-por-controle&controle=${encodeURIComponent(controle)}`, { signal })
  const corpo = await r.json().catch(() => null)
  if (!r.ok || !corpo || !Object.prototype.hasOwnProperty.call(corpo, 'idCompra')) throw new Error(corpo?.error ?? 'Não foi possível identificar a compra agora.')
  return typeof corpo.idCompra === 'string' && /^\d{17}$/.test(corpo.idCompra) ? corpo.idCompra : null
}
