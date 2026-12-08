import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import type { Contrato, Empenho, Entrega, Fatura } from '@/types/db'

const pagina = 500, lote = 120
const escopo = (tabela: string, org: string) => supabase.from(tabela).select('*').eq('org_id', org)
type Consulta = ReturnType<typeof escopo>

async function ler<T extends { id: string }>(consulta: () => Consulta, signal: AbortSignal): Promise<T[]> {
  const todos: T[] = []
  let cursor = ''
  for (;;) {
    signal.throwIfAborted()
    const q = consulta().order('id', { ascending: true }).limit(pagina)
    const { data, error } = await (cursor ? q.gt('id', cursor) : q).abortSignal(signal)
    if (error) throw error
    const atual = (data ?? []) as T[]
    if (!atual.length) return todos
    const proximo = atual[atual.length - 1].id
    if (!proximo || proximo === cursor) throw new Error('A consulta não conseguiu carregar todos os registros.')
    todos.push(...atual)
    cursor = proximo
    // A própria API pode limitar a página em menos que o solicitado; só termina quando não há mais linhas.
  }
}

async function lerLotes<T extends { id: string }>(ids: string[], consulta: (ids: string[]) => Consulta, signal: AbortSignal) {
  const dados: T[] = []
  for (let i = 0; i < ids.length; i += lote) {
    const parte = ids.slice(i, i + lote)
    dados.push(...await ler<T>(() => consulta(parte), signal))
  }
  return dados
}

export function useContratosDoFluxo() {
  const { org, empresa } = useOrg()
  return useQuery({
    queryKey: ['contratos', org?.id, empresa?.id ?? 'todas', 'fluxo'],
    enabled: !!org,
    queryFn: async ({ signal }) => {
      const registros = await ler<Contrato>(() => {
        const q = escopo('contratos', org!.id)
        return empresa ? q.eq('empresa_id', empresa.id) : q
      }, signal)
      return registros.sort((a, b) => (a.fim_vigencia ?? '9999').localeCompare(b.fim_vigencia ?? '9999'))
    },
  })
}

const idsOrdenados = (ids: string[]) => [...new Set(ids)].sort()

export function useEmpenhosDoFluxo(contratos: Contrato[]) {
  const { org } = useOrg()
  const ids = idsOrdenados(contratos.map(c => c.id))
  return useQuery({
    queryKey: ['empenhos', org?.id, 'fluxo', ids],
    enabled: !!org && ids.length > 0,
    queryFn: async ({ signal }) => {
      const registros = await lerLotes<Empenho>(ids, lote => escopo('empenhos', org!.id).in('contrato_id', lote), signal)
      return registros.sort((a, b) => (b.data_emissao ?? '').localeCompare(a.data_emissao ?? ''))
    },
  })
}

export function useDadosDoFluxo(contratos: Contrato[]) {
  const { org } = useOrg()
  const ids = idsOrdenados(contratos.map(c => c.id))
  const empenhos = useEmpenhosDoFluxo(contratos)
  const idsEmpenhos = idsOrdenados((empenhos.data ?? []).map(e => e.id))
  const faturas = useQuery({
    queryKey: ['faturas', org?.id, 'fluxo', ids, idsEmpenhos],
    enabled: !!org && ids.length > 0 && empenhos.isSuccess,
    queryFn: async ({ signal }) => {
      const [diretas, indiretas] = await Promise.all([
        lerLotes<Fatura>(ids, lote => escopo('faturas', org!.id).in('contrato_id', lote), signal),
        lerLotes<Fatura>(idsEmpenhos, lote => escopo('faturas', org!.id).is('contrato_id', null).in('empenho_id', lote), signal),
      ])
      return [...diretas, ...indiretas].sort((a, b) => (b.data_emissao ?? '').localeCompare(a.data_emissao ?? ''))
    },
  })
  const entregas = useQuery({
    queryKey: ['entregas', org?.id, 'fluxo', idsEmpenhos],
    enabled: !!org && idsEmpenhos.length > 0,
    queryFn: async ({ signal }) => {
      const registros = await lerLotes<Entrega>(idsEmpenhos, lote => escopo('entregas', org!.id).in('empenho_id', lote), signal)
      return registros.sort((a, b) => (b.data_entrega ?? '').localeCompare(a.data_entrega ?? ''))
    },
  })
  return {
    empenhos, faturas, entregas,
    carregando: empenhos.isLoading || faturas.isLoading || entregas.isLoading,
    atualizando: empenhos.isFetching || faturas.isFetching || entregas.isFetching,
    falhou: empenhos.isError || faturas.isError || entregas.isError,
    tentarNovamente: () => Promise.all([
      ids.length && empenhos.refetch(),
      ids.length && empenhos.isSuccess && faturas.refetch(),
      idsEmpenhos.length && entregas.refetch(),
    ]),
  }
}
