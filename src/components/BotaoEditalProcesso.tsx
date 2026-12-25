import { Link } from 'react-router-dom'
import { ExternalLink, FileText } from 'lucide-react'
import { Button } from '@/components/ui'
import { useModulos, useRecursos } from '@/hooks/useModulos'
import { editalDireto, rotaEditalDireto } from '@/lib/localizar'
import type { Processo } from '@/types/db'

/**
 * Botão "Edital" do processo: abre a página da oportunidade dentro do LicitaForce.
 * Só vai ao site de origem quando o processo não veio do PNCP ou a área de oportunidades não está liberada.
 */
export function BotaoEditalProcesso({ processo }: { processo: Pick<Processo, 'id' | 'pncp_controle' | 'link_edital'> }) {
  const { estado: modulo } = useModulos()
  const { estado: recurso } = useRecursos()
  const edital = editalDireto(processo.pncp_controle ?? '') ?? editalDireto(processo.link_edital ?? '')
  if (edital && modulo('/app/oportunidades') === 'liberado')
    return <Link to={rotaEditalDireto(edital)} state={{ processo: processo.id }}><Button variante="contorno" tamanho="sm" className="h-9"><FileText className="h-4 w-4" /> Edital</Button></Link>
  if (processo.link_edital && recurso('recurso-abrir-edital-portal') === 'liberado')
    return <a href={processo.link_edital} target="_blank" rel="noopener noreferrer"><Button variante="contorno" tamanho="sm" className="h-9"><ExternalLink className="h-4 w-4" /> Edital</Button></a>
  return null
}
