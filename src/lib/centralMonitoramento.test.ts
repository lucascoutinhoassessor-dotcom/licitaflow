import { describe, expect, it } from 'vitest'
import { janelaMonitoramento, motivoMonitoramento, sinalMonitoramento, versaoMonitoramento } from './centralMonitoramento'

const agora = Date.parse('2026-12-20T19:10:00Z')
const ts = (delta: number) => new Date(agora + delta).toISOString()
const carimbo = { observado_em: ts(-1000), expira_em: ts(20_000) }

describe('monitoramento opcional da Central', () => {
  it('ausência, evidência vencida, futura ou antiga sem prazo plausível não viram verde ou falha', () => {
    expect(sinalMonitoramento(undefined, agora)).toBe('desconhecido')
    expect(sinalMonitoramento({ ...carimbo, observado_em: ts(1000), estado: 'ok' }, agora)).toBe('desconhecido')
    expect(sinalMonitoramento({ ...carimbo, expira_em: ts(-1), estado: 'falha' }, agora)).toBe('desconhecido')
    expect(sinalMonitoramento({ ...carimbo, observado_em: ts(-600_000), estado: 'ok' }, agora)).toBe('desconhecido')
    expect(sinalMonitoramento({ ...carimbo, observado_em: '20/12/2026', estado: 'ok' }, agora)).toBe('desconhecido')
    expect(sinalMonitoramento({ ...carimbo, estado: 'ok' }, agora)).toBe('ok')
    expect(sinalMonitoramento({ ...carimbo, estado: 'falha' }, agora)).toBe('falha')
  })
  it('aceita histórico recente separado de liveness, sem prolongar certificado vencido', () => {
    const ontem = { ...carimbo, estado: 'ok' as const, observado_em: ts(-3_600_000) }
    expect(sinalMonitoramento(ontem, agora)).toBe('desconhecido')
    expect(sinalMonitoramento(ontem, agora, true)).toBe('ok')
    expect(sinalMonitoramento({ ...ontem, expira_em: ts(-1000) }, agora, true)).toBe('desconhecido')
    expect(sinalMonitoramento({ ...ontem, observado_em: ts(-86_400_000) }, agora, true)).toBe('desconhecido')
  })
  it('só mostra motivo conhecido de falha com evidência atual', () => {
    expect(motivoMonitoramento({ ...carimbo, estado: 'falha', motivo: 'erro_provedor' }, agora)).toMatch(/provedor/)
    expect(motivoMonitoramento({ ...carimbo, estado: 'ok', motivo: 'erro_provedor' }, agora)).toBeNull()
    expect(motivoMonitoramento({ ...carimbo, estado: 'falha', motivo: 'constructor' }, agora)).toBeNull()
    expect(motivoMonitoramento({ ...carimbo, estado: 'falha', motivo: 'dados privados' }, agora)).toBeNull()
  })
  it('distingue zero efetivamente medido, janela inválida e ausência de métrica', () => {
    const janela = { ...carimbo, valor: 0, inicio: ts(-100_000), fim: ts(-1200) }
    expect(janelaMonitoramento(janela, 'downtime', agora)?.valor).toBe(0)
    expect(janelaMonitoramento(janela, 'reconexoes', agora)?.valor).toBe(0)
    expect(janelaMonitoramento(undefined, 'downtime', agora)).toBeNull()
    expect(janelaMonitoramento({ ...janela, valor: 150 }, 'downtime', agora)).toBeNull()
    expect(janelaMonitoramento({ ...janela, fim: ts(1000) }, 'reconexoes', agora)).toBeNull()
  })
  it('só exibe versão identificada e datada pelo backend', () => {
    expect(versaoMonitoramento({ ...carimbo, valor: 'v1.1.5' }, agora)?.valor).toBe('v1.1.5')
    expect(versaoMonitoramento({ ...carimbo, valor: 'v1\njwt' }, agora)).toBeNull()
    expect(versaoMonitoramento({ ...carimbo, valor: 'v1', expira_em: ts(-100) }, agora)).toBeNull()
  })
})
