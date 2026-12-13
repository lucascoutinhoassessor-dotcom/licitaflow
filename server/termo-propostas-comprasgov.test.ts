import { describe, expect, it } from 'vitest'
import { propostasNoTermoComprasGov } from './termo-propostas-comprasgov.js'
const t = (str: string, x = 26) => ({ str, x })
const cab = [t('TERMO DE JULGAMENTO'), t('UASG 925543 - Órgão'), t('PREGÃO 90007/2026', 480)]
const linhas = [
  ...cab, t('Propostas do Item 11'), t('Situação', 512),
  t('42.923.049/0002-47 - ALFA'), t('LTDA'), t('Benefício Me/Epp: Sim'), t('R$ 12,5000 (unitário)', 390), t('desclassificada', 505),
  t('11.222.333/0001-81 - BETA LTDA'), t('Benefício Me/Epp: Sim'), t('inabilitada', 505),
  t('33.000.167/0001-01 - GAMA LTDA'), t('Benefício Me/Epp: Não'), t('desclassificada', 100),
  t('Lances do Item 11'), t('95.644.589/0001-07 - FORA'), t('habilitado', 515),
]
describe('termo oficial de propostas', () => {
  it('lê só a situação na coluna do fornecedor e deixa posições sem valor', () => {
    const r = propostasNoTermoComprasGov([linhas], () => true, '92554305900072026')
    expect(r).toMatchObject([{ fonte:'termo-comprasgov', tipo:'item', numero:11, empresas:[
      { nome:'ALFA LTDA', situacao:'desclassificacao', valor:12.5, motivo:null },
      { nome:'BETA LTDA', situacao:'inabilitacao' },
      { nome:'GAMA LTDA', situacao:'participou' },
    ] }])
    expect(r?.[0]?.empresas.every(e => !('colocacao' in e))).toBe(true)
  })
  it('rejeita termo associado a uma compra diferente', () => {
    expect(() => propostasNoTermoComprasGov([linhas], () => true, '92554305900082026')).toThrow('outra compra')
  })
  it('não atribui o resultado do grupo a um item', () => {
    const lote = [...cab, t('Propostas do Grupo G1'), ...linhas.slice(4)]
    expect(propostasNoTermoComprasGov([lote], () => true, '92554305900072026')).toMatchObject([{ tipo:'grupo', numero:1 }])
  })
})
