import { supabase } from './supabase'

export interface ResultadoItem {
  idCompra: string | null; marca?: string | null; descricao?: string; tipo?: 'M'|'S'|null
  controle: string; item: number; data: string | null; uf: string | null; orgaoCnpj: string | null
  quantidade: number | null; valorUnitario: number | null; valorTotal: number | null; meEpp: boolean
}
export interface Sancao { cadastro: string; tipo: string | null; orgao: string | null; inicio: string | null; fim: string | null }
export interface AnaliseEmpresa {
  cnpj: string; de: string; ate: string; incompleto: boolean; nome: string | null; porte: string | null
  itensVencidos: number; editaisVencidos: number; valorHomologado: number; itensComBeneficioMeEpp: number
  porUf: { uf: string; valor: number }[]; principaisOrgaos: { cnpj: string; itens: number; valor: number }[]
  ultimos: ResultadoItem[]; sancoes: Sancao[] | null; sancoesDisponiveis: boolean
  porMes: { mes: string; itens: number; valor: number }[]
  fortes: { nome: string; itens: number; valor: number; tipo?: 'M'|'S'|null }[]
  servicos?: { nome: string; n: number; valor: number }[]
  coberturaPerfil?: { itensVencidos:number; comprasVencidas?:number; comprasConsultadas:number; itensDetalhados:number; itensComMarca:number; itensServico:number; listasLimitadas?:boolean; limiteGrupos?:number; incompleto:boolean }
  marcas: { marca: string; n: number }[]
  compras?: string[]
}

/** Itens vencidos e sanções de uma empresa, consultados na hora nas fontes oficiais. */
export async function analisarEmpresa(cnpj: string, de: string, ate: string, signal?: AbortSignal): Promise<AnaliseEmpresa> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error('Entre na sua conta para ver a análise.')
  const qs = new URLSearchParams({ cnpj, de, ate, perfil:'itens-v2' })
  const r = await fetch(`/api/resultados?${qs}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal })
  const corpo = await r.json().catch(() => null)
  // resposta sem os números (servidor antigo ou falha no meio) vira erro com "Tentar novamente", não tela quebrada
  if (!r.ok || typeof corpo?.itensVencidos !== 'number') throw new Error(corpo?.error ?? 'Não foi possível montar a análise agora.')
  return corpo as AnaliseEmpresa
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
