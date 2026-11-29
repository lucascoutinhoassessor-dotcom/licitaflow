import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLista, useSalvar } from '@/hooks/useDados'
import { useOrg } from '@/providers/OrgProvider'
import { Button, CabecalhoPagina, Card, Carregando, Modal } from '@/components/ui'
import { DetalheTarefa, NovaTarefa } from '@/components/TarefasProcesso'
import { formatarDataHora } from '@/lib/format'
import type { Tarefa } from '@/types/db'

export default function Tarefas() {
  const { podeEditar } = useOrg()
  const { salvar } = useSalvar('tarefas')
  const q = useLista<Tarefa>('tarefas', { porEmpresa: false, ordem: ['created_at', false] })
  const [params, setParams] = useSearchParams()
  const id = params.get('tarefa')
  const [detalhe, setDetalhe] = useState<Tarefa | null>(null)
  const [nova, setNova] = useState(false)
  useEffect(() => { if (id && q.data) setDetalhe(q.data.find((t) => t.id === id) ?? null) }, [id, q.data])
  const fechar = () => { setDetalhe(null); setParams({}, { replace: true }) }
  return <>
    <CabecalhoPagina titulo="Tarefas" descricao="Abra, edite e acompanhe as tarefas da sua equipe, incluindo as criadas pelo assistente." />
    {podeEditar && <div className="mb-4 flex justify-end"><Button onClick={() => setNova(true)}>Nova tarefa</Button></div>}
    {q.isLoading ? <Carregando /> : q.error ? <p className="text-destructive">Não foi possível carregar as tarefas.</p> : !q.data?.length ? <Card className="p-5">Nenhuma tarefa cadastrada.</Card> : <div className="space-y-3">
      {q.data.map((t) => <Card key={t.id} className={`border-l-4 p-4 ${t.status === 'concluida' ? 'border-l-emerald-500' : 'border-l-primary'}`}>
        <div className="flex items-start gap-3">
          <input type="checkbox" checked={t.status === 'concluida'} disabled={!podeEditar || salvar.isPending} onChange={(e) => salvar.mutate({ id: t.id, dados: { status: e.target.checked ? 'concluida' : 'aberta' } })} aria-label={`${t.status === 'concluida' ? 'Reabrir' : 'Concluir'} tarefa: ${t.titulo}`} className="mt-1 h-5 w-5 shrink-0 accent-primary" />
          <button type="button" className={`text-left text-base font-bold text-foreground hover:text-primary hover:underline ${t.status === 'concluida' ? 'line-through' : ''}`} onClick={() => setDetalhe(t)}>{t.titulo}</button>
        </div>
        <p className="mt-1 text-sm font-semibold text-primary">{t.status === 'concluida' ? 'Concluída' : t.status === 'em_andamento' ? 'Em andamento' : 'Pendente'}{t.vencimento ? ` · até ${formatarDataHora(t.vencimento)}` : ''}</p>
        {t.descricao && <p className="mt-2 whitespace-pre-wrap text-sm">{t.descricao}</p>}
        <div className="mt-3 flex gap-4 text-sm font-semibold text-primary"><button type="button" onClick={() => setDetalhe(t)}>Abrir detalhes →</button>{t.processo_id && <Link to={`/app/processos/${t.processo_id}?aba=tarefas&tarefa=${t.id}`}>Abrir no processo →</Link>}</div>
      </Card>)}
    </div>}
    <Modal aberto={nova} aoFechar={() => setNova(false)} titulo="Nova tarefa"><NovaTarefa aoSalvar={(t) => { setNova(false); setDetalhe(t) }} /></Modal>
    <Modal aberto={!!detalhe} aoFechar={fechar} titulo="Detalhes da tarefa">{detalhe && <DetalheTarefa key={detalhe.id} tarefa={detalhe} podeEditar={podeEditar} aoSalvar={fechar} />}</Modal>
  </>
}
