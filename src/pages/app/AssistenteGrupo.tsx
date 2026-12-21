import { VinculoDmAssistente } from './VinculoDmAssistente'
import { ConsultasCentral } from './ConsultasCentral'
import { useAcessoCentral } from '@/hooks/useAcessoCentral'
import { CabecalhoPagina } from '@/components/ui'
import { centralWhatsAppAtivo } from '@/lib/centralGate'

export default function AssistenteGrupo() {
  const { org, empresa, user, verificando, permitido } = useAcessoCentral(true)
  if (verificando) return <p role="status">Verificando acesso à Central…</p>
  if (!permitido || !org || !empresa || !user) return <p role="status">A Central não está disponível para sua conta nesta empresa.</p>
  const escopo = user.id + org.id + empresa.id
  return <div className="mx-auto max-w-3xl space-y-4">
    <CabecalhoPagina titulo="Central de Inteligência" descricao="Consultas privadas para a empresa selecionada." />
    <ConsultasCentral key={escopo} org={org.id} empresa={empresa.id} nome={empresa.razao_social} />
    {centralWhatsAppAtivo() && <VinculoDmAssistente key={'dm' + escopo} usuario={user.id} empresa={empresa.id} />}
  </div>
}
