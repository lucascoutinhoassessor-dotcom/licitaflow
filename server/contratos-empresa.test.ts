import { describe, expect, it } from 'vitest'
import { contratosDoPeriodo, contratosEmpresaPncp, resumirContratosPncp } from './contratos-empresa.js'

const CNPJ = '11465173000100'
const contrato = (x: Record<string, unknown> = {}) => ({
  numero_controle_pncp: '03501541000191-2-000115/2026', title: 'Contrato nº 000168/2026', description: 'Kits escolares  para 2027',
  orgao_nome: 'MUNICIPIO DE RIBAS DO RIO PARDO', orgao_cnpj: '03501541000191', municipio_nome: 'Ribas do Rio Pardo', uf: 'MS',
  valor_global: 3141122.3, data_assinatura: '2026-11-16', data_publicacao_pncp: '2026-11-18T09:33:44', fornecedor_ni: CNPJ,
  modalidade_licitacao_nome: 'Pregão - Eletrônico', item_url: '/contratos/03501541000191/2026/115', cancelado: false, ...x,
})

describe('contratos da empresa no PNCP', () => {
  it('fica só com os deste CNPJ, no período, sem cancelados nem repetidos', () => {
    const lista = contratosDoPeriodo([
      contrato(),
      contrato(),                                                                        // repetido
      contrato({ numero_controle_pncp: 'B', fornecedor_ni: '99999999000199' }),            // o CNPJ só aparecia no texto
      contrato({ numero_controle_pncp: 'C', cancelado: true }),
      contrato({ numero_controle_pncp: 'D', data_assinatura: '2025-01-10' }),              // fora do período
      contrato({ numero_controle_pncp: 'E', data_assinatura: null, data_publicacao_pncp: '2026-12-08T10:00:00', fornecedor_ni: '11.465.173/0001-00' }),
    ], CNPJ, '2025-12-11', '2026-12-11')
    expect(lista.map((c) => c.numero_controle_pncp)).toEqual(['E', '03501541000191-2-000115/2026'])
  })

  it('resume valor, UFs, órgãos e meses, com link para o contrato no PNCP', () => {
    const r = resumirContratosPncp([
      contrato(),
      contrato({ numero_controle_pncp: 'X', valor_global: 500000, orgao_cnpj: '03342920000186', orgao_nome: 'MUNICIPIO DE CASSILANDIA', data_assinatura: '2026-12-08', item_url: 'javascript:alert(1)' }),
      contrato({ numero_controle_pncp: 'Y', valor_global: null, uf: 'GO', orgao_cnpj: '1', orgao_nome: 'MUNICIPIO DE PIRES DO RIO' }),
    ])
    expect(r).toMatchObject({ contratos: 3, valor: 3641122.3, semValor: 1 })
    expect(r.porUf).toEqual([{ uf: 'MS', contratos: 2, valor: 3641122.3 }, { uf: 'GO', contratos: 1, valor: 0 }])
    expect(r.orgaos[0]).toEqual({ nome: 'MUNICIPIO DE RIBAS DO RIO PARDO', uf: 'MS', contratos: 1, valor: 3141122.3 })
    expect(r.porMes.map((m) => m.mes)).toEqual(['2026-11', '2026-12'])
    expect(r.lista[0]).toMatchObject({ objeto: 'Kits escolares para 2027', url: 'https://pncp.gov.br/app/contratos/03501541000191/2026/115' })
    expect(r.lista[1].url).toBeNull()
  })

  it('lê as páginas até sair do período e avisa quando a busca falha no meio', async () => {
    const urls: string[] = []
    const pagina = (n: number, datas: string[]) => ({ ok: true, json: async () => ({ total: 250, items: datas.map((d, i) => contrato({ numero_controle_pncp: `${n}-${i}`, data_assinatura: d })) }) })
    const cheia = (d: string) => Array(100).fill(d)
    const fetcher = async (u: string) => {
      urls.push(u)
      return urls.length === 1 ? pagina(1, cheia('2026-11-01')) : pagina(2, cheia('2024-01-01'))
    }
    const r = await contratosEmpresaPncp(CNPJ, '2025-12-11', '2026-12-11', { fetcher: fetcher as never })
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain(`q=${CNPJ}`)
    expect(urls[0]).toContain('tipos_documento=contrato')
    expect(r).toMatchObject({ contratos: 100, incompleto: false })

    let chamadas = 0
    const falhaNaSegunda = async () => (++chamadas === 1 ? pagina(1, cheia('2026-11-01')) : { ok: false, json: async () => null })
    expect(await contratosEmpresaPncp(CNPJ, '2025-12-11', '2026-12-11', { fetcher: falhaNaSegunda as never })).toMatchObject({ contratos: 100, incompleto: true })
    await expect(contratosEmpresaPncp(CNPJ, '2025-12-11', '2026-12-11', { fetcher: (async () => ({ ok: false })) as never })).rejects.toMatchObject({ status: 502 })
  })
})
