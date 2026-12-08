import { describe, expect, it } from 'vitest'
import { aderencia, faltam, identificacaoRadar, lerPalavras, lerValor, linkSugestao } from './radar'
import type { CompraPNCP } from './pncp'

describe('Radar', () => {
  it('classifica a aderência pela pontuação', () => {
    expect(aderencia(80).rotulo).toBe('Aderência alta')
    expect(aderencia(60).rotulo).toBe('Aderência média')
    expect(aderencia(25).rotulo).toBe('Aderência baixa')
  })

  it('lê a lista de palavras-chave sem repetidas', () => {
    expect(lerPalavras('papel, toner; Papel\ncartucho de tinta,  a ')).toEqual(['papel', 'toner', 'cartucho de tinta'])
  })

  it('lê valores em reais', () => {
    expect(lerValor('50.000,00')).toBe(50000)
    expect(lerValor('1500')).toBe(1500)
    expect(lerValor('1500,50')).toBe(1500.5)
    expect(lerValor('1500.50')).toBe(1500.5)
    expect(lerValor('1.500')).toBe(1500)
    expect(lerValor('1.2.3')).toBeUndefined()
    expect(lerValor('1e3')).toBeUndefined()
    expect(lerValor('')).toBeNull()
    expect(lerValor('abc')).toBeUndefined()
  })

  it('mostra quanto tempo falta para o prazo', () => {
    const agora = Date.parse('2026-11-23T12:00:00Z')
    expect(faltam('2026-11-26T13:00:00Z', agora)).toBe('Faltam 3 dias')
    expect(faltam('2026-11-24T13:00:00Z', agora)).toBe('Falta 1 dia')
    expect(faltam('2026-11-23T20:00:00Z', agora)).toBe('Encerra hoje')
  })
  it('link da recomendação abre o Radar na organização, empresa e sugestão', () => {
    const url = new URL(linkSugestao({ id: 42, org_id: 'org-1', empresa_id: 'emp-2' }), 'https://x')
    expect(url.pathname).toBe('/app/agentes/radar')
    expect(Object.fromEntries(url.searchParams)).toEqual({ org: 'org-1', empresa: 'emp-2', sugestao: '42' })
  })
})

describe('identificação das sugestões', () => {
  const controle = '28645794000160-1-000104/2026'
  const compra: CompraPNCP = {
    numeroControlePNCP: controle, numeroCompra: '51', processo: '550/2026', anoCompra: 2026, sequencialCompra: 104,
    modalidadeId: 6, modalidadeNome: 'Pregão eletrônico', objetoCompra: 'Aquisição de mobiliário',
    orgaoEntidade: { cnpj: '28645794000160', razaoSocial: 'Município de Cantagalo' },
    unidadeOrgao: { municipioNome: 'Cantagalo', ufSigla: 'RJ' },
    valorTotalEstimado: null, dataPublicacaoPncp: null, dataAberturaProposta: null, dataEncerramentoProposta: null,
  }
  it('separa o número do Comprasnet do número de processo e do sequencial PNCP', () => {
    const oficial = { ...compra, linkSistemaOrigem: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/public/compras/acompanhamento?compra=12345605000512026' }
    expect(identificacaoRadar({ compra: oficial, controle })).toEqual({ numero: '00051/2026', processo: '550/2026', pncp: controle, rota: '/app/oportunidades/28645794000160/2026/104', portal: 'Comprasnet', comprasnet: oficial })
  })
  it('mostra o número da fonte sem criar botões de cópia para outro portal', () => {
    const outro = { ...compra, usuarioNome: 'comprasnet', linkSistemaOrigem: 'https://licitanet.com.br/?compra=12345605000512026' }
    expect(identificacaoRadar({ compra: outro, controle })).toMatchObject({ numero: '51', portal: 'Licitanet', comprasnet: null })
  })
  it('mantém o edital acessível mesmo sem a cópia da compra, sem inventar números', () => {
    expect(identificacaoRadar({ compra: null, controle })).toEqual({ numero: null, processo: null, portal: null, comprasnet: null, pncp: controle, rota: '/app/oportunidades/28645794000160/2026/104' })
    expect(identificacaoRadar({ compra: null, controle: 'inválido' }).rota).toBeNull()
  })
})
