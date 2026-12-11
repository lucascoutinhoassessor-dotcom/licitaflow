import { describe, expect, it } from 'vitest'
import { estadoChatSentinela } from './sentinelaChatEstado'

const horario = '2026-12-08T17:00:00-03:00'
const agora = Date.parse('2026-12-08T17:01:00-03:00')
describe('estado de leitura da Sentinela', () => {
  it('não confunde heartbeat com leitura do chat', () => {
    const s = estadoChatSentinela({ conector: { online: true, sinal_em: horario } }, agora)
    expect(s.computador.titulo).toBe('Programa com sinal')
    expect(s.computador.descricao).toContain('não confirma que o chat foi lido')
    expect(s.publico.cor).toBe('amarelo')
  })
  it('informa leitura do vigia, sem prometer cobertura completa ou intervalo fixo', () => {
    const s = estadoChatSentinela({ conector: { online: true, sinal_em: horario, vigia: true, ultima_mensagem: horario } }, agora)
    expect(s.computador.titulo).toBe('Consulta do Vigia registrada')
    expect(s.computador.descricao).toMatch(/parte do chat/)
  })
  it('mostra fontes separadas e não marca verde quando a leitura é parcial', () => {
    const s = estadoChatSentinela({ publico: { estado: 'consultado', ultima_leitura: horario, parcial: true } }, agora)
    expect(s.publico.titulo).toBe('Consulta pública parcial')
    expect(s.publico.cor).toBe('amarelo')
    expect(s.computador.titulo).toBe('Sem leitura recente pelo programa')
  })
  it('não diz que não há mensagens quando a consulta pública é antiga', () => {
    const s = estadoChatSentinela({ publico: { estado: 'consultado', ultima_leitura: horario } }, agora + 30 * 60_000)
    expect(s.publico.descricao).toContain('não confirma que não haja mensagens novas')
  })
})
