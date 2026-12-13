import { describe, expect, it } from 'vitest'
import { homologacoesNoPeriodo } from './homologacoes-confirmadas.js'

const cnpj = '01146871000180', de = '2025-12-09', ate = '2026-12-09'
const controle = '59593430000107-1-000038/2026'
const item = (numeroItemPncp: number, extra = {}) => ({
  niFornecedor: cnpj, numeroItemPncp, idContratacaoPNCP: controle, idCompra: '93284507000302026',
  situacaoCompraItemResultadoId: 1, ordemClassificacaoSrp: 1, dataResultadoPncp: '2026-10-26T00:00:00',
  valorTotalHomologado: 10.23, ...extra,
})
describe('lista de homologações confirmadas', () => {
  it('soma somente itens únicos da empresa, dentro do período, por compra', () => {
    const x = homologacoesNoPeriodo([item(1), item(1,{idContratacaoPNCP:'59593430000107-1-38/2026'}), item(4,{valorTotalHomologado:12.86}), item(2,{ niFornecedor:'11111111000191' }), item(5,{dataResultadoPncp:'2026-12-10'}), item(6,{dataResultadoPncp:'2025-12-08'}), item(7,{dataResultadoPncp:'2026-02-30'})],cnpj,de,ate)
    expect(x).toEqual([{controle,numero:'00030/2026',data:'2026-10-26',valor:23.09,itens:[{item:1,data:'2026-10-26',valor:10.23},{item:4,data:'2026-10-26',valor:12.86}]}])
  })
  it('exclui cancelados, reservas, status ambíguo e referências conflitantes', () => {
    const x = homologacoesNoPeriodo([item(1,{situacaoCompraItemResultadoId:2}),item(2,{dataCancelamentoPncp:'2026-10-26'}),item(3,{ordemClassificacaoSrp:2}),item(4,{reservaRemanescenteId:2}),item(5,{situacaoCompraItemResultadoId:null}),item(6,{numeroControlePNCPCompra:'59593430000107-1-000039/2026'}),item(7,{situacaoCompraItemId:4})],cnpj,de,ate)
    expect(x).toEqual([])
  })
  it('valor ausente ou em conflito nunca vira zero nem total parcial', () => {
    const x = homologacoesNoPeriodo([item(1),item(1,{valorTotalHomologado:5}),item(2,{valorTotalHomologado:null}),item(3,{valorTotalHomologado:25})],cnpj,de,ate)
    expect(x[0]?.valor).toBeNull()
    expect(x[0]?.itens.map(i=>i.valor)).toEqual([null,null,25])
  })
})
