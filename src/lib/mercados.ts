import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { pagamentoAPI } from '@/lib/pagamentos'

export interface FonteResumo { nome: string; ultima_coleta: string | null; registros: number; erro: string | null }
/** Um mercado especializado do catálogo, com o acesso desta organização. */
export interface Modulo {
  id: string; nome: string; descricao: string; acesso: boolean; venda_ativa: boolean; incluso: boolean
  preco_centavos: number | null; dias: number
  fontes: FonteResumo[]
}
export interface Anuncio {
  chave: string; fonte: string; titulo: string; descricao: string; uf: string | null; cidade: string | null
  valor: number | null; url: string; modalidade: string | null; data_fonte: string | null; coletado_em: string
  tipo?: string | null; avaliacao?: number | null; desconto?: number | null; financiamento?: number | null
}

/** Veículos fica dentro de Oportunidades (incluso no plano de licitações); os demais moram na área /mercados. */
export const MERCADO_DAS_LICITACOES = 'veiculos'

/** Nome da plataforma de origem a partir do nome da fonte ("CAIXA · SP" → Caixa Econômica Federal). */
export function provedor(nomeFonte: string) {
  return /^caixa/i.test(nomeFonte) ? 'Caixa Econômica Federal' : nomeFonte
}

/** Resumo das fontes de um mercado: plataformas, anúncios e data da última atualização bem-sucedida. */
export function resumoFontes(fontes: FonteResumo[]) {
  const provedores = [...new Set(fontes.map((f) => provedor(f.nome)))]
  const anuncios = fontes.reduce((n, f) => n + (f.registros || 0), 0)
  const datas = fontes.map((f) => f.ultima_coleta).filter((d): d is string => !!d).sort()
  const comErro = fontes.filter((f) => f.erro).length
  return { provedores, anuncios, atualizado: datas.at(-1) ?? null, comErro, pronto: anuncios > 0 }
}

export function useCatalogoMercados(org: string | undefined) {
  return useQuery({
    queryKey: ['mercados-catalogo', org],
    enabled: !!org,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('mercados_catalogo', { p_org: org! })
      if (error) throw error
      return (data ?? []) as Modulo[]
    },
  })
}

/** Gera a cobrança avulsa do módulo e leva ao pagamento do Asaas. */
export async function contratarMercado(org: string, modulo: string) {
  const r = await pagamentoAPI({ acao: 'comprar_modulo', org, modulo })
  if (!r.url?.startsWith('https://')) throw new Error('Link de pagamento indisponível')
  window.location.assign(r.url)
}

export const rotaMercado = (id: string) => `/mercados/${id}`

export const TIPOS_VENDA = [['', 'Todas as formas de venda'], ['venda', 'Venda direta / online'], ['leilao', 'Leilão'], ['licitacao', 'Licitação aberta']] as const
export const TIPOS_IMOVEL = ['Apartamento', 'Casa', 'Terreno', 'Comercial', 'Prédio', 'Galpão', 'Loja', 'Sala', 'Gleba']
export const ORDENS = [['recentes', 'Mais recentes'], ['menor_preco', 'Menor preço'], ['maior_desconto', 'Maior desconto']] as const
