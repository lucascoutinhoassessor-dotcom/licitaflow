import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { idModalidade, mesesEmpresas, parteDoCnpj, resumirEmpresa } from './empresas-mercado.js'

const CNPJ = '47208666000101'
function pasta(meses: Record<string, unknown[][]>) {
  const p = mkdtempSync(join(tmpdir(), 'empresas-mercado-'))
  for (const [mes, c] of Object.entries(meses)) {
    mkdirSync(join(p, mes))
    const parte = parteDoCnpj(CNPJ)
    writeFileSync(join(p, mes, `${parte}.json.gz`), gzipSync(JSON.stringify({
      versao: 1, mes, parte, orgaos: ['00000368000150', '00394460000141'], modalidades: ['Pregão - Eletrônico', 'Dispensa'],
      empresas: { [CNPJ]: { n: 'EMPRESA TESTE LTDA', p: 'ME/EPP', c } },
    })))
  }
  return p
}

describe('histórico de vitórias por empresa', () => {
  const p = pasta({
    '2024-03': [[5, 0, 'SP', 0, 3, 300, 'a'], [20, 1, 'RJ', 1, 1, null, 'b']],
    '2025-07': [[1, 0, 'SP', 0, 2, 100, 'c']],
  })

  it('soma o período e separa por mês, UF, órgão e modalidade', () => {
    const r = resumirEmpresa({ cnpj: CNPJ, de: '2024-01-01', ate: '2025-12-31' }, p)!
    expect(r).toMatchObject({ nome: 'EMPRESA TESTE LTDA', porte: 'ME/EPP', itens: 6, valor: 400, compras: 3, orgaos: 2 })
    expect(r.porMes.map(m => [m.mes, m.itens, m.valor])).toEqual([['2024-03', 4, 300], ['2025-07', 2, 100]])
    expect(r.porUf[0]).toMatchObject({ uf: 'SP', valor: 400, compras: 2 })
    expect(r.modalidades.map(m => m.modalidade)).toEqual(['Pregão - Eletrônico', 'Dispensa'])
    expect(r.descartadas).toEqual({ compras: 1, itens: 1 })
    expect(r.cobertura).toEqual({ de: '2024-03-01', ate: '2025-07-31' })
    expect(mesesEmpresas(p)).toEqual(['2024-03', '2025-07'])
  })

  it('respeita o dia do período e as modalidades liberadas', () => {
    expect(resumirEmpresa({ cnpj: CNPJ, de: '2024-03-06', ate: '2024-03-31' }, p)!.itens).toBe(1)
    const r = resumirEmpresa({ cnpj: CNPJ, de: '2024-01-01', ate: '2025-12-31', liberadas: [8] }, p)!
    expect(r).toMatchObject({ itens: 1, compras: 1, foraDoEscopo: 2 })
  })

  it('empresa sem vitórias vem zerada', () => {
    expect(resumirEmpresa({ cnpj: '11222333000181', de: '2024-01-01', ate: '2025-12-31' }, p)).toMatchObject({ itens: 0, compras: 0, porMes: [] })
  })

  it('reconhece os nomes de modalidade do PNCP', () => {
    expect([idModalidade('Pregão - Eletrônico'), idModalidade('Pregão – Eletrônico Internacional'), idModalidade('Concorrência - Eletrônica'),
      idModalidade('Dispensa'), idModalidade('Inexigibilidade'), idModalidade('Credenciamento'), idModalidade('')]).toEqual([6, 6, 4, 8, 9, 12, null])
  })
})
