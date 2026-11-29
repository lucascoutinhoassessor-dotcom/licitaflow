export interface ProgressoTarefa { processo_id: string | null; status: string }
export interface Progresso { total: number; concluidas: number; percentual: number }

export function progressoTarefas(tarefas: readonly Pick<ProgressoTarefa, 'status'>[]): Progresso {
  const total = tarefas.length
  const concluidas = tarefas.filter((t) => t.status === 'concluida').length
  return { total, concluidas, percentual: total ? Math.round(concluidas * 100 / total) : 0 }
}

export function progressoPorProcesso(tarefas: readonly ProgressoTarefa[]) {
  const grupos = new Map<string, ProgressoTarefa[]>()
  for (const t of tarefas) {
    if (!t.processo_id) continue
    const grupo = grupos.get(t.processo_id) ?? []
    grupo.push(t); grupos.set(t.processo_id, grupo)
  }
  return new Map([...grupos].map(([id, lista]) => [id, progressoTarefas(lista)]))
}
