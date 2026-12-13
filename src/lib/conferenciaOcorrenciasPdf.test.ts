import { describe, expect, it } from 'vitest'
import { indiciosNaPagina } from './conferenciaOcorrenciasPdf'

const cnpj = '11222333000181'

describe('triagem local de texto do PDF da empresa', () => {
  it.each(['11.222.333/0001-81', '11222333000181', '11.222.333/\n0001-81'])('aceita CNPJ exato %s e termos com acentos', valor => {
    expect(indiciosNaPagina(`Fornecedor ${valor}; decisão de INABILITAÇÃO.`, cnpj)).toEqual({ temCnpj: true, temTermo: true })
  })
  it('tolera quebra de texto na palavra entre linhas sem inventar dígitos', () => {
    expect(indiciosNaPagina('CPF/CNPJ 11.222.333/OOO1-81; desclassi-\n ficação', cnpj)).toEqual({ temCnpj: false, temTermo: true })
  })
  it('não confunde resultado de homologação ou habilitado com ocorrência', () => {
    expect(indiciosNaPagina('Homologado para 11.222.333/0001-81. Habilitado.', cnpj)).toEqual({ temCnpj: true, temTermo: false })
  })
  it('não trata outro CNPJ nem números mais longos como sendo o CNPJ analisado', () => {
    expect(indiciosNaPagina('Desclassificada: 11222333000182; 911222333000181; 112223330001812', cnpj)).toEqual({ temCnpj: false, temTermo: true })
  })
  it('não faz aproximação por nome ou funde dígitos com texto entre eles', () => {
    expect(indiciosNaPagina('Empresa Fictícia itens 11.222, subtotal 333, 0001-81', cnpj)).toEqual({ temCnpj: false, temTermo: false })
  })
  it('não declara vínculo: negativa ou justificativa podem conter o mesmo termo', () => {
    expect(indiciosNaPagina('Nenhuma inabilitação foi registrada; 11.222.333/0001-81 está habilitado.', cnpj)).toEqual({ temCnpj: true, temTermo: true })
  })
})
