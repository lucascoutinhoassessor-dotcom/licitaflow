import { ATUALIZACAO_SITE } from '@/lib/configuracoesSite'
import { useQuery } from '@tanstack/react-query'
import { supabasePublico } from '@/lib/supabase'
import { consultarComLimite } from '@/lib/conexao'
import { lerConteudo } from '@/lib/conteudoSite'

/** Conteúdo publicado no master (Landing page): landing e tela de login. */
export function useConteudoSite() {
  const q = useQuery({
    ...ATUALIZACAO_SITE, queryKey: ['site-publico'], retry: false,
    queryFn: async ({ signal }) => {
      // Abort sozinho não encerra uma Promise presa antes do fetch (por exemplo, na sessão).
      const { data, error } = await consultarComLimite(
        sinal => supabasePublico.rpc('site_publico').abortSignal(sinal), signal, 8_000,
      )
      if (error) throw error
      return data
    },
  })
  return { conteudo: lerConteudo(q.data), carregando: q.isLoading }
}
