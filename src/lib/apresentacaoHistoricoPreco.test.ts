import { describe, expect, it } from 'vitest'
import { nomeCurtoPreco, rotaCompraCompleta, rotaEditalHistorico } from './apresentacaoHistoricoPreco'

describe('apresentação no histórico', () => {
  it('usa o nome oficial curto em vez da ficha longa e não confunde o PDM com a descrição oficial curta', () => {
    expect(nomeCurtoPreco({ descricao: ' Notebook  Tipo II ', nomePdm: 'NOTEBOOK' })).toBe('Notebook Tipo II')
    expect(nomeCurtoPreco({ descricao: 'NOTEBOOK: ' + 'especificação '.repeat(30), nomePdm: 'NOTEBOOK' })).toBe('NOTEBOOK')
    expect(nomeCurtoPreco({ descricao: 'Papel: ' + 'especificação '.repeat(30) })).toBe('Papel')
    expect(nomeCurtoPreco({ descricao: '' })).toBe('Nome não informado')
  })
  it('respeita o número do item no portal sem supor lote nem outro tipo de controle', () => {
    expect(rotaCompraCompleta({ idCompra: '98166105900192026', numeroItem: 6 })).toBe('/app/compras/98166105900192026?itemPortal=6')
    expect(rotaCompraCompleta({ idCompra: '98166105900192026', numeroItem: null })).toBe('/app/compras/98166105900192026')
    expect(rotaCompraCompleta({ idCompra: '90019/2026', numeroItem: 6 })).toBeNull()
    expect(rotaEditalHistorico('08109126000100-1-000286/2026')).toBe('/app/oportunidades/08109126000100/2026/286')
    for (const invalido of [null, '90019/2026', '08109126000100-2-000286/2026', '08109126000100-1-000000/2026']) expect(rotaEditalHistorico(invalido)).toBeNull()
  })
})
