import { supabase } from './supabase'

export const RECURSO_CONTRATACOES_FUTURAS = 'recurso-contratacoes-futuras'
export const ESFERAS_PCA = { F: 'Federal', E: 'Estadual', M: 'Municipal', D: 'Distrital', NI: 'Esfera não informada' } as const

export interface FiltrosPca { cnpjs: string; ano: string; termo: string; esfera: string; uf?: string }
type EsferaPca = 'F' | 'E' | 'M' | 'D'
export interface ItemPca {
  descricaoDoGrupo?: boolean
  id: string; cnpj: string; orgao: string; esfera: EsferaPca | null; unidade: string | null; uf?: string | null
  numero: number; plano: number; ano: number; descricao: string; categoria: string | null; classificacao: string | null; grupo: string | null
  dataDesejada: string | null; quantidade: number | null; medida: string | null; valorEstimado: number | null; codigoItem: string | null; url: string
}
interface CoberturaPca {
  cnpj: string; nome: string | null; esfera: EsferaPca | null; url: string
  estado: 'consultado' | 'parcial' | 'indisponivel' | 'sem_plano_retornado'; planosEncontrados: number | null; planosConsultados: number | null; itensLidos: number | null
}
interface FaixaPca { id: string; itens: number }
export interface ResultadoPca {
  ano: number; desde: string; fonte: 'PNCP/PCA'; amostra: true; cobertura: CoberturaPca[]
  totalNoRecorte: number | null; itensSemData: number | null; porMes: FaixaPca[]; porEsfera: FaixaPca[]
  porOrgao: (FaixaPca & { nome: string })[]; itens: ItemPca[]; itensLimitados: boolean
}
export async function pesquisarPca(org: string, filtros: FiltrosPca, signal?: AbortSignal): Promise<ResultadoPca> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para pesquisar planos de contratação.')
  const query = new URLSearchParams({ acao: 'pca', org, ...filtros })
  const resposta = await fetch(`/api/mercado?${query}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const corpo = await resposta.json().catch(() => null)
  if (!resposta.ok || !Array.isArray(corpo?.cobertura) || !Array.isArray(corpo?.itens)) throw new Error(corpo?.error || 'Não foi possível consultar os planos agora.')
  return corpo as ResultadoPca
}

export const UFS_PCA = {
  AC:'Acre', AL:'Alagoas', AP:'Amapá', AM:'Amazonas', BA:'Bahia', CE:'Ceará', DF:'Distrito Federal',
  ES:'Espírito Santo', GO:'Goiás', MA:'Maranhão', MT:'Mato Grosso', MS:'Mato Grosso do Sul', MG:'Minas Gerais',
  PA:'Pará', PB:'Paraíba', PR:'Paraná', PE:'Pernambuco', PI:'Piauí', RJ:'Rio de Janeiro', RN:'Rio Grande do Norte',
  RS:'Rio Grande do Sul', RO:'Rondônia', RR:'Roraima', SC:'Santa Catarina', SP:'São Paulo', SE:'Sergipe', TO:'Tocantins',
} as const
export interface FiltrosPcaProduto {
  ano: string; termo: string; uf: string; esfera: string; nomeOrgao: string; pagina: string; categoria: string; orgaoSelecionado?: string
}
export interface ResumoItensPcaOrgao {
  semData: number; comValor: number; valorEstimado: number | null
  porMes: FaixaPca[]; porCategoria: (FaixaPca & { nome: string })[]
}
export interface OrgaoPcaProduto {
  cnpj: string; nome: string; ufs: string[]; esferas: string[]; referencias: string[]
  estadoOrgao?: 'consultado' | 'parcial' | 'indisponivel' | 'sem_plano_retornado'; planosConsultados?: number | null
  encontrados: number; itens: ItemPca[]; itensLimitados: boolean; resumo?: ResumoItensPcaOrgao
}
export interface ResultadoPcaProduto {
  ano: number; desde: string; estado: 'parcial' | 'indisponivel'; dataColeta: string | null
  panorama?: ResumoItensPcaOrgao & { itens: number; orgaos: number; porUf: { id: string; itens: number }[]; semUf: number }
  facetas?: { ufs: { id: string; orgaos: number }[]; esferas: { id: string; orgaos: number }[] }
  fonteEscopo?: 'comprasgov-categoria-confirmada'; categoria?: string; codigoItemExato?: string; orgaos: OrgaoPcaProduto[]; pagina: number; totalPaginas: number | null
}
export async function pesquisarPcaProduto(org: string, filtros: FiltrosPcaProduto, signal?: AbortSignal): Promise<ResultadoPcaProduto> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para pesquisar planos de contratação.')
  const query = new URLSearchParams({ acao:'pca', modo:'produto', org, ...filtros })
  const resposta = await fetch(`/api/mercado?${query}`, {headers:{Authorization:`Bearer ${data.session.access_token}`}, signal})
  const corpo = await resposta.json().catch(() => null)
  if (!resposta.ok || !['parcial','indisponivel'].includes(corpo?.estado) || !Array.isArray(corpo?.orgaos)) {
    throw new Error(corpo?.error || 'Não foi possível consultar os planos agora.')
  }
  return corpo as ResultadoPcaProduto
}

export const CATEGORIAS_PCA_PILOTO = [
  {id:'M7510',nome:'Artigos para escritório',tipo:'Material',codigo:'7510',aliases:'material de escritorio papelaria'},
  {id:'M9310A4',nome:'Papel sulfite A4',tipo:'Material',codigo:'461819',aliases:'papel a4 sulfite a4 papel sulfite'},
  {id:'S931',nome:'Serviços de saúde humana',tipo:'Serviço',codigo:'931',aliases:'saude atendimento medico'},
] as const
export function sugerirCategoriasPca(entrada: string) {
  const achatar=(v:string)=>v.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
  const termo=achatar(entrada)
  if(termo.length<2) return []
  return CATEGORIAS_PCA_PILOTO.filter(c => achatar([c.nome,c.tipo,c.codigo,c.aliases].join(' ')).includes(termo))
}

export function codigoPcaProdutoExato(termo: string) {
  const limpo=termo.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' ')
  return /^(?:papel(?: sulfite)? a4|papel sulfite tamanho a4|sulfite a4|461819)$/.test(limpo) ? 'M9310A4' : ''
}

export interface SugestaoOrgaoPca { cnpj: string; nome: string; esfera: string | null; matriz: boolean }
interface DiretorioOrgaosPca { estado: 'consultado' | 'indisponivel'; parcial: boolean; orgaos: SugestaoOrgaoPca[] }
export async function sugerirOrgaosPca(org: string, nomeOrgao: string, esfera: string, signal?: AbortSignal): Promise<DiretorioOrgaosPca> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para buscar órgãos públicos.')
  const query = new URLSearchParams({ acao:'pca', modo:'orgaos', org, nomeOrgao, esfera })
  const resposta = await fetch(`/api/mercado?${query}`, {headers:{Authorization:`Bearer ${data.session.access_token}`}, signal})
  const corpo = await resposta.json().catch(() => null)
  if (!resposta.ok || !Array.isArray(corpo?.orgaos)) throw new Error(corpo?.error || 'Não foi possível buscar órgãos agora.')
  return corpo as DiretorioOrgaosPca
}
