import { ATUALIZACAO_SITE } from '@/lib/configuracoesSite'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { DIAS_TESTE } from '@/lib/planos'

/** Prazo do teste grátis definido pelo master (Planos → Teste grátis). Zero indica oferta desativada. */
export function useDiasTeste() {
  const q = useQuery({
    queryKey: ['dias-teste-gratis'],
    ...ATUALIZACAO_SITE,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dias_teste_gratis')
      if (error) throw error
      return typeof data === 'number' && data >= 0 ? data : DIAS_TESTE
    },
  })
  return q.data ?? 0
}
