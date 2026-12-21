import { describe, expect, it } from 'vitest'
import { tipoOportunidade } from './tipoOportunidade'

describe('tipo exibido nas oportunidades', () => {
  it('preserva a classificação oficial de Caturaí e mostra o conflito com o objeto', () => {
    const compra = {
      materialOuServico: 'M' as const,
      objetoCompra: 'ABERTURA DE CREDENCIAMENTO PARA PROFISSIONAL DE SAUDE EM REALZIAÇÃO DE ULTRASSONOGRAFIA PARA ATENDIMENTO NAS UBS DESSE MUNICIPIO',
    }
    expect(tipoOportunidade(compra)?.rotulo).toBe('Serviço no objeto · material no PNCP')
    expect(compra.materialOuServico).toBe('M')
  })

  it('mantém o tipo oficial de um fornecimento de equipamentos', () => {
    expect(tipoOportunidade({ materialOuServico: 'M', objetoCompra: 'Aquisição de aparelhos de ultrassonografia' })?.rotulo).toBe('Material')
  })
})
