import { describe, expect, it } from 'vitest'
import { centavosSimulacao, simularDisputas } from './simuladorDisputas'

const base = { capital:2_500_000, reserva:500_000, custoInicial:400_000, valorContrato:650_000, custoFinal:50_000, prazo:90, meta:7 }

describe('simulador de um ciclo de contratos com reserva preservada', () => {
  it('converte a moeda brasileira em centavos exatos sem confundir separadores', () => {
    expect(centavosSimulacao(' 9.030.202,28 ')).toBe(903_020_228)
    expect(centavosSimulacao('13,1')).toBe(1310)
    expect(centavosSimulacao('0')).toBe(0)
    for(const invalido of ['','R$ 10,00','-1','2e3','1.10','1,012','1,000.24','1.234.567.890,00']) expect(centavosSimulacao(invalido)).toBeNull()
  })
  it('mostra o capital que falta e projeta só o lote viável', () => {
    expect(simularDisputas(base)).toMatchObject({limiteSimultaneo:5,quantidadeViavel:5,caixaNecessario:3_300_000,
      falta:800_000,prazo:90,desembolsoViavel:2_000_000,resultadoUnitario:200_000,resultadoProjetado:1_000_000})
  })
  it('não confunde capacidade com a meta menor nem roda ciclos fictícios a partir do prazo', () => {
    const curto = simularDisputas({...base,meta:2,prazo:1})
    const longo = simularDisputas({...base,meta:2,prazo:730})
    expect(curto).toMatchObject({limiteSimultaneo:5,quantidadeViavel:2,falta:0,resultadoProjetado:400_000})
    expect(longo).toEqual({...curto,prazo:730})
  })
  it('apresenta nenhum contrato viável se a reserva consumir o capital ou o capital for zero', () => {
    expect(simularDisputas({...base,capital:0})).toMatchObject({quantidadeViavel:0,falta:3_300_000,resultadoProjetado:0})
    expect(simularDisputas({...base,reserva:base.capital+1})).toMatchObject({quantidadeViavel:0,desembolsoViavel:0})
  })
  it('usa margem negativa ou zero em vez de supor que todo contrato dá lucro', () => {
    expect(simularDisputas({...base,valorContrato:400_000})).toMatchObject({resultadoProjetado:-250_000,margem:-0.125})
    expect(simularDisputas({...base,valorContrato:450_000})).toMatchObject({resultadoProjetado:0,margem:0})
  })
  it('rejeita zero indefinido, negativos, decimais em centavos ou na meta, e entradas extremas', () => {
    for (const invalido of [{custoInicial:0},{valorContrato:0},{capital:-1},{reserva:0.1},{custoFinal:Infinity},{meta:0},{meta:1.5},
      {meta:10_001},{prazo:0},{prazo:731},{valorContrato:100_000_000_000}]) expect(simularDisputas({...base,...invalido})).toBeNull()
  })
})
