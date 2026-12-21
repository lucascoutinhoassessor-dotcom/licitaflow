import { PilotoCentralGrupoMaster } from './PilotoCentralGrupoMaster'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Card, Campo, Select } from '@/components/ui'
import type { EmpresaWhatsapp } from '@/lib/whatsappGrupos'

type GrupoCadastrado = Pick<EmpresaWhatsapp, 'org' | 'empresa' | 'nome_grupo' | 'status'>
const situacoes = {
  criado: 'Cadastrado',
  pausado: 'Pausado no WhatsApp atual',
  pendente: 'Cadastro na fila',
  erro: 'Falha no cadastro',
  removido: 'Removido',
} as const

export function AcompanhamentoCentralGrupos({ grupos, consultando }: {
  grupos?: readonly GrupoCadastrado[]
  consultando: boolean
}) {
  const [filtro, setFiltro] = useState('')
  const lista = grupos?.filter((g) => !filtro || g.org === filtro)
  return <Card id="central-por-grupo" role="region" aria-labelledby="central-grupos-titulo" className="mt-4 space-y-3 p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="central-grupos-titulo" className="font-semibold">Central de Inteligência por grupo</h2>
        <p className="mt-1 text-sm text-muted-foreground">Um grupo cadastrado no WhatsApp atual não significa que a Central atende nele. Liberar Agentes de IA por plano ou cliente também não ativa nenhum grupo.</p>
      </div>
      <Link className="text-sm font-semibold text-primary underline" to="/master/ias-agentes">Ver Central de Assistentes</Link>
    </div>
    {consultando ? <p role="status" className="text-sm">Consultando o cadastro dos grupos…</p>
      : !grupos ? <p role="status" className="text-sm">Cadastro indisponível. Não foi possível confirmar os grupos.</p>
      : !grupos.length ? <p className="text-sm">Nenhum cadastro retornado nesta consulta.</p>
      : <>
        <Campo rotulo="Filtrar por conta cliente" htmlFor="central-filtro-grupos">
          <Select id="central-filtro-grupos" value={filtro} onChange={e => setFiltro(e.target.value)}>
            <option value="">Todas as contas</option>
            {grupos.map(g => <option key={g.org} value={g.org}>{g.empresa}</option>)}
          </Select>
        </Campo>
        {!lista?.length && <p className="text-sm">Nenhuma conta encontrada no recorte.</p>}
        <ul className="divide-y overflow-hidden rounded-lg border text-sm">
          {lista?.map(g => <li key={g.org} className="grid gap-2 p-3 sm:grid-cols-3">
            <div className="min-w-0 break-words"><div className="font-medium">{g.empresa}</div>{g.nome_grupo && <div className="text-muted-foreground">{g.nome_grupo}</div>}</div>
            <div><p className="mb-1 text-xs text-muted-foreground">Grupo no WhatsApp atual</p><Badge>{g.status ? situacoes[g.status] ?? 'Não confirmado' : 'Sem cadastro nesta consulta'}</Badge></div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Central neste grupo</p>
              {g.status === 'criado' ? <PilotoCentralGrupoMaster key={g.org} org={g.org} /> : <Badge>Vínculo não confirmado</Badge>}
              <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">Gerenciamento da Central</summary>
                <p>Não disponível neste painel: vincular ou pausar piloto, gerenciar participantes e permissões, enviar teste da Central e consultar consumo ou falhas por grupo.</p>
              </details>
              
            </div>
          </li>)}
        </ul>
        <p className="text-xs text-muted-foreground">Esta lista confirma apenas o cadastro do WhatsApp atual. A Central precisa de um vínculo específico para cada empresa e grupo. O histórico de mensagens do WhatsApp atual não confirma uma entrega da Central.</p>
      </>}
  </Card>
}
