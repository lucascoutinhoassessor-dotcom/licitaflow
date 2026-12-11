import { useRecursos } from '@/hooks/useModulos'
import { estadoDe } from '@/lib/modulos'

export function useAcessoFichaEmpresa() {
  const { estados } = useRecursos()
  return estados?.['analise-empresas'] === 'liberado'
    && estadoDe(estados, '/app/analise-empresas/cnpj') === 'liberado'
}
