import { Link, Navigate, useParams } from 'react-router-dom'
import { useOrg } from '@/providers/OrgProvider'
import { MERCADO_DAS_LICITACOES, useCatalogoMercados } from '@/lib/mercados'
import { BuscaMercado } from '@/components/BuscaMercado'
import { Aviso, Button, Card, Carregando } from '@/components/ui'

/** Página de um mercado contratado. Sem acesso, volta à vitrine para contratar. */
export default function MercadoPagina() {
  const { modulo: id } = useParams()
  const { org } = useOrg()
  const q = useCatalogoMercados(org?.id)
  if (id === MERCADO_DAS_LICITACOES) return <Navigate to="/app/oportunidades" replace />
  if (q.isLoading) return <Carregando />
  if (q.isError) return <Aviso>{q.error.message}</Aviso>
  const modulo = q.data?.find((m) => m.id === id)
  if (!modulo || !org) return <Card className="space-y-3 p-6"><p>Mercado não encontrado.</p><Link to="/mercados"><Button variante="contorno">Ver todos os mercados</Button></Link></Card>
  if (!modulo.acesso) return <Card className="space-y-3 p-6"><h1 className="text-lg font-semibold">{modulo.nome}</h1><p className="text-sm text-muted-foreground">Este mercado ainda não foi contratado ou o acesso terminou.</p><Link to="/mercados"><Button>Ver como contratar</Button></Link></Card>
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{modulo.nome}</h1>
        {modulo.descricao && <p className="mt-1 text-sm text-muted-foreground">{modulo.descricao}</p>}
      </div>
      <BuscaMercado key={modulo.id} org={org.id} modulo={modulo} origemInicial={modulo.fontes.length ? 'anuncios' : 'editais'} editalNoPncp />
    </div>
  )
}
