import { useQuery } from '@tanstack/react-query'
import { centralConsultasInternasAtivas } from '@/lib/centralGate'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/providers/AuthProvider'
import { useOrg } from '@/providers/OrgProvider'

export function useAcessoCentral(painelAberto = false) {
  const { user } = useAuth()
  const { org, empresa } = useOrg()
  const usuarioId = user?.id, orgId = org?.id, empresaId = empresa?.id
  const consultar = centralConsultasInternasAtivas() && !!usuarioId && !!orgId && !!empresaId
  const acesso = useQuery({
    queryKey: ['central-painel-disponivel', usuarioId, orgId, empresaId],
    enabled: consultar,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: painelAberto ? 30_000 : false,
    queryFn: async ({ signal }) => {
      if (!empresaId) return false
      const { data, error } = await supabase.rpc('central_painel_disponivel', { p_empresa: empresaId }).abortSignal(signal)
      if (error) throw error
      return data === true
    },
  })
  return {
    verificando: consultar && acesso.isPending,
    permitido: consultar && acesso.isSuccess && !acesso.isRefetchError && acesso.data === true,
    org,
    empresa,
    user,
  }
}
