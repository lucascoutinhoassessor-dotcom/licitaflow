import { describe, expect, it } from 'vitest'
import { acompanhamentoTarefas } from './acompanhamentoTarefas'
import type { Prazo, Tarefa } from '@/types/db'

describe('datas e progresso da preparação', () => {
  it('ignora tarefas e prazos concluídos nos alertas, preserva a sessão e identifica vencimentos próximos', () => {
    const tarefas = [{ titulo: 'Concluída', status: 'concluida', vencimento: '2026-11-28T10:00:00Z' }, { titulo: 'Enviar amostra', status: 'em_andamento', vencimento: '2026-11-29T10:00:00Z' }, { titulo: 'Cotar', status: 'aberta', vencimento: null }] as Tarefa[]
    const prazos = [{ titulo: 'Já enviado', concluido: true, data_hora: '2026-11-28T10:00:00Z' }, { titulo: 'Proposta', concluido: false, data_hora: '2026-11-30T10:00:00Z' }] as Prazo[]
    const r = acompanhamentoTarefas({ data_abertura: '2026-12-01T10:00:00Z', data_limite_proposta: null }, tarefas, prazos, Date.parse('2026-11-29T12:00:00Z'))
    expect(r.concluidas).toBe(1); expect(r.abertas).toBe(2); expect(r.semPrazo).toBe(1)
    expect(r.atrasadas.map((x) => x.titulo)).toEqual(['Enviar amostra'])
    expect(r.proximas.map((x) => x.titulo)).toEqual(['Proposta'])
    expect(r.datas.map((x) => x.titulo)).not.toContain('Concluída')
  })
})
