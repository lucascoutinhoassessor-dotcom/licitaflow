import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { INDICADORES_PLANO, NIVEIS, nivelDe, percentual, PERIODOS_PLANO, progressoNivel, textoSequencia } from './planoHoje'

const migracao = readFileSync('supabase/migrations/20261212140000_plano_de_hoje.sql', 'utf8')

describe('Plano de hoje (tela)', () => {
  it('níveis iguais aos do banco', () => {
    const bloco = /create function licitaflow_plano\.niveis\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(migracao)?.[1] ?? ''
    const doBanco = [...bloco.matchAll(/\((\d+), '([^']+)', (\d+)\)/g)].map((m) => ({ nivel: Number(m[1]), nome: m[2], minimo: Number(m[3]) }))
    expect(doBanco).toEqual(NIVEIS)
  })

  it('indicadores e períodos iguais aos aceitos pelo banco', () => {
    const ind = /indicador text not null check \(indicador in \(([^)]+)\)\)/.exec(migracao)?.[1] ?? ''
    expect([...ind.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(Object.keys(INDICADORES_PLANO).sort())
    const per = /periodo text not null check \(periodo in \(([^)]+)\)\)/.exec(migracao)?.[1] ?? ''
    expect([...per.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(Object.keys(PERIODOS_PLANO).sort())
  })

  it('calcula o nível e o caminho até o próximo', () => {
    expect(nivelDe(0)).toMatchObject({ nivel: 1, nome: 'Iniciante', proximo: 100 })
    expect(nivelDe(299)).toMatchObject({ nivel: 2, proximo: 300, proximo_nome: 'Competidor' })
    expect(nivelDe(9000)).toMatchObject({ nivel: 7, proximo: null })
    expect(progressoNivel(200, nivelDe(200))).toBe(50)
    expect(progressoNivel(9000, nivelDe(9000))).toBe(100)
  })

  it('percentual e textos', () => {
    expect(percentual(3, 5)).toBe(60)
    expect(percentual(9, 5)).toBe(100)
    expect(percentual(1, 0)).toBe(0)
    expect(textoSequencia(1)).toBe('1 dia seguido')
    expect(textoSequencia(4)).toBe('4 dias seguidos')
  })
})
