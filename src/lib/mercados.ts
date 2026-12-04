import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { pagamentoAPI } from '@/lib/pagamentos'

/** Um mercado especializado do catálogo, com o acesso desta organização. */
export interface Modulo {
  id: string; nome: string; descricao: string; acesso: boolean; venda_ativa: boolean; incluso: boolean
  preco_centavos: number | null; dias: number
  fontes: { nome: string; ultima_coleta: string | null; registros: number; erro: string | null }[]
}
export interface Anuncio {
  chave: string; fonte: string; titulo: string; descricao: string; uf: string | null; cidade: string | null
  valor: number | null; url: string; modalidade: string | null; data_fonte: string | null; coletado_em: string
}

/** Veículos fica dentro de Oportunidades (incluso no plano de licitações); os demais moram na área /mercados. */
export const MERCADO_DAS_LICITACOES = 'veiculos'

export function useCatalogoMercados(org: string | undefined) {
  return useQuery({
    queryKey: ['mercados-catalogo', org],
    enabled: !!org,
    refetchInterval: 30_000,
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
