import { describe, expect, it } from 'vitest'
import { agrupamentoDoEdital, agrupamentoDosItens, marcarAntigos } from './agrupamento.js'
import { buscarTurso, ESQUEMA, gravarEditais } from './turso.js'
import { tursoLocal } from './turso-local.fixture'

const itens = (...d: string[]) => d.map((descricao) => ({ descricao }))
const quando = (dias: number) => new Date(Date.now() + dias * 86400_000).toISOString().slice(0, 19)
const edital = (seq: number, objetoCompra: string, extra = {}) => ({
  numeroControlePNCP: `12345678000199-1-${String(seq).padStart(6, '0')}/2026`, orgaoEntidade: { cnpj: '12345678000199', razaoSocial: 'PREFEITURA' }, anoCompra: 2026, sequencialCompra: seq,
  numeroCompra: String(seq), modalidadeId: 6, situacaoCompraId: 1, unidadeOrgao: { ufSigla: 'MG' }, objetoCompra, dataPublicacaoPncp: quando(-2), dataEncerramentoProposta: quando(5), dataAtualizacaoGlobal: quando(-1), ...extra,
})

describe('edital por lote ou grupo', () => {
  it.each([
    ['PREGÃO ELETRÔNICO, do tipo menor preço, por lote', 'lote'], ['aquisição em lote ´único de móveis', 'lote'], ['Lote 1: Endodontia; LOTE 2: Ortodontia', 'lote'],
    ['transporte de cargas, em 05 (cinco) Lotes, por região', 'lote'], ['dividida em 2 (dois) grupos distintos', 'grupo'], ['serviço em grupo único', 'grupo'],
    ['Pavimentação da Rua Brás Cubas, Lote 09, Quadra 26', null], ['Aquisição de grupo gerador de energia', null], ['Credenciamento de bandas e grupos musicais', null], ['Aquisição de notebooks', null],
  ])('%s → %s', (texto, tipo) => expect(agrupamentoDoEdital(texto, 6)).toBe(tipo))
  it('leilão não conta', () => expect(agrupamentoDoEdital('maior lance, por lote', 1)).toBeNull())
  it('itens: marca do lote, sem confundir com arroz, remédio ou nº de fabricação', () => {
    expect(agrupamentoDosItens(itens('Caneta', 'LOTE 01 - Caderno'), 6)).toBe('lote')
    expect(agrupamentoDosItens(itens('GRUPO 2 - Limpeza'), 6)).toBe('grupo')
    expect(agrupamentoDosItens([{ descricao: 'Caneta', numeroGrupo: 3 }], 6)).toBe('grupo')
    expect(agrupamentoDosItens(itens('Farinha grupo: 1, seca', 'Ácido fólico Grupo: 65', 'Broca com o nº do lote no corpo', 'Grupo Motor-Gerador'), 6)).toBeNull()
  })
  it('a busca traz todos com a marca, filtra os agrupados e acompanha a retificação', async () => {
    const t = tursoLocal() as never as Parameters<typeof buscarTurso>[0] & ReturnType<typeof tursoLocal>
    await t.pipeline(ESQUEMA.map((s: string) => [s] as [string]))
    await gravarEditais(t, [edital(1, 'Aquisição de móveis, menor preço por lote'), edital(2, 'Aquisição de cadeiras')])
    const marcas = async (f = {}) => (await buscarTurso(t, f)).data.map((c: { sequencialCompra: number; agrupamento?: string }) => [c.sequencialCompra, c.agrupamento])
    expect((await marcas()).sort()).toEqual([[1, 'lote'], [2, undefined]])
    expect(await marcas({ agrupado: true })).toEqual([[1, 'lote']])
    await gravarEditais(t, [edital(1, 'Aquisição de móveis', { dataAtualizacaoGlobal: quando(0) })])
    expect((await marcas()).sort()).toEqual([[1, undefined], [2, undefined]])
  })
  it('marca os que já estavam na base, pelo edital e pelos itens', async () => {
    const t = tursoLocal()
    await t.pipeline(ESQUEMA.map((s: string) => [s] as [string]))
    await gravarEditais(t, [edital(1, 'Móveis em lote único'), edital(2, 'Aquisição de material')])
    t.db.exec("delete from editais_agrupados")
    t.db.exec(`insert into itens(controle, numero, descricao) values('12345678000199-1-000002/2026', 1, 'LOTE 01 - Caderno');
      insert into itens_fts(rowid, controle, texto) select rowid, controle, 'LOTE 01 - Caderno' from editais where sequencial = 2`)
    const a = await marcarAntigos(t, undefined)
    expect(a.proximo).toBe('itens:0')
    expect((await marcarAntigos(t, a.proximo)).proximo).toBe('fim')
    expect(await t.consultar('select tipo, origem from editais_agrupados order by controle')).toEqual([{ tipo: 'lote', origem: 'edital' }, { tipo: 'lote', origem: 'itens' }])
  })
})
