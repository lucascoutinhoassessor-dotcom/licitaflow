import { describe, expect, it } from 'vitest'
import { separarListaCaixa } from './mercados'

const cab = ' Lista de Imóveis da Caixa;;Data de geração:;03/12/2026;;;;;;;\r\n N° do imóvel;UF;Cidade;Bairro;Endereço;Preço;Valor de avaliação;Desconto;Financiamento;Descrição;Modalidade de venda;Link de acesso\r\n\r\n'
const linha = (n: string, uf: string) => ` ${n} ;${uf} ;CIDADE ;BAIRRO ;RUA A ;100.000,00;150.000,00;33.33;Sim;Casa, 100 de área total;Venda Online;https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=${n}\r\n`

describe('lista nacional da CAIXA', () => {
  it('separa por estado mantendo o cabeçalho com a data de geração', () => {
    const r = separarListaCaixa(cab + linha('1444421729441', 'SP') + linha('8444411200837', 'AC') + linha('1444421729442', 'SP'))
    expect(r.map((x) => [x.uf, x.linhas])).toEqual([['AC', 1], ['SP', 2]])
    expect(r[1].texto).toContain('Data de geração:;03/12/2026')
    expect(r[1].texto).toContain('Link de acesso')
    expect(r[1].texto.match(/hdnimovel/g)).toHaveLength(2)
  })
  it('recusa arquivos que não são a lista da CAIXA', () => {
    expect(() => separarListaCaixa('<html>302 Found</html>')).toThrow()
    expect(() => separarListaCaixa(cab)).toThrow()
  })
})
