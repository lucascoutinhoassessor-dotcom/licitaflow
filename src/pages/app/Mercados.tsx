import { useOrg } from '@/providers/OrgProvider'
import { useCatalogoMercados } from '@/lib/mercados'
import { BuscaMercado } from '@/components/BuscaMercado'
import { Aviso, Carregando } from '@/components/ui'

/** Mercado incluso no plano de licitações (Veículos), mostrado como aba em Oportunidades.
 *  Os demais mercados são contratados à parte e moram na área própria /mercados. */
export default function Mercados({ fixo }: { fixo: string }) {
  const { org } = useOrg()
  const q = useCatalogoMercados(org?.id)
  const modulo = q.data?.find((m) => m.id === fixo)
  if (q.isLoading) return <Carregando />
  if (q.isError) return <Aviso>{q.error.message}</Aviso>
  if (!modulo?.acesso || !org) return <Aviso tipo="info">Este mercado ainda não está disponível para a sua conta.</Aviso>
  return <BuscaMercado org={org.id} modulo={modulo} origemInicial="editais" />
}
