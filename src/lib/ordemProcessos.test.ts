import { describe, expect, it } from 'vitest'
import { porAbertura, recentesPrimeiro } from './ordemProcessos'

const p = (id: string, created_at: string, data_abertura: string | null) => ({ id, created_at, data_abertura })
const lista = [
  p('antiga', '2026-12-01T10:00:00+00:00', '2027-01-05T12:00:00+00:00'),
  p('nova', '2027-01-01T18:00:00.123456+00:00', '2027-03-20T12:00:00+00:00'),
  p('sem-data', '2026-12-20T10:00:00+00:00', null),
]

describe('ordem dos processos', () => {
  it('no Kanban, a adicionada por último fica no topo, qualquer que seja a abertura', () => {
    expect(recentesPrimeiro(lista).map((x) => x.id)).toEqual(['nova', 'sem-data', 'antiga'])
    expect(recentesPrimeiro([...lista].reverse()).map((x) => x.id)).toEqual(['nova', 'sem-data', 'antiga'])
  })
  it('incluídas juntas mantêm uma ordem fixa', () => {
    const juntas = ['b', 'a', 'c'].map((id) => p(id, '2027-01-01T10:00:00Z', null))
    expect(recentesPrimeiro(juntas).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(porAbertura(juntas).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
  it('na lista, segue a data de abertura, com as sem data no fim, sem mexer na original', () => {
    expect(porAbertura(lista).map((x) => x.id)).toEqual(['antiga', 'nova', 'sem-data'])
    expect(lista[0].id).toBe('antiga')
  })
})
