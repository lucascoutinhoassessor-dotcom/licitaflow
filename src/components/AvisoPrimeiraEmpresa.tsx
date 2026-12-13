import { Link, useLocation } from 'react-router-dom'
import { Building2 } from 'lucide-react'
import { useOrg } from '@/providers/OrgProvider'
import { Card } from '@/components/ui'

const ROTAS_COM_EMPRESA = new Set(['processos', 'contratos', 'financeiro', 'juridico'])
const CADASTRO = '/app/empresas'

/** Informa a dependência sem esconder listas, consultas públicas nem alterar acesso ao módulo. */
export function AvisoPrimeiraEmpresa() {
  const { empresas, podeAdministrar } = useOrg()
  const { pathname } = useLocation()
  if (empresas.length > 0) return null
  const rota = pathname.split('/')[2] ?? ''
  const painel = rota === ''
  if (!painel && !ROTAS_COM_EMPRESA.has(rota)) return null

  return (
    <Card className="mb-5 flex flex-wrap items-center gap-3 p-4 text-sm" aria-label="Primeira empresa">
      <Building2 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{painel ? 'Sua organização ainda não tem uma empresa cadastrada' : 'Algumas ações precisam de uma empresa cadastrada'}</p>
        <p className="text-muted-foreground">
          {podeAdministrar
            ? (painel ? 'Você já pode explorar o painel e pesquisar oportunidades. Cadastre uma empresa quando quiser usar funções vinculadas a ela.' : 'Cadastre uma empresa para criar registros que precisam de um CNPJ.')
            : 'Peça ao responsável pela organização para cadastrar a empresa quando precisar usar essas funções.'}
        </p>
      </div>
      {podeAdministrar && <Link to={CADASTRO} className="font-medium text-primary hover:underline">Cadastrar empresa</Link>}
    </Card>
  )
}
