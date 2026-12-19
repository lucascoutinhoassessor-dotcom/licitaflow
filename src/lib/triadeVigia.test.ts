import { describe, expect, it } from 'vitest'
import { acaoDoEstado, estadoAparelho, textoSituacao, type AparelhoVigia, type ResumoVigia } from './triadeVigia'

const pc: AparelhoVigia = { id: 'pc', nome: 'Escritório', tipo: 'computador', versao: '0.2.22', sinal_em: '2026-12-12T12:00:00Z', vivo: true, logado: true }
const cel: AparelhoVigia = { id: 'cel', nome: 'Galaxy', tipo: 'android', versao: '1.0.0', sinal_em: '2026-12-12T12:00:00Z', vivo: true, logado: true }
const base: ResumoVigia = { situacao: 'computador', motivo: null, precisa: true, eleito: { id: 'pc', nome: 'Escritório', tipo: 'computador', sinal_em: '' }, dispositivos: [pc, cel] }

describe('tríade do Sentinela', () => {
  it('descreve quem está vigiando', () => {
    expect(textoSituacao(base)).toMatchObject({ cor: 'verde', titulo: 'Computador vigiando' })
    expect(textoSituacao({ ...base, situacao: 'celular', eleito: { id: 'cel', nome: 'Galaxy', tipo: 'android', sinal_em: '' } }).detalhe).toContain('celular Galaxy assumiu')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'sem_login', eleito: null }).cor).toBe('amarelo')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'desligado', eleito: null }).cor).toBe('vermelho')
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'desligado', eleito: null, dispositivos: [] }).titulo).toBe('Nenhum aparelho conectado')
  })
  it('marca o papel de cada aparelho', () => {
    expect(estadoAparelho(pc, 'pc').texto).toBe('lendo agora')
    expect(estadoAparelho(cel, 'pc').texto).toBe('de reserva')
    expect(estadoAparelho({ ...cel, logado: false }, 'pc').texto).toBe('ligado, sem login no portal')
    expect(estadoAparelho({ ...cel, logado: false, vivo: false }, 'pc').texto).toBe('sem sinal recente')
  })
  it('estado do servidor: falha de leitura e ação recomendada', () => {
    expect(textoSituacao({ ...base, situacao: 'nenhum', motivo: 'sem_login', eleito: null, estado: 'DEGRADED', motivo_detalhe: 'sem leituras' })).toMatchObject({ titulo: 'Conexão instável com o portal', detalhe: 'sem leituras' })
    expect(acaoDoEstado('AUTH_REQUIRED')?.botao).toBe('Validar conexão')
    expect(acaoDoEstado('DEVICE_OFFLINE')?.texto).toContain('Configurar o celular')
    expect(acaoDoEstado('CONNECTED')).toBeNull()
    expect(acaoDoEstado(undefined)).toBeNull()
  })
})
