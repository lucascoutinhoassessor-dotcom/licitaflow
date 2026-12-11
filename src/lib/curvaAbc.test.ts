import { describe, expect, it } from 'vitest'
import { curvaAbc, melhorBase, planilhaCurvaAbc, type ItemAbc } from './curvaAbc'

const item = (n: number, total: number, extra: Partial<ItemAbc> = {}): ItemAbc => ({ id: 'i' + n, numero_item: n, lote: null, descricao: `Item ${n}`, unidade: 'UN', quantidade: 1, valor_ref_unit: total, ...extra })

describe('curva ABC', () => {
  const itens = [item(1, 500), item(2, 300), item(3, 100), item(4, 60), item(5, 30), item(6, 10)]
  it('ordena pelo valor e classifica 80/15/5', () => {
    const c = curvaAbc(itens, 'orgao')
    expect(c.total).toBe(1000)
    expect(c.linhas.map((l) => `${l.item.numero_item}${l.classe}`)).toEqual(['1A', '2A', '3B', '4B', '5C', '6C'])
    expect(c.linhas[1].acumulado).toBe(80)
    expect(c.resumo.find((r) => r.classe === 'A')).toMatchObject({ itens: 2, valor: 800, pctValor: 80 })
  })
  it('o item que cruza os 80% fica na classe A', () => {
    const c = curvaAbc([item(1, 700), item(2, 200), item(3, 100)], 'orgao')
    expect(c.linhas.map((l) => l.classe)).toEqual(['A', 'A', 'B'])
  })
  it('usa quantidade × unitário e separa itens sem valor', () => {
    const c = curvaAbc([item(1, 10, { quantidade: 100 }), item(2, 900), item(3, 0), item(4, 5, { quantidade: 0 })], 'orgao')
    expect(c.linhas[0].item.numero_item).toBe(1)
    expect(c.linhas[0].total).toBe(1000)
    expect(c.semValor.map((i) => i.numero_item)).toEqual([3, 4])
  })
  it('escolhe a base com mais itens valorados', () => {
    expect(melhorBase([item(1, 0, { preco_proposto_unit: 5 }), item(2, 0, { preco_proposto_unit: 7 })])).toBe('proposta')
    expect(melhorBase(itens)).toBe('orgao')
  })
  it('gera a planilha com resumo e linhas, sem virar fórmula no Excel', () => {
    const csv = planilhaCurvaAbc({ processo: '90001/2026', orgao: 'Prefeitura' }, curvaAbc([...itens, item(7, 0, { descricao: '=SOMA(A1)' })], 'orgao'))
    expect(csv).toContain('Classe;Itens;% dos itens;Valor (R$);% do valor')
    expect(csv).toContain('A;2;33,3;800,00;80,0')
    expect(csv).toContain('1;A;1;;Item 1;UN;1;500,00;500,00;50,00;50,00')
    expect(csv).toContain("'=SOMA(A1)")
  })
})
