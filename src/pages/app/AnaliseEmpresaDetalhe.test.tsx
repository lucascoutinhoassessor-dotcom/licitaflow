import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CoberturaOcorrencias } from './AnaliseEmpresaDetalhe'
import { idCompraParaAta } from '@/lib/analiseEmpresa'
import type { AtasEmpresa } from '@/lib/atas'

vi.mock('@/lib/supabase', () => ({ supabase: {}, fetchComSessao: vi.fn() }))

const compra = '17303906900022025'
const dados: AtasEmpresa = { cnpj: '11222333000181', ocorrencias: [] }
const html = (d: AtasEmpresa) => renderToStaticMarkup(<StaticRouter location="/">
  <CoberturaOcorrencias dados={d} reconsultar={<button>Repetir</button>} />
</StaticRouter>)

describe('ocorrências por empresa', () => {
  it('exibe botões e distingue ausência de registro de consulta parcial', () => {
    const h = html({ ...dados, consultaParcial: true })
    expect(h).toContain('Desclassificações')
    expect(h).toContain('Inabilitações')
    expect(h).toContain('A consulta está incompleta')
    expect(h).toContain('Sem registros confirmados')
    expect(h).not.toMatch(/0 ocorrência|>0<|Buscar ocorrências confirmadas/)
    expect(h).toContain('Isso não significa que não houve ocorrências')
    expect(h).toContain('pode incluir decisões de fora do período selecionado')
    expect(h).not.toContain('Importar ata')
  })

  it('mostra cobertura limitada sem pedir nova tentativa por um arquivo ilegível', () => {
    const h = html({ ...dados, consultaParcial: true, cobertura: { semAtaDeDecisao: true, arquivoNaoInterpretado: true, novaTentativaUtil: false } })
    expect(h).toContain('Não localizamos ata ou termo de julgamento')
    expect(h).toContain('Alguns arquivos não puderam ser lidos')
    expect(h).not.toMatch(/Repetir|falha temporária/)
    expect(h).toContain('Sem registros confirmados')
  })

  it('conta os dois tipos separadamente; a tabela e a rota exibem só o CNPJ e o tipo selecionado', () => {
    const base = { cnpj: dados.cnpj, itens: 'Item 3', data: null, idCompra: compra, numeroItem: 3, numeroItemPortal: true }
    const exemploInterno = { ...base, documento: 'private-extrator.pdf', url: 'https://fonte.example/doc.pdf' }
    const h = html({ ...dados, ocorrencias: [
      { ...exemploInterno, tipo: 'desclassificacao', motivo: 'Marca divergente.' },
      { ...base, tipo: 'inabilitacao', motivo: 'Atestado ausente.' },
      { ...base, tipo: 'inabilitacao', itens:'Item 9', motivo: 'Documento ausente.' },
      { ...base, cnpj: '19131243000197', tipo: 'desclassificacao', motivo: 'Outro CNPJ.' },
    ] })
    expect(h).toMatch(/Desclassificações<span [^>]+>1<\/span>/)
    expect(h).toMatch(/Inabilitações<span [^>]+>2<\/span>/)
    expect(h).toContain('Marca divergente.')
    expect(h).toContain('1 ocorrência confirmada')
    expect(h).toContain('Buscar ocorrências confirmadas')
    expect(h).toContain('/app/compras/' + compra + '?itemPortal=3')
    expect(h).not.toMatch(/Atestado ausente|Outro CNPJ|private-extrator|fonte\.example/)
  })

  it('não exibe zero quando a única decisão é do outro tipo', () => {
    const h = html({ ...dados, ocorrencias: [{ cnpj: dados.cnpj, tipo: 'inabilitacao', itens: 'Item 2', data: '10/12/2025', motivo: 'Documento ausente.' }] })
    expect(h).toMatch(/Inabilitações<span [^>]+>1<\/span>/)
    expect(h).not.toMatch(/Desclassificações<span|0 ocorrência/)
    expect(h).toContain('Desclassificações · Sem registros confirmados')
  })

  it('extrai o código do link oficial sem aceitar outro domínio ou rota', () => {
    expect(idCompraParaAta(compra)).toBe(compra)
    expect(idCompraParaAta('https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento-compra/item/2?compra=' + compra)).toBe(compra)
    expect(idCompraParaAta('https://exemplo.com/?compra=' + compra)).toBeNull()
    expect(idCompraParaAta('https://cnetmobile.estaleiro.serpro.gov.br/outra-rota?compra=' + compra)).toBeNull()
  })
})
