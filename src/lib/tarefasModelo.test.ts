import { describe, expect, it } from 'vitest'
import { doCampoData, paraCampoData, somarDias, sugestoesPadrao } from './tarefasModelo'

describe('somarDias', () => {
  it('conta só dias úteis para trás, pulando o fim de semana', () => {
    const quarta = new Date(2026, 11, 2, 9, 0) // 02/12/2026 é quarta
    const r = somarDias(quarta, -3, true)
    expect(r.getDate()).toBe(27) // sexta 27/11
    expect(r.getMonth()).toBe(10)
  })
  it('dias corridos', () => {
    expect(somarDias(new Date(2026, 11, 2), -8).getDate()).toBe(24)
  })
})

describe('sugestoesPadrao', () => {
  const sessao = new Date(2026, 11, 10, 9, 30).toISOString() // quinta
  it('calcula as datas a partir da sessão e mantém o horário da sessão', () => {
    const s = sugestoesPadrao(sessao, [], new Date(2026, 10, 1))
    const sess = s.find((x) => x.chave === 'sessao')!
    expect(new Date(sess.quando!).getHours()).toBe(9)
    expect(new Date(sess.quando!).getMinutes()).toBe(30)
    const imp = s.find((x) => x.chave === 'impugnacao')!
    expect(new Date(imp.quando!).getDate()).toBe(7) // 3 dias úteis antes de 10/12 = 07/12 (segunda)
    expect(new Date(imp.quando!).getHours()).toBe(18)
    expect(s.every((x) => x.marcada)).toBe(true)
  })
  it('sem data de sessão: só tarefas, sem data', () => {
    const s = sugestoesPadrao(null)
    expect(s.some((x) => x.tipo === 'prazo')).toBe(false)
    expect(s.every((x) => x.quando === null && x.marcada)).toBe(true)
  })
  it('desmarca o que já passou e não repete o que já existe', () => {
    const s = sugestoesPadrao(sessao, ['Ler o edital, o termo de referencia e os anexos'], new Date(2026, 11, 8, 12))
    expect(s.find((x) => x.chave === 'ler-edital')).toBeUndefined()
    expect(s.find((x) => x.chave === 'impugnacao')!.marcada).toBe(false)
    expect(s.find((x) => x.chave === 'sessao')!.marcada).toBe(true)
  })
})

it('campo de data ida e volta', () => {
  const iso = new Date(2026, 11, 10, 9, 30).toISOString()
  expect(doCampoData(paraCampoData(iso))).toBe(iso)
  expect(paraCampoData(null)).toBe('')
  expect(doCampoData('')).toBeNull()
})
