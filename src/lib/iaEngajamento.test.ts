import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
import { GATILHOS, preencher, taxa, TELAS, variaveisDesconhecidas, VARIAVEIS } from './iaEngajamento'

const migracao = ['20261212090000_ia_engajamento.sql', '20261212140000_plano_de_hoje.sql'].map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n')

describe('IA de engajamento (tela)', () => {
  it('gatilhos e prioridades iguais aos do banco', () => {
    // Vale a última definição (a do Plano de hoje substitui a primeira).
    const bloco = [...migracao.matchAll(/create (?:or replace )?function licitaflow_engajamento\.gatilhos\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/g)].at(-1)?.[1] ?? ''
    const doBanco = Object.fromEntries([...bloco.matchAll(/\('(\w+)', (\d+)\)/g)].map((m) => [m[1], Number(m[2])]))
    expect(doBanco).toEqual(Object.fromEntries(Object.entries(GATILHOS).map(([k, v]) => [k, v.prioridade])))
  })

  it('variáveis dos modelos prontos existem nos sinais da tela', () => {
    const usadas = new Set([...migracao.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))
    for (const v of usadas) expect(VARIAVEIS.map(([k]) => k)).toContain(v)
  })

  it('links dos modelos prontos estão entre as telas oferecidas', () => {
    const links = new Set([...migracao.matchAll(/'(\/app[a-z0-9/_-]*)'\)/g)].map((m) => m[1]))
    for (const l of links) expect(TELAS.map(([k]) => k)).toContain(l)
  })

  it('preenche como o banco: sem nome, o vocativo sai', () => {
    expect(preencher('Bom dia, {nome}! Você tem {disputas_hoje} disputa(s).', { nome: '', disputas_hoje: 2 })).toBe('Bom dia! Você tem 2 disputa(s).')
    expect(preencher('{nome}, faz {dias_sem_abrir} dias', { nome: '', dias_sem_abrir: 4 })).toBe('Faz 4 dias')
    expect(preencher('Oi, {nome}', { nome: 'Ana' })).toBe('Oi, Ana')
    expect(preencher('Valor {inexistente}', { nome: 'Ana' })).toBe('Valor {inexistente}')
  })

  it('aponta variável escrita errado e calcula a taxa de leitura', () => {
    expect(variaveisDesconhecidas('Oi {nome}, {disputa_hoje} e {empresa}')).toEqual(['disputa_hoje'])
    expect(taxa(1, 4)).toBe('25%')
    expect(taxa(0, 0)).toBe('—')
  })
})
