import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { progressoPorProcesso, progressoTarefas, type ProgressoTarefa } from '@/lib/progressoTarefas'

/** Todos os cartões compartilham uma consulta paginada, invalidada ao mudar qualquer tarefa. */
export function ProgressoTarefas({ processoId, tarefas }: { processoId?: string; tarefas?: readonly Pick<ProgressoTarefa, 'status'>[] }) {
  const { org } = useOrg()
  const q = useQuery({
    queryKey: ['tarefas', 'progresso', org?.id], enabled: !!org && tarefas === undefined, staleTime: 60_000,
    queryFn: async () => {
      const todas: ProgressoTarefa[] = []
      for (let inicio = 0; ; inicio += 1000) {
        const { data, error } = await supabase.from('tarefas').select('id,processo_id,status').eq('org_id', org!.id).not('processo_id', 'is', null).order('id').range(inicio, inicio + 999)
        if (error) throw error
        todas.push(...data)
        if (data.length < 1000) break
      }
      return progressoPorProcesso(todas)
    },
  })
  if (tarefas === undefined && !q.data) return <p className="mt-3 text-xs text-muted-foreground">{q.error ? 'Progresso das tarefas indisponível.' : 'Carregando progresso…'}</p>
  const p = tarefas !== undefined ? progressoTarefas(tarefas) : q.data?.get(processoId ?? '') ?? progressoTarefas([])
  return <div className="my-3 space-y-1.5">
    <div className={`flex justify-between gap-2 text-xs font-bold ${p.total && p.concluidas === p.total ? 'text-emerald-700 dark:text-emerald-400' : 'text-primary'}`}>
      <span>{p.total ? `Tarefas: ${p.concluidas}/${p.total} concluídas` : 'Sem tarefas cadastradas'}</span><span>{p.percentual}%</span>
    </div>
    <div role="progressbar" aria-label="Progresso das tarefas" aria-valuenow={p.percentual} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${p.concluidas} de ${p.total} tarefas concluídas`} className="h-2 overflow-hidden rounded-full bg-muted">
      <div className={`h-full rounded-full transition-all ${p.total && p.concluidas === p.total ? 'bg-emerald-500' : 'bg-primary'}`} style={{ width: `${p.percentual}%` }} />
    </div>
  </div>
}
