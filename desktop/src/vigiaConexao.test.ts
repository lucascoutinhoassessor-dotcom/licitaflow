import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { criarVigiaConexao } = require('./vigiaConexao.cjs')

const logado = { online: true, logado: true }

describe('vigia de conexão do portal', () => {
  it('relógio chegando todo minuto: conexão ok', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0)
    for (let t = 60_000; t <= 600_000; t += 60_000) { v.quadro(t); expect(v.avaliar(t + 5_000, logado).estado).toBe('ok') }
  })

  it('relógio parou com o socket "aberto" (o caso do dia 16): sem sinal e recarrega', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.quadro(60_000)
    expect(v.avaliar(180_000, logado).estado).toBe('ok')
    const r = v.avaliar(220_000, logado)
    expect(r).toEqual({ estado: 'sem_sinal', mudou: true, recarregar: true })
  })

  it('sem internet: avisa mas não recarrega; quando a rede volta, recarrega', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.quadro(0)
    expect(v.avaliar(200_000, { online: false, logado: true })).toMatchObject({ estado: 'sem_internet', recarregar: false })
    expect(v.avaliar(210_000, logado)).toMatchObject({ estado: 'sem_sinal', recarregar: true })
  })

  it('socket fechado e não reaberto em 30 s: sem sinal', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.quadro(10_000); v.socketFechado('1:a', 20_000)
    expect(v.avaliar(40_000, logado).estado).toBe('ok')
    expect(v.avaliar(51_000, logado).estado).toBe('sem_sinal')
  })

  it('socket reaberto pela própria página: segue ok', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.socketFechado('1:a', 10_000); v.socketAberto('1:b', 15_000)
    expect(v.avaliar(60_000, logado).estado).toBe('ok')
  })

  it('volta da suspensão do Windows: recarrega logo', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.quadro(30_000)
    v.retomou()
    expect(v.avaliar(35_000, logado)).toMatchObject({ estado: 'sem_sinal', recarregar: true })
  })

  it('falha de rede só conta se for erro de rede', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.quadro(0)
    expect(v.falha('net::ERR_BLOCKED_BY_CLIENT', 1_000)).toBe(false)
    expect(v.avaliar(2_000, logado).estado).toBe('ok')
    expect(v.falha('net::ERR_INTERNET_DISCONNECTED', 3_000)).toBe(true)
    expect(v.avaliar(4_000, logado).estado).toBe('sem_sinal')
  })

  it('espera crescente entre recargas e volta ao normal com o relógio', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0); v.quadro(0)
    let t = 200_000
    expect(v.avaliar(t, logado).recarregar).toBe(true); v.recarregou(t)
    // nada chega: a próxima recarga só depois de dar tempo de a página montar
    expect(v.avaliar(t + 20_000, logado)).toMatchObject({ estado: 'sem_sinal', mudou: false, recarregar: false })
    expect(v.avaliar(t + 40_000, logado).recarregar).toBe(false)
    expect(v.avaliar(t + 46_000, logado).recarregar).toBe(true); v.recarregou(t + 46_000)
    t += 46_000
    v.socketAberto('1:b', t + 5_000); v.quadro(t + 6_000)
    expect(v.avaliar(t + 10_000, logado)).toMatchObject({ estado: 'ok', mudou: true, recarregar: false })
    expect(v.tentativas).toBe(0)
  })

  it('deslogado ou página sem WebSocket: nunca recarrega', () => {
    const v = criarVigiaConexao()
    v.socketAberto('1:a', 0)
    expect(v.avaliar(500_000, { online: true, logado: false })).toMatchObject({ estado: 'ok', recarregar: false })
    const outro = criarVigiaConexao()
    outro.respostaOk(0)
    expect(outro.avaliar(900_000, logado).estado).toBe('ok')
  })
})
