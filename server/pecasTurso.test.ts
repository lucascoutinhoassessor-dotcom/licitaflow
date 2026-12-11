import { describe, expect, it } from 'vitest'
import { tursoLocal } from './turso-local.fixture'
import { buscarPecas, contagensPecas, copiarDoPostgres, estadoCopia, filtrosPecas, gravarPaginaPcp, gravarProcessosFederais } from './pecasTurso.js'

const n = (t: ReturnType<typeof tursoLocal>, sql: string) => Number((t.db.prepare(sql).get() as { n: number }).n)
const dia = (d: number) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10)

function processo(codigo: number, extra: Record<string, unknown> = {}) {
  return {
    codigo, orgao: 'Prefeitura Municipal de Varginha', municipio: 'Varginha', uf: 'MG', modalidade: 'Pregão Eletrônico', numero: `${codigo}/2026`,
    objeto: 'Aquisição de material de limpeza', lei14133: true, sessao: dia(30), url: `https://www.portaldecompraspublicas.com.br/processos/mg/x-${codigo}`,
    pecas: [
      { tipo: 'impugnacao', papel: 'pedido', titulo: 'Pedidos de Impugnação', empresa: 'ACME LTDA', arquivo_url: 'https://arquivos.portaldecompraspublicas.com.br/v1/download/aaaaaaaaaaaaaaaaaaaaaaaa', texto: 'A exigência de atestado de capacidade técnica restringe a competitividade.' },
      { tipo: 'intencao-recurso', papel: 'pedido', titulo: 'Intenção de recurso', empresa: 'BETA SA', trecho: 'Proposta inexequível', data: `${dia(5)}T14:00:00-03:00` },
      { tipo: 'desconhecido', titulo: 'x' },
    ],
    ...extra,
  }
}

describe('peças jurídicas no Turso', () => {
  it('grava a página, substitui as peças do processo e tira quem ficou sem peças', async () => {
    const t = tursoLocal()
    const r = await gravarPaginaPcp(t, [processo(1), processo(2), { codigo: 3, pecas: [] }])
    expect(r).toEqual({ processos: 2, pecas: 4 })
    expect(n(t, 'select count(*) n from pecas')).toBe(4)
    expect(n(t, 'select count(*) n from pecas_fts')).toBe(4)
    await gravarPaginaPcp(t, [processo(1, { pecas: [processo(1).pecas[1]] }), { codigo: 2, pecas: [] }])
    expect(n(t, 'select count(*) n from pecas')).toBe(1)
    expect(n(t, 'select count(*) n from pecas_fts')).toBe(1)
    expect(n(t, 'select count(*) n from pecas_processos')).toBe(1)
  })

  it('apaga o que saiu da janela de dias', async () => {
    const t = tursoLocal()
    await gravarPaginaPcp(t, [processo(1, { sessao: dia(200) }), processo(2)], { janela: 90 })
    expect(t.db.prepare('select codigo from pecas_processos').all().map((l: any) => l.codigo)).toEqual([2])
    expect(n(t, 'select count(*) n from pecas_fts')).toBe(2)
    await gravarPaginaPcp(t, [processo(1, { sessao: dia(200) })], { janela: 365 })
    expect(n(t, 'select count(*) n from pecas_processos')).toBe(2)
  })

  it('pesquisa como a RPC antiga: palavra no PDF, no processo, filtros e contagem por tipo', async () => {
    const t = tursoLocal()
    await gravarPaginaPcp(t, [processo(1), processo(2, { uf: 'SP', lei14133: false, orgao: 'Câmara de Santos', objeto: 'Serviço de vigilância' })])
    const todos = await buscarPecas(t, {}, 1)
    expect(todos.total).toBe(4)
    expect(todos.porTipo).toEqual({ impugnacao: 2, 'intencao-recurso': 2 })
    expect(todos.data[0]).toMatchObject({ tipo: 'intencao-recurso', trecho: 'Proposta inexequível', processo: { lei14133: expect.any(Boolean) } })
    expect((await buscarPecas(t, { busca: 'atestados' })).porTipo).toEqual({ impugnacao: 2 })
    expect((await buscarPecas(t, { busca: 'vigilancia' })).total).toBe(2)
    expect((await buscarPecas(t, { busca: 'vigilância; limpeza' })).total).toBe(4)
    expect((await buscarPecas(t, { uf: 'sp' })).total).toBe(2)
    expect((await buscarPecas(t, { orgao: 'camara' })).data.every((p) => p.processo.orgao === 'Câmara de Santos')).toBe(true)
    expect((await buscarPecas(t, { novaLei: true })).data.every((p) => p.processo.lei14133 === true)).toBe(true)
    expect((await buscarPecas(t, { tipos: ['recurso'] })).total).toBe(0)
    expect((await buscarPecas(t, { busca: 'limpeza' }, 2)).data).toEqual([])
  })

  it('recusa filtros inválidos', () => {
    expect(() => filtrosPecas({ tipos: [] })).toThrow('ao menos um tipo')
    expect(() => filtrosPecas({ busca: 'de da' })).toThrow('palavra-chave')
    expect(() => filtrosPecas({ uf: 'XYZ' })).toThrow('Filtros inválidos')
    expect(() => filtrosPecas({}, 501)).toThrow('Filtros inválidos')
  })

  it('fontes federais: código negativo estável, peças mantidas e texto só trocado quando vem', async () => {
    const t = tursoLocal()
    const url = 'https://www.gov.br/pf/pt-br/assuntos/licitacoes/2026/pregao-1'
    const peca = { tipo: 'recurso', papel: 'pedido', titulo: 'Recurso', arquivo_url: `${url}/recurso.pdf`, texto: 'x'.repeat(10) + ' atestado de capacidade técnica exigido no edital para a contratação de serviços' }
    await gravarProcessosFederais(t, 'pf', [{ url, chave: 'pe-1', objeto: 'Vigilância', pecas: [peca] }])
    await gravarProcessosFederais(t, 'pf', [{ url, chave: 'pe-1', objeto: 'Vigilância armada', pecas: [{ ...peca, texto: '' }] }, { url: `${url}-b`, chave: 'pe-2', pecas: [] }])
    expect(t.db.prepare('select codigo, objeto, portal from pecas_processos order by codigo desc').all()).toEqual([
      { codigo: -1, objeto: 'Vigilância armada', portal: 'govbr-pf' }, { codigo: -2, objeto: '', portal: 'govbr-pf' }])
    expect(n(t, 'select count(*) n from pecas')).toBe(1)
    expect((await buscarPecas(t, { busca: 'atestado' })).total).toBe(1)
    await expect(gravarProcessosFederais(t, 'pf', [{ url: 'https://exemplo.com/x', pecas: [] }])).rejects.toThrow('Processo federal inválido')
  })

  it('copia do Postgres em lotes, sem sobrescrever o que a coleta nova já gravou', async () => {
    const t = tursoLocal()
    await gravarPaginaPcp(t, [processo(2, { objeto: 'novo' })])
    const pg = [1, 2, 3].map((c) => ({ ...processo(c, { objeto: 'antigo' }), pecas: undefined, atualizado_em: '2026-11-20T10:00:00+00:00',
      pecas_juridicas: [{ tipo: 'recurso', papel: 'pedido', titulo: 'Recurso item 0001 - ACME', empresa: 'ACME', item: 'Item 1', arquivo_url: null, trecho: null, data: '2026-11-12T13:00:00+00:00' }] }))
    const lerLote = async (de: number, limite: number) => pg.filter((p) => p.codigo > de).slice(0, limite)
    expect(await copiarDoPostgres(t, lerLote, { limite: 2, lotes: 1 })).toMatchObject({ fim: false, copiados: 1 })
    expect(await estadoCopia(t)).toBe('2')
    expect(await copiarDoPostgres(t, lerLote, { limite: 2 })).toMatchObject({ fim: true, copiados: 1 })
    expect(await estadoCopia(t)).toBe('fim')
    expect(t.db.prepare('select codigo, objeto from pecas_processos order by codigo').all()).toEqual([{ codigo: 1, objeto: 'antigo' }, { codigo: 2, objeto: 'novo' }, { codigo: 3, objeto: 'antigo' }])
    expect((await buscarPecas(t, { busca: 'acme', tipos: ['recurso'] })).total).toBe(2)
    expect(await copiarDoPostgres(t, lerLote)).toEqual({ fim: true, copiados: 0 })
    const st = await contagensPecas(t)
    expect(st).toMatchObject({ pecas: 4, processos: 3, comTexto: 1, pecasFederais: 0 })
  })
})
