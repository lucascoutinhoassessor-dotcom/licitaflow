import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CoberturaOcorrencias } from './AnaliseEmpresaDetalhe'
import { idCompraParaAta } from '@/lib/analiseEmpresa'
import type { AtasEmpresa } from '@/lib/atas'

vi.mock('@/lib/supabase', () => ({ supabase: {}, fetchComSessao: vi.fn() }))

const compra = '17303906900022025'
const controle = '12345678000199-1-175/2026'
const dados: AtasEmpresa = { cnpj: '11222333000181', comprasConsultadas: 1, comAta: 0, ocorrencias: [] }

describe('ocorrências por empresa', () => {
  it('expõe a lacuna e oferece caminho para a compra e a ata', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/">
      <CoberturaOcorrencias dados={{ ...dados, coberturaPncp: [{ controle, estado: 'sem_documento' }] }} reconsultar={null} compraPorControle={new Map([[controle, compra]])} />
    </StaticRouter>)
    expect(html).toContain('Sem ata lida, faltam dados')
    expect(html).toContain('Importar ata ou termo de julgamento')
    expect(html).toContain(`/app/compras/${compra}`)
  })

  it('exibe a ocorrência e a fonte importada mesmo com zero atas do PNCP', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/">
      <CoberturaOcorrencias dados={{ ...dados, ocorrencias: [{
        tipo: 'inabilitacao', cnpj: dados.cnpj, empresa: 'Exemplo Ltda', itens: 'Item 3', data: null,
        idCompra: compra, numeroItem: 3, numeroItemPortal: true,
        motivo: 'Documento não apresentado.', documento: 'Termo de julgamento.pdf', url: null,
      }] }} reconsultar={null} />
    </StaticRouter>)
    expect(html).toContain('Documento não apresentado.')
    expect(html).toContain('Termo de julgamento.pdf')
    expect(html).toContain(`/app/compras/${compra}?itemPortal=3`)
    expect(html).not.toContain('Sem ata lida, faltam dados')
  })

  it('extrai o código do link oficial sem aceitar qualquer domínio ou rota', () => {
    expect(idCompraParaAta(compra)).toBe(compra)
    expect(idCompraParaAta(`https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra/item/2?compra=${compra}`)).toBe(compra)
    expect(idCompraParaAta(`https://exemplo.com/?compra=${compra}`)).toBeNull()
    expect(idCompraParaAta(`https://cnetmobile.estaleiro.serpro.gov.br/outra-rota?compra=${compra}`)).toBeNull()
  })
})

it('exibe dois blocos de motivos e não mistura CNPJs nem resultado sem relação', () => {
  const base = { cnpj: dados.cnpj, empresa: 'Empresa Exemplo', itens: 'Item 4', data: null, documento: 'Termo', url: null }
  const html = renderToStaticMarkup(<StaticRouter location="/">
    <CoberturaOcorrencias dados={{ ...dados, ocorrencias: [
      { ...base, tipo: 'desclassificacao', motivo: 'Marca divergente.' },
      { ...base, tipo: 'inabilitacao', motivo: 'Atestado ausente.' },
      { ...base, cnpj: '19131243000197', tipo: 'inabilitacao', motivo: 'Outra empresa.' },
      { ...base, tipo: 'sem_proposta', motivo: 'Sem disputa.' },
    ] }} reconsultar={null} />
  </StaticRouter>)
  expect(html.split('aria-label="Desclassificações"')[1].split('aria-label="Inabilitações"')[0]).toContain('Marca divergente.')
  expect(html.split('aria-label="Inabilitações"')[1]).toContain('Atestado ausente.')
  expect(html).not.toContain('Outra empresa.')
  expect(html).not.toContain('Sem disputa.')
})
