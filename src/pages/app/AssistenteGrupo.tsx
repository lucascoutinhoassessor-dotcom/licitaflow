import { VinculoDmAssistente } from './VinculoDmAssistente'
import { ConsultasCentral } from './ConsultasCentral'
import { useAuth } from '@/providers/AuthProvider'
import { useOrg } from '@/providers/OrgProvider'
import { CabecalhoPagina } from '@/components/ui'
import { centralWhatsAppAtivo } from '@/lib/centralGate'

export default function AssistenteGrupo() {
  const { org, empresa } = useOrg()
  const { user } = useAuth()
  if (!org || !empresa || !user) return <p>Selecione uma empresa para consultar seus dados.</p>
  const escopo = user.id + org.id + empresa.id
  return <div className="mx-auto max-w-3xl space-y-4">
    <CabecalhoPagina titulo="Central de Inteligência" descricao="Consultas privadas para a empresa selecionada." />
    <ConsultasCentral key={escopo} org={org.id} empresa={empresa.id} nome={empresa.razao_social} />
    {centralWhatsAppAtivo() && <VinculoDmAssistente key={'dm' + escopo} usuario={user.id} empresa={empresa.id} />}
  </div>
}
