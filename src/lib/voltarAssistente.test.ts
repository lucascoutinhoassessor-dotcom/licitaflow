import { describe, expect, it } from 'vitest'
import { destinoVoltarAssistente, origemVoltarAssistente } from './voltarAssistente'

describe('retorno dos assistentes', () => {
  const compra = '/app/oportunidades/12345678000190/2026/95'
  const analise = '/app/agentes/leitor/12345678000190/2026/95'
  it('retoma o edital ou a análise quando a origem interna é conhecida', () => {
    expect(destinoVoltarAssistente('leitor', compra)).toEqual({ to: compra, rotulo: 'Voltar ao edital' })
    expect(destinoVoltarAssistente('juridico', analise)).toEqual({ to: analise, rotulo: 'Voltar à análise do edital' })
  })
  it('oferece destinos úteis quando aberto diretamente ou pelo processo', () => {
    expect(destinoVoltarAssistente('juridico', undefined).to).toBe('/app/agentes')
    expect(destinoVoltarAssistente('juridico', undefined, true).to).toBe('/app/processos')
    expect(destinoVoltarAssistente('leitor', undefined).to).toBe('/app/agentes/leitor')
  })
  it('ignora URLs externas, rotas indevidas e caminhos com segmentos ambíguos', () => {
    for (const origem of ['//externo.test', 'https://externo.test', '/app/master', compra + '/..', compra + '?voltar=https://externo.test', analise]) {
      expect(destinoVoltarAssistente('leitor', origem).to).toBe('/app/agentes/leitor')
    }
    expect(origemVoltarAssistente({ voltarAssistente: compra })).toBe(compra)
    expect(origemVoltarAssistente({ voltarAssistente: 1 })).toBeUndefined()
  })
})
