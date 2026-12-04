import { Link, useParams } from 'react-router-dom'
import { Landmark } from 'lucide-react'
import { useOrg } from '@/providers/OrgProvider'
import { mercadoPronto, ORIGEM_EDITAIS, resumoFontes, useCatalogoMercados } from '@/lib/mercados'
import { formatarDataHora } from '@/lib/format'
import { BuscaMercado } from '@/components/BuscaMercado'
import { Aviso, Button, Card, Carregando } from '@/components/ui'

/** Página de um mercado contratado. Sem acesso, volta à vitrine para contratar. */
export default function MercadoPagina() {
  const { modulo: id } = useParams()
  const { org } = useOrg()
  const q = useCatalogoMercados(org?.id)
  if (q.isLoading) return <Carregando />
  if (q.isError) return <Aviso>{q.error.message}</Aviso>
  const modulo = q.data?.find((m) => m.id === id)
  if (!modulo || !org) return <Card className="space-y-3 p-6"><p>Mercado não encontrado.</p><Link to="/mercados"><Button variante="contorno">Ver todos os mercados</Button></Link></Card>
  if (!modulo.acesso) return <Card className="space-y-3 p-6"><h1 className="text-lg font-semibold">{modulo.nome}</h1><p className="text-sm text-muted-foreground">Este mercado ainda não foi contratado ou o acesso terminou.</p><Link to="/mercados"><Button>Ver como contratar</Button></Link></Card>
  const r = resumoFontes(modulo.fontes)
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{modulo.nome}</h1>
        {modulo.descricao && <p className="mt-1 text-sm text-muted-foreground">{modulo.descricao}</p>}
        {modulo.editais ? <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Landmark className="h-3.5 w-3.5" />Dados de: {ORIGEM_EDITAIS}</p> : r.provedores.length > 0 && (
          <p className="mt-2 inline-flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Landmark className="h-3.5 w-3.5" />Dados de: {r.provedores.join(', ')}
            {r.atualizado && <> · atualizado em {formatarDataHora(r.atualizado)}</>}
          </p>
        )}
      </div>
      {mercadoPronto(modulo)
        ? <BuscaMercado key={modulo.id} org={org.id} modulo={modulo} />
        : <Aviso tipo="info">Os anúncios deste mercado estão sendo carregados das plataformas de origem. Volte em algumas horas.</Aviso>}
    </div>
  )
}
