import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { GRUPOS_NAV, IA, NAV_CONTA, comAtalhosOportunidades } from '@/lib/navegacao'
import { estadoDe, filtrarGrupos, filtrarItens } from '@/lib/modulos'
import { estadoFiltro } from '@/lib/filtrosLiberacao'
import { estadoRecurso } from '@/lib/recursos'

/** Estados de liberação dos módulos para a organização ativa (definidos pelo master). */
export function useModulos() {
  const { org } = useOrg()
  const q = useQuery({
    queryKey: ['modulos-org', org?.id],
    enabled: !!org,
    staleTime: 60_000,
    retry: 1,
    // Sem isso, cada tela que monta depois de uma falha dispara nova consulta e volta a "carregando":
    // o app entrava num ciclo de tentativas e nunca saía do "Carregando…". Volta a tentar ao focar a janela.
    retryOnMount: false,
    queryFn: async ({signal}) => {
      const { data, error } = await supabase.rpc('modulos_da_org', { p_org: org!.id }).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15_000)]))
      if (error) throw error
      return (data ?? {}) as Record<string, string>
    },
  })
  // Falha na consulta (ex.: migração ainda não aplicada) mantém o menu como no código.
  const carregando = q.data === undefined && !q.isError && q.isLoading
  const estados = q.data ?? (carregando ? null : undefined)
  return { estados, carregando, falha: q.isError, estado: (rota: string) => estadoDe(estados, rota) }
}

/** Estado de cada filtro (liberado, em breve ou oculto) para a organização ativa. */
export function useFiltrosLiberados() {
  const { estados } = useModulos()
  return { estados, estado: (id: string) => estadoFiltro(estados, id) }
}

/** Estado de cada botão/ação (recurso) para a organização ativa, definido pelo master. */
export function useRecursos() {
  const { estados } = useModulos()
  return { estados, estado: (id: string) => estadoRecurso(estados, id) }
}

/** A organização está em algum grupo de mentoria? (falha ou migração pendente = não está) */
export function useParticipaMentoria() {
  const { org } = useOrg()
  return useQuery({
    queryKey: ['mentoria-participa', org?.id],
    enabled: !!org,
    staleTime: 300_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('mentoria_membros').select('grupo_id').eq('org_id', org!.id).limit(1)
      return !error && !!data?.length
    },
  })
}

/** Navegação do cliente já filtrada pelo que o master liberou. */
export function useNavegacao() {
  const { estados } = useModulos()
  const mentoria = useParticipaMentoria()
  const [ia] = filtrarItens([IA], estados)
  const conta = filtrarItens(NAV_CONTA, estados).filter((i) => i.rota !== '/app/mentoria' || mentoria.data === true)
  return { grupos: filtrarGrupos(GRUPOS_NAV, estados).map(grupo => comAtalhosOportunidades(grupo, estados)), ia: ia ?? null, conta }
}
