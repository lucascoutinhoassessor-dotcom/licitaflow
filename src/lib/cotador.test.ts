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
  it('preserva a embalagem do edital no item importado e não confunde m² com conteúdo', async () => {
    const { capacidadeDaUnidade } = await import('./cotador')
    expect(itemDoEdital({ numeroItem: 1, unidadeMedida: 'CAIXA C/100', valorUnitarioEstimado: 0 }).unidade).toBe('CAIXA C/100')
    expect(capacidadeDaUnidade('M2')).toBeNull()
    expect(capacidadeDaUnidade('CAIXA C/ 1.000')).toBeNull()
    expect(capacidadeDaUnidade('CAIXA C/ 20 x 2')).toBeNull()
  })
  const mercado = { unidade: 'UN', n: 4, amostra: 4, compras_distintas: 4, metodo: 'ponderado-v3', minimo: 10, maximo: 16, media: 13, mediana: 13, referencia: 13, p75: 15, consultado_em: '', distribuicao: [[10, 1], [12, 1], [14, 1], [16, 1]] as [number, number][] }
  it('baseia alvo, abertura e lance no histórico, e não substitui pelo piso ou teto', async () => {
    const { cotarItem } = await import('./cotador')
    expect(cotarItem({ mercado, custo: 8, margem: 10, parametros: { impostos_pct: 10 } })).toMatchObject({ abertura: 15, alvo: 13, piso: 10, lance: 13, chance_piso: 0.88, situacao: 'competitivo' })
    expect(cotarItem({ mercado, custo: 12, margem: 10, parametros: { impostos_pct: 10 } })).toMatchObject({ abertura: 15, alvo: 13, piso: 15, lance: null })
    expect(cotarItem({ mercado, custo: 13, margem: 10, parametros: { impostos_pct: 10 } })).toMatchObject({ abertura: null, alvo: 13, piso: 16.25, lance: null, situacao: 'dificil' })
    expect(cotarItem({ mercado, custo: 13, margem: 10, tetoConfirmado: 12 })).toMatchObject({ abertura: null, alvo: 13, lance: null, situacao: 'acima_teto' })
    expect(cotarItem({ mercado, custo: null, margem: null, tetoConfirmado: 11 })).toMatchObject({ abertura: null, alvo: 13, lance: null })
    expect(cotarItem({ mercado, custo: null, margem: null, tetoConfirmado: 14 })).toMatchObject({ abertura: 13, alvo: 13, lance: 13 })
    expect(cotarItem({ mercado, custo: null, margem: null })).toMatchObject({ abertura: 15, alvo: 13, situacao: 'sem_custo' })
  })
  it('não recomenda com histórico ausente, antigo, inválido, incompatível ou com poucas compras distintas', async () => {
    const { cotarItem } = await import('./cotador')
    for (const base of [null, { ...mercado, metodo: 'ponderado-v2' }, { ...mercado, referencia: Infinity }, { ...mercado, outra_unidade: true }, { ...mercado, compras_distintas: 2 }]) {
      expect(cotarItem({ mercado: base, custo: 5, margem: 10 })).toMatchObject({ alvo: null, abertura: null, lance: null, piso: 5.56, situacao: 'sem_dados' })
    }
  })
  it('aplica só sugestão comprovada em item sem preço e exporta o preço definido pelo usuário', async () => {
    const { sugerirPreenchimento } = await import('./cotador')
    const item = { numero_item: 1, lote: null, descricao: 'Notebook', unidade: 'UN', quantidade: 2, marca_modelo: null, custo_unit: 8, margem_min_pct: 10 }
    expect(sugerirPreenchimento({ ...item, mercado })).toBe(15)
    expect(sugerirPreenchimento({ ...item, mercado, preco_proposto_unit: 12 })).toBeNull()
    expect(sugerirPreenchimento({ ...item, mercado: null })).toBeNull()
    expect(planilhaProposta({ empresa: 'Teste', cnpj: '', processo: '', orgao: null }, [{ ...item, preco: 12 }])).toContain('1;;Notebook;UN;2;;12,00;24,00')
  })
})
