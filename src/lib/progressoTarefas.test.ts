import { describe, expect, it } from 'vitest'
import { progressoPorProcesso, progressoTarefas } from './progressoTarefas'

describe('progresso de cada oportunidade', () => {
  it('conta somente concluídas; reabrir e remover recalculam o percentual', () => {
    const tarefas = [{ status: 'concluida' }, { status: 'em_andamento' }, { status: 'aberta' }]
    expect(progressoTarefas(tarefas)).toEqual({ total: 3, concluidas: 1, percentual: 33 })
    expect(progressoTarefas([{ status: 'aberta' }, ...tarefas.slice(1)]).percentual).toBe(0)
    expect(progressoTarefas(tarefas.slice(0, 1)).percentual).toBe(100)
    expect(progressoTarefas([])).toEqual({ total: 0, concluidas: 0, percentual: 0 })
  })
  it('separa processos e não atribui tarefas avulsas a uma oportunidade', () => {
    const mapa = progressoPorProcesso([{ processo_id: 'a', status: 'concluida' }, { processo_id: 'b', status: 'aberta' }, { processo_id: 'a', status: 'aberta' }, { processo_id: null, status: 'concluida' }])
    expect(mapa.size).toBe(2)
    expect(mapa.get('a')).toEqual({ total: 2, concluidas: 1, percentual: 50 })
    expect(mapa.get('b')?.percentual).toBe(0)
  })
})
