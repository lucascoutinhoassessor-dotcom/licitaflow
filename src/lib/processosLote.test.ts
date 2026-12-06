import { describe, expect, it } from 'vitest'
import { alternarSelecao, alternarTodos, dadosDoLote, idsAplicaveis } from './processosLote'

const agora = new Date('2026-12-06T12:00:00Z')

describe('ações em lote nos processos', () => {
  it('arquivar grava a data e desarquivar limpa', () => {
    expect(dadosDoLote({ tipo: 'arquivar' }, agora)).toEqual({ arquivado_em: '2026-12-06T12:00:00.000Z' })
    expect(dadosDoLote({ tipo: 'desarquivar' })).toEqual({ arquivado_em: null })
  })

  it('mover para etapa solta a coluna do cliente; mover para coluna do cliente mantém a etapa', () => {
    expect(dadosDoLote({ tipo: 'mover', chave: 'disputa' })).toEqual({ etapa: 'disputa', coluna_id: null })
    expect(dadosDoLote({ tipo: 'mover', chave: 'c:abc' })).toEqual({ coluna_id: 'abc' })
  })

  it('aplica só onde muda algo, sem reescrever a data de quem já estava arquivado', () => {
    const sel = [{ id: 'a', arquivado_em: null }, { id: 'b', arquivado_em: '2026-01-01' }]
    expect(idsAplicaveis({ tipo: 'arquivar' }, sel)).toEqual(['a'])
    expect(idsAplicaveis({ tipo: 'desarquivar' }, sel)).toEqual(['b'])
    expect(idsAplicaveis({ tipo: 'mover', chave: 'analise' }, sel)).toEqual(['a', 'b'])
  })

  it('marca e desmarca um por vez sem alterar o conjunto original', () => {
    const inicial = new Set(['a'])
    expect([...alternarSelecao(inicial, 'b')]).toEqual(['a', 'b'])
    expect([...alternarSelecao(inicial, 'a')]).toEqual([])
    expect([...inicial]).toEqual(['a'])
  })

  it('selecionar todos marca os visíveis e, se já estavam todos, desmarca só eles', () => {
    expect([...alternarTodos(new Set(['x']), ['a', 'b'])].sort()).toEqual(['a', 'b', 'x'])
    expect([...alternarTodos(new Set(['a', 'b', 'x']), ['a', 'b'])]).toEqual(['x'])
    expect([...alternarTodos(new Set(), [])]).toEqual([])
  })
})
