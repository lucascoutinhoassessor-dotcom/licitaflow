import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { consultarComLimite } from '@/lib/conexao'
import { pagamentoAPI } from '@/lib/pagamentos'

export interface FonteResumo { nome: string; ultima_coleta: string | null; registros: number; erro: string | null }
/** Um mercado especializado do catálogo, com o acesso desta organização. */
export interface Modulo {
  id: string; nome: string; descricao: string; acesso: boolean; venda_ativa: boolean; incluso: boolean; editais?: boolean
  preco_centavos: number | null; dias: number
  /** Liberação igual à aba Funcionalidades: em_breve aparece sem abrir nem vender. */
  estado?: 'liberado' | 'teste' | 'em_breve' | 'oculto'
  fontes: FonteResumo[]
}
export interface Anuncio {
  chave: string; fonte: string; titulo: string; descricao: string; uf: string | null; cidade: string | null
  valor: number | null; url: string; modalidade: string | null; data_fonte: string | null; coletado_em: string
  tipo?: string | null; avaliacao?: number | null; desconto?: number | null; financiamento?: number | null
}

/** Mercado pronto para uso somente quando sua própria fonte possui anúncios. */
export const mercadoPronto = (m: Pick<Modulo, 'editais' | 'fontes'>) => resumoFontes(m.fontes).pronto

/** Nome da plataforma de origem a partir do nome da fonte ("CAIXA · SP" → Caixa Econômica Federal). */
export function provedor(nomeFonte: string) {
  return /^caixa/i.test(nomeFonte) ? 'Caixa Econômica Federal' : /^receita-federal/i.test(nomeFonte) ? 'Receita Federal' : nomeFonte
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
    retry: 1,
    queryFn: async ({ signal }) => {
      const { data, error } = await consultarComLimite(limite => supabase.rpc('mercados_catalogo', { p_org: org! }).abortSignal(limite), signal)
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
export const ORDENS = [['recentes', 'Mais recentes'], ['maior_desconto', 'Maior desconto'], ['menor_preco', 'Menor preço'], ['maior_preco', 'Maior preço']] as const
/** Atalhos de faixa de preço: [mínimo, máximo, rótulo]. */
export const FAIXAS_PRECO = [['', '50000', 'Até 50 mil'], ['50000', '150000', '50 a 150 mil'], ['150000', '400000', '150 a 400 mil'], ['400000', '1000000', '400 mil a 1 mi'], ['1000000', '', 'Acima de 1 mi']] as const

/** Leitura rápida do desconto sobre a avaliação (como o "compensa?" das vitrines de leilão). */
export function seloDesconto(desconto: number | null | undefined): { rotulo: string; cor: string } | null {
  if (desconto == null || desconto < 20) return null
  if (desconto >= 50) return { rotulo: 'Desconto excelente', cor: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' }
  if (desconto >= 35) return { rotulo: 'Ótimo desconto', cor: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' }
  return { rotulo: 'Bom desconto', cor: 'bg-lime-500/10 text-lime-700 dark:text-lime-300' }
}

/** Arquivo nacional oficial da CAIXA (o master baixa no navegador; a CAIXA recusa servidores de nuvem). */
export const URL_LISTA_CAIXA = 'https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_geral.csv'
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ')

/**
 * Separa a lista nacional da CAIXA em uma lista por estado, cada uma com o cabeçalho original (data de geração e
 * nomes das colunas), no mesmo formato das listas estaduais que o servidor já sabe ler.
 */
export function separarListaCaixa(texto: string): { uf: string; texto: string; linhas: number }[] {
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n')
  const fimCabecalho = linhas.findIndex((l) => /Link de acesso/i.test(l))
  if (fimCabecalho < 0 || !/Data de gera/i.test(linhas.slice(0, fimCabecalho + 1).join('\n'))) throw new Error('Este arquivo não é a lista de imóveis da CAIXA.')
  const cabecalho = linhas.slice(0, fimCabecalho + 1).join('\n')
  const grupos = new Map<string, string[]>()
  let atual: string[] | null = null
  for (const l of linhas.slice(fimCabecalho + 1)) {
    const uf = (l.split(';')[1] ?? '').trim()
    if (/^\s*\d{8,18}\s*;/.test(l) && UFS.includes(uf)) {
      atual = grupos.get(uf) ?? []
      grupos.set(uf, atual)
      atual.push(l)
    } else if (atual && l.trim()) atual[atual.length - 1] += '\n' + l // descrição com quebra de linha entre aspas
  }
  if (!grupos.size) throw new Error('Nenhum imóvel encontrado no arquivo.')
  return [...grupos].sort(([a], [b]) => a.localeCompare(b)).map(([uf, ls]) => ({ uf, texto: `${cabecalho}\n${ls.join('\n')}\n`, linhas: ls.length }))
}
