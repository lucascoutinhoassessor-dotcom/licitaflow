import { describe, expect, it } from 'vitest'
import { escolherEstatistica, itemDoEdital, planilhaProposta, sugerirPreco, termoDeBusca, unidadeCurta } from './cotador'

describe('Cotador', () => {
  it('normaliza as unidades para comparar', () => {
    expect(unidadeCurta('UNIDADE (UN)')).toBe('UN')
    expect(unidadeCurta('METRO (METRO)')).toBe('M')
    expect(unidadeCurta('Caixa')).toBe('CX')
    expect(unidadeCurta('Resma')).toBe('RESMA')
    expect(unidadeCurta(null)).toBe('')
  })

  it('tira da descrição o termo para procurar no catálogo', () => {
    expect(termoDeBusca('CONECTOR UNIVERSAL DE ALUMÍNIO 10-1/10 AWG, COM 1 PARAFUSO')).toBe('conector universal aluminio')
    expect(termoDeBusca('Aquisição de papel A4, 75g, branco')).toBe('papel')
    expect(termoDeBusca('FIO COBRE SÓLIDO ISOLADO 1,5MM2')).toBe('fio cobre solido')
  })

  it('converte o item do edital em item do processo', () => {
    expect(itemDoEdital({ numeroItem: 3, descricao: 'Fio  cobre\n1,5mm', quantidade: 1000, unidadeMedida: 'METRO (METRO)', valorUnitarioEstimado: 2.5, materialOuServico: 'M', numeroGrupo: 0 }))
      .toMatchObject({ numero_item: 3, lote: null, descricao: 'Fio cobre 1,5mm', unidade: 'M', quantidade: 1000, valor_ref_unit: 2.5, origem: 'edital', catalogo_tipo: 'M' })
    expect(itemDoEdital({ numeroItem: 1, valorUnitarioEstimado: 10, orcamentoSigiloso: true }).valor_ref_unit).toBeNull()
  })

  it('usa o preço de mercado na mesma unidade do item, ou avisa que a unidade é outra', () => {
    const u = [{ unidade: 'CX', n: 50, minimo: 1, maximo: 9, media: 5, mediana: 5 }, { unidade: 'UNIDADE', n: 10, minimo: 1, maximo: 3, media: 2, mediana: 2 }]
    expect(escolherEstatistica(u, 'UN')).toMatchObject({ unidade: 'UNIDADE', mediana: 2, outra_unidade: false })
    expect(escolherEstatistica(u, 'KG')).toMatchObject({ unidade: 'CX', outra_unidade: true })
    expect(escolherEstatistica([], 'UN')).toBeNull()
  })

  it('sugere o preço e diz se o item é competitivo', () => {
    expect(sugerirPreco({ referencia: 100, mediana: 90, limite: 70 })).toMatchObject({ preco: 90, situacao: 'competitivo' })
    expect(sugerirPreco({ referencia: 100, mediana: 90, limite: 95 })).toMatchObject({ preco: 95, situacao: 'apertado' })
    expect(sugerirPreco({ referencia: 100, mediana: 90, limite: 110 })).toMatchObject({ preco: null, situacao: 'prejuizo' })
    expect(sugerirPreco({ referencia: 100, mediana: null, limite: null })).toMatchObject({ preco: 100, situacao: 'sem_custo' })
    expect(sugerirPreco({ referencia: null, mediana: 50, limite: null })).toMatchObject({ preco: 50, situacao: 'sem_custo' })
    expect(sugerirPreco({ referencia: null, mediana: null, limite: 10 })).toMatchObject({ preco: null, situacao: 'sem_dados' })
    expect(sugerirPreco({ referencia: 100, mediana: 90, limite: 110 }).texto).toContain('10%')
  })

  it('monta a planilha da proposta para o Excel', () => {
    const csv = planilhaProposta({ empresa: 'Ana LTDA', cnpj: '12345678000190', processo: 'Pregão nº 45/2026', orgao: 'Prefeitura' },
      [{ numero_item: 1, lote: null, descricao: 'Papel; A4 "branco"', unidade: 'RESMA', quantidade: 10, marca_modelo: '=CMD()', preco: 24.5 },
        { numero_item: 2, lote: null, descricao: 'Caneta', unidade: 'UN', quantidade: 3, marca_modelo: null, preco: null }])
    expect(csv.startsWith('﻿PROPOSTA DE PREÇOS;Pregão nº 45/2026')).toBe(true)
    expect(csv).toContain('CNPJ;12.345.678/0001-90')
    expect(csv).toContain('1;;"Papel; A4 ""branco""";RESMA;10;\'=CMD();24,50;245,00')
    expect(csv).toContain(';;;;;;TOTAL GERAL;245,00')
  })
})

describe('unidades e comparação com o órgão', () => {
  it('normaliza siglas da fonte e nomes do edital', async () => {
    const { unidadeCurta, capacidadeDaUnidade, comparacaoOrgao } = await import('./cotador')
    expect(['Frasco-Ampola', 'FR-AM', 'FRASCO'].map(unidadeCurta)).toEqual(['FR', 'FR', 'FR'])
    expect(['BOBINA 5000', 'BOB'].map(unidadeCurta)).toEqual(['BOB', 'BOB'])
    expect(['Comprimido', 'CPR', 'AMPOLA', 'AM', 'metro quadrado', 'M2'].map(unidadeCurta)).toEqual(['COMP', 'COMP', 'AMP', 'AMP', 'M2', 'M2'])
    expect(capacidadeDaUnidade('BOBINA 5000')).toBe(5000)
    expect(capacidadeDaUnidade('UN')).toBeNull()
    expect(comparacaoOrgao(33.5, 33)).toBe('Valor do órgão 1,5% acima da mediana do mercado')
    expect(comparacaoOrgao(30, 33)).toBe('Valor do órgão 9,1% abaixo da mediana do mercado')
    expect(comparacaoOrgao(null, 33)).toBeNull()
  })
})

describe('cotação personalizada', () => {
  it('compõe o preço mínimo com impostos, despesas, frete e margem', async () => {
    const { precoMinimo, margemLiquida } = await import('./cotador')
    expect(precoMinimo(80, 20, null)).toBe(100) // como antes: custo ÷ (1 − margem)
    expect(precoMinimo(80, null, null)).toBeNull()
    expect(precoMinimo(100, null, { impostos_pct: 6, despesas_pct: 4, frete_pct: 10, margem_pct: 10 })).toBe(137.5)
    expect(precoMinimo(100, 20, { impostos_pct: 6, despesas_pct: 4, margem_pct: 10 })).toBe(142.8571) // margem do item vale no lugar da padrão
    expect(precoMinimo(100, 90, { impostos_pct: 10 })).toBeNull()
    expect(margemLiquida(137.5, 100, { impostos_pct: 6, despesas_pct: 4, frete_pct: 10 })).toBe(10)
  })
  it('calcula a chance de vencer pelos preços que venceram', async () => {
    const { chanceDeVencer } = await import('./cotador')
    const d: [number, number][] = [[10, 1], [12, 1], [14, 1], [16, 1]]
    expect(chanceDeVencer(d, 9)).toBe(1)
    expect(chanceDeVencer(d, 13)).toBe(0.5)
    expect(chanceDeVencer(d, 12)).toBe(0.63)
    expect(chanceDeVencer(d, 20)).toBe(0)
    expect(chanceDeVencer(null, 10)).toBeNull()
  })
  it('recomenda abertura, alvo, piso e lance para a empresa', async () => {
    const { cotarItem } = await import('./cotador')
    const mercado = { unidade: 'UN', n: 4, amostra: 4, minimo: 10, maximo: 16, media: 13, mediana: 13, referencia: 13, p75: 15, consultado_em: '', distribuicao: [[10, 1], [12, 1], [14, 1], [16, 1]] as [number, number][] }
    expect(cotarItem({ valorOrgao: 18, mercado, custo: 8, margem: 10, parametros: { impostos_pct: 10 } })).toMatchObject({ abertura: 18, alvo: 13, piso: 10, lance: 13, chance_piso: 0.88, situacao: 'competitivo' })
    expect(cotarItem({ valorOrgao: 18, mercado, custo: 12, margem: 10, parametros: { impostos_pct: 10 } }).situacao).toBe('apertado')
    expect(cotarItem({ valorOrgao: 18, mercado, custo: 13, margem: 10, parametros: { impostos_pct: 10 } }).situacao).toBe('dificil')
    expect(cotarItem({ valorOrgao: 12, mercado, custo: 13, margem: 10, parametros: null })).toMatchObject({ situacao: 'acima_teto', lance: null })
    expect(cotarItem({ valorOrgao: null, mercado, custo: null, margem: null }).situacao).toBe('sem_custo')
    expect(cotarItem({ valorOrgao: null, mercado, custo: null, margem: null }).abertura).toBe(15)
    expect(cotarItem({ valorOrgao: null, mercado: null, custo: 5, margem: 10 }).situacao).toBe('sem_dados')
    // Alvo nunca passa do valor do órgão.
    expect(cotarItem({ valorOrgao: 11, mercado, custo: null, margem: null }).alvo).toBe(11)
  })
})
