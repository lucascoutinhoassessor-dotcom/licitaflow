import { supabase } from './supabase'

export interface ResultadoItem {
  idCompra: string | null; marca?: string | null; descricao?: string; tipo?: 'M'|'S'|null
  controle: string; item: number; data: string | null; uf: string | null; orgaoCnpj: string | null
  quantidade: number | null; valorUnitario: number | null; valorTotal: number | null; meEpp: boolean | null
}
export interface Sancao { cadastro: string; tipo: string | null; orgao: string | null; inicio: string | null; fim: string | null }
export interface HomologacaoEmpresa {
  controle: string; numero: string | null; data: string; valor: number | null; modalidade?: number | null
  itens: { item: number; data: string; valor: number | null }[]
}
export interface AnaliseEmpresa {
  cnpj: string; de: string; ate: string; incompleto: boolean; nome: string | null; porte: string | null
  itensVencidos: number; editaisVencidos: number; valorHomologado: number; itensComBeneficioMeEpp: number | null
  coberturaBeneficioMeEpp?: { conhecidos: number; total: number }
  escopoModalidades?: { liberadas: number[]; restrito: boolean; parcial: boolean }
  porUf: { uf: string; valor: number }[]; principaisOrgaos: { cnpj: string; itens: number; valor: number }[]
  ultimos: ResultadoItem[]; sancoes: Sancao[] | null; sancoesDisponiveis: boolean
  porMes: { mes: string; itens: number; valor: number }[]
  fortes: { nome: string; itens: number; valor: number; tipo?: 'M'|'S'|null }[]
  servicos?: { nome: string; n: number; valor: number }[]
  coberturaPerfil?: { itensVencidos:number; comprasVencidas?:number; comprasConsultadas:number; itensDetalhados:number; itensComMarca:number; itensServico:number; listasLimitadas?:boolean; limiteGrupos?:number; incompleto:boolean }
  marcas: { marca: string; n: number }[]
  compras?: string[]
  homologacoes?: HomologacaoEmpresa[]
}

/** Itens vencidos e sanções de uma empresa, consultados na hora nas fontes oficiais. */
export async function analisarEmpresa(org: string, cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<AnaliseEmpresa> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver a análise.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, perfil:'itens-v2' })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, cache: 'no-store' })
  const corpo = await r.json().catch(() => null)
  // resposta sem os números (servidor antigo ou falha no meio) vira erro com "Tentar novamente", não tela quebrada
  if (!r.ok || typeof corpo?.itensVencidos !== 'number' || !Array.isArray(corpo?.escopoModalidades?.liberadas)) throw new Error(corpo?.error ?? 'Não foi possível montar a análise agora.')
  return corpo as AnaliseEmpresa
}

export interface ModalidadesHomologacoes {
  pagina: number; totalPaginas: number; incompleto: boolean
  data: { controle: string; modalidade: number | null }[]
}
export async function consultarModalidadesEmpresa(org: string, cnpj: string, de: string, ate: string, pagina: number, signal?: AbortSignal): Promise<ModalidadesHomologacoes> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver as modalidades.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, perfil: 'modalidades-v1', pagina: String(pagina) })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, cache: 'no-store' })
  const corpo = await r.json().catch(() => null)
  if (!r.ok || !Array.isArray(corpo?.data) || corpo.pagina !== pagina || !Number.isInteger(corpo.totalPaginas)) {
    throw new Error(corpo?.error ?? 'Não foi possível consultar as modalidades.')
  }
  return corpo
}

/** Converte o número de controle do PNCP (CNPJ-1-SEQ/ANO) no endereço da página do edital. */
export function rotaPorControle(controle: string) {
  const m = /^(\d{14})-\d+-0*(\d+)\/(\d{4})$/.exec(controle)
  return m ? `/app/oportunidades/${m[1]}/${m[3]}/${m[2]}` : null
}

/** Aceita o identificador da compra ou o endereço oficial de acompanhamento. Não abre a URL informada. */
export function idCompraParaAta(entrada: string) {
  const valor = entrada.trim()
  if (/^\d{17}$/.test(valor)) return valor
  try {
    const url = new URL(valor)
    if (url.origin !== 'https://cnetmobile.estaleiro.serpro.gov.br' || !/^\/comprasnet-web\/public\/compras\/acompanhamento-compra(?:\/item\/\d+)?\/?$/.test(url.pathname)) return null
    const compra = url.searchParams.get('compra')
    return compra && /^\d{17}$/.test(compra) ? compra : null
  } catch {
    return null
  }
}


export interface ResumoBuscaHomologacoes {
  cnpj: string; de: string; ate: string; uf: string; incompleto: boolean
  escopoModalidades?: {liberadas:number[];restrito:boolean;parcial:boolean}
  compras: number; itens: number; itensComValor: number; valor: number | null
}

export async function resumirHomologacoesBusca(org: string, cnpj: string, de: string, ate: string, uf: string, signal?: AbortSignal): Promise<ResumoBuscaHomologacoes> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver o resumo.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, uf, perfil:'busca-homologacoes-v1' })
  const r = await fetch(`/api/resultados?${qs}`, {headers:{Authorization:`Bearer ${data.session.access_token}`},signal,cache:'no-store'})
  const b = await r.json().catch(() => null)
  if (!r.ok || b?.cnpj!==cnpj || b.de!==de || b.ate!==ate || b.uf!==uf || typeof b.incompleto!=='boolean' ||
      ![b.compras,b.itens,b.itensComValor].every(n=>Number.isSafeInteger(n)&&n>=0) ||
      b.compras>b.itens || b.itensComValor>b.itens || !(b.valor===null || typeof b.valor==='number'&&Number.isFinite(b.valor)&&b.valor>0)) {
    throw new Error(b?.error ?? 'Não foi possível consultar as homologações neste momento.')
  }
  return b as ResumoBuscaHomologacoes
}

export interface ContratoPncpEmpresa {
  controle: string; titulo: string; objeto: string; orgao: string | null; municipio: string | null; uf: string | null
  modalidade: string | null; data: string; valor: number | null; url: string | null
}
export interface ContratosPncpEmpresa {
  cnpj: string; de: string; ate: string; incompleto: boolean
  contratos: number; valor: number; semValor: number
  porUf: { uf: string; contratos: number; valor: number }[]
  orgaos: { nome: string | null; uf: string | null; contratos: number; valor: number }[]
  porMes: { mes: string; contratos: number; valor: number }[]
  lista: ContratoPncpEmpresa[]
}

/** Contratos que os órgãos publicaram no PNCP com este CNPJ como fornecedor (cobre prefeituras de outras plataformas). */
export async function contratosPncpEmpresa(org: string, cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<ContratosPncpEmpresa> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver os contratos.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, perfil: 'contratos-pncp-v1' })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal, cache: 'no-store' })
  const b = await r.json().catch(() => null)
  if (!r.ok || b?.cnpj !== cnpj || !Number.isSafeInteger(b?.contratos) || !Array.isArray(b?.lista) || !Array.isArray(b?.orgaos) || !Array.isArray(b?.porUf)) {
    throw new Error(b?.error ?? 'Não foi possível consultar os contratos no PNCP agora.')
  }
  return b as ContratosPncpEmpresa
}

/** Vitórias da empresa na base própria (resultados do PNCP coletados todo dia desde jan/2024). */
export interface HistoricoVitorias {
  cnpj: string; de: string; ate: string; cobertura: { de: string; ate: string }; nome: string | null; porte: string | null
  itens: number; valor: number; compras: number; orgaos: number
  porMes: { mes: string; itens: number; valor: number; compras: number }[]
  porUf: { uf: string; itens: number; valor: number; compras: number }[]
  principaisOrgaos: { cnpj: string; itens: number; valor: number; compras: number }[]
  modalidades: { modalidade: string; itens: number; valor: number; compras: number }[]
  descartadas: { compras: number; itens: number }; foraDoEscopo: number
  escopoModalidades: { liberadas: number[]; restrito: boolean }
}
export async function historicoVitoriasEmpresa(org: string, cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<HistoricoVitorias> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta.')
  const qs = new URLSearchParams({ org, cnpj, de, ate, perfil: 'historico-vitorias-v1' })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const j = await r.json().catch(() => null)
  if (!r.ok || !Array.isArray(j?.porMes)) throw new Error(j?.error ?? 'Histórico de vitórias indisponível agora.')
  return j as HistoricoVitorias
}

/**
 * Usa a base própria nos totais quando ela cobre o período inteiro e a consulta ao vivo veio cortada (empresa grande) ou
 * achou menos. A consulta ao vivo continua valendo para os itens, marcas e pontos fortes.
 */
export function usarHistoricoNosTotais(a: Pick<AnaliseEmpresa, 'incompleto' | 'itensVencidos'>, h: HistoricoVitorias | undefined, de: string): boolean {
  if (!h || de < h.cobertura.de || !h.itens) return false
  return a.incompleto || h.itens > a.itensVencidos
}
