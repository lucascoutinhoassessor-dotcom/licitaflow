import { describe, expect, it } from 'vitest'
import { registrarRodadaProgramada, situacaoRodadasProgramadas } from './turso-rodadas.js'
import { MODALIDADES } from './turso.js'

const hoje = '20261209'
const utc = (hora: string) => new Date(`2026-12-09T${hora}:00Z`)
const paginaFinal = (modalidade: number, extra = {}) => ({ etapa: 'atualizacao', modalidade, dia: hoje, fimDaLista: true, ...extra })

describe('sete rodadas de conferência do coletor automático', () => {
  it('armazenamento separa os sete horários de Brasília e mantém um registro por janela', () => {
    let bruto: string | null = null
    // Em UTC: 1h de Brasília é 04:00 e 22h é 01:00 do dia seguinte (ainda 09/12 em Brasília).
    const horarios = ['04:00','10:00','13:00','16:00','19:00','22:00'].map(utc).concat(new Date('2026-12-10T01:00:00Z'))
    for (const hora of horarios) {
      for (let i = 0; i < MODALIDADES.length; i += 2) {
        bruto = registrarRodadaProgramada(bruto, hora, MODALIDADES.slice(i, i + 2).map(m => paginaFinal(m)), MODALIDADES, hora) ?? bruto
      }
      expect(registrarRodadaProgramada(bruto, hora, MODALIDADES.map(m => paginaFinal(m)), MODALIDADES)).toBeNull()
    }
    const r = situacaoRodadasProgramadas(bruto, new Date('2026-12-10T02:30:00Z'), MODALIDADES)
    expect(r.map(x => x.hora)).toEqual([1,7,10,13,16,19,22])
    expect(r.every(x => x.estado === 'concluida' && x.consultadas === 13)).toBe(true)
  })
  it('ignora consulta parcial, falha, dado do dia anterior e etapa que não é atualização', () => {
    const bruto = registrarRodadaProgramada(undefined, utc('13:42'), [
      paginaFinal(6), paginaFinal(6), paginaFinal(8,{ erro: 'fonte' }), paginaFinal(4,{ fimDaLista: false }), paginaFinal(5,{ dia: '20261208' }), paginaFinal(7,{ etapa: 'carga' }),
    ], MODALIDADES, utc('13:43'))
    expect(situacaoRodadasProgramadas(bruto, utc('13:44'), MODALIDADES)[2]).toMatchObject({hora:10,estado:'em_andamento',consultadas:1})
    expect(situacaoRodadasProgramadas(bruto, utc('14:00'), MODALIDADES)[2]).toMatchObject({estado:'parcial',consultadas:1,concluidaEm:null})
    expect(registrarRodadaProgramada(bruto, utc('14:00'), MODALIDADES.map(m => paginaFinal(m)), MODALIDADES)).toBeNull()
  })
  it('não inventa confirmação de janelas perdidas e não reaproveita contagem de ontem', () => {
    const bruto = registrarRodadaProgramada(undefined, utc('10:00'), MODALIDADES.map(m => paginaFinal(m)), MODALIDADES, utc('10:01'))
    expect(situacaoRodadasProgramadas(bruto, utc('13:00'), MODALIDADES).map(r => r.estado)).toEqual(['nao_confirmada','concluida','aguardando','prevista','prevista','prevista','prevista'])
    expect(situacaoRodadasProgramadas(bruto, new Date('2026-12-10T10:59:00Z'), MODALIDADES)[1]).toMatchObject({estado:'aguardando',consultadas:0})
    expect(situacaoRodadasProgramadas(bruto, new Date('2026-12-10T11:00:00Z'), MODALIDADES)[1]).toMatchObject({estado:'nao_confirmada',consultadas:0})
  })
})
