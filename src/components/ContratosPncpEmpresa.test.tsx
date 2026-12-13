import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ContratosPncpEmpresa from './ContratosPncpEmpresa'
import type { ContratosPncpEmpresa as Dados } from '@/lib/analiseEmpresa'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: vi.fn() } } }))

const CNPJ = '09622995000105', DE = '2025-12-11', ATE = '2026-12-11'
function render(dados: Dados) {
  const qc = new QueryClient()
  qc.setQueryData(['contratos-pncp-empresa', CNPJ, DE, ATE], dados)
  return renderToStaticMarkup(<QueryClientProvider client={qc}><ContratosPncpEmpresa org="o1" cnpj={CNPJ} de={DE} ate={ATE} /></QueryClientProvider>)
}
const base: Dados = { cnpj: CNPJ, de: DE, ate: ATE, incompleto: false, contratos: 0, valor: 0, semValor: 0, porUf: [], orgaos: [], porMes: [], lista: [] }

it('mostra contagem, valor, estados, órgãos e cada contrato com link para o PNCP', () => {
  const html = render({ ...base, contratos: 2, valor: 1644400.38 + 50000, porUf: [{ uf: 'CE', contratos: 2, valor: 1694400.38 }],
    orgaos: [{ nome: 'MUNICIPIO DE MASSAPE', uf: 'CE', contratos: 2, valor: 1694400.38 }],
    lista: [{ controle: 'c1', titulo: 'Contrato 1', objeto: 'Material de expediente', orgao: 'MUNICIPIO DE MASSAPE', municipio: 'Massapê', uf: 'CE', modalidade: 'Pregão - Eletrônico', data: '2026-08-11', valor: 1644400.38, url: 'https://pncp.gov.br/app/contratos/1/2026/1' },
      { controle: 'c2', titulo: 'Contrato 2', objeto: '', orgao: 'MUNICIPIO DE MASSAPE', municipio: null, uf: 'CE', modalidade: null, data: '2026-01-02', valor: null, url: null }] })
  expect(html).toContain('Contratos publicados no PNCP')
  expect(html).toContain('CE (2)')
  expect(html).toContain('MUNICIPIO DE MASSAPE · Massapê/CE')
  expect(html).toContain('Material de expediente')
  expect(html).toContain('href="https://pncp.gov.br/app/contratos/1/2026/1"')
  expect(html).toContain('Valor não informado')
  expect(html).toContain('Incluem prefeituras e estados que usam outras plataformas')
})

it('diz quando não há contratos e quando a lista é parcial', () => {
  expect(render(base)).toContain('Nenhum contrato publicado no PNCP com este CNPJ')
  const parcial = render({ ...base, incompleto: true, contratos: 500, valor: 10, semValor: 3, lista: [{ ...{ controle: 'x', titulo: '', objeto: '', orgao: null, municipio: null, uf: null, modalidade: null, data: '2026-01-01', valor: 10, url: null } }] })
  expect(parcial).toContain('500+')
  expect(parcial).toContain('Os 1 mais recentes')
  expect(parcial).toContain('3 contrato(s) sem valor')
})
