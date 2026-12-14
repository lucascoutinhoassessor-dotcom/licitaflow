import { ATUALIZACAO_SITE } from '@/lib/configuracoesSite'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { lerConteudo } from '@/lib/conteudoSite'

/** Conteúdo publicado no master (Landing page): landing e tela de login. */
export function useConteudoSite() {
  const q = useQuery({
    ...ATUALIZACAO_SITE, queryKey: ['site-publico'], retry: 1,
    queryFn: async ({ signal }) => {
      const controlador = new AbortController()
      const cancelar = () => controlador.abort()
      if (signal.aborted) cancelar()
      else signal.addEventListener('abort', cancelar, { once: true })
      const prazo = setTimeout(cancelar, 8_000)
      try {
        const { data, error } = await supabase.rpc('site_publico').abortSignal(controlador.signal)
        if (error) throw error
        return data
      } finally {
        clearTimeout(prazo)
        signal.removeEventListener('abort', cancelar)
      }
    },
  })
  return { conteudo: lerConteudo(q.data), carregando: q.isLoading }
}
