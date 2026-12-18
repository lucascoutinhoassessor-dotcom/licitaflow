import { describe, expect, it, vi } from 'vitest'
import { criarCicloVigia, estadoPortal } from './ciclo-vigia.js'

function pendente() {
  let liberar!: () => void
  const promise = new Promise<void>((r) => { liberar = r })
  return { promise, liberar }
}

describe('ciclo Android do Sentinela', () => {
  it('manda sinais seguintes durante uma leitura que atravessa três chamadas de um minuto', async () => {
    const leitura = pendente()
    const sinalizar = vi.fn(async () => ({ orgId: 'teste', logado: true }))
    const acompanhar = vi.fn(async () => leitura.promise)
    const erroSinal = vi.fn(), erroLeitura = vi.fn(), concluir = vi.fn()
    const ciclo = criarCicloVigia({ sinalizar, acompanhar, erroSinal, erroLeitura, concluir })
    const primeiro = ciclo()
    await Promise.resolve()
    for (let i = 0; i < 3; i++) await ciclo()
    expect(sinalizar).toHaveBeenCalledTimes(4)
    expect(acompanhar).toHaveBeenCalledTimes(1)
    leitura.liberar()
    await primeiro
    await ciclo()
    expect(acompanhar).toHaveBeenCalledTimes(2)
  })

  it('não inicia outra leitura quando a conexão ao LicitaForce cai e volta a tentar no próximo ciclo', async () => {
    const erro = new Error('sem rede')
    const sinalizar = vi.fn().mockRejectedValueOnce(erro).mockResolvedValue({ orgId: 'teste', logado: true })
    const acompanhar = vi.fn(), erroSinal = vi.fn()
    const ciclo = criarCicloVigia({ sinalizar, acompanhar, erroSinal, erroLeitura: vi.fn(), concluir: vi.fn() })
    await ciclo()
    expect(erroSinal).toHaveBeenCalledWith(erro)
    expect(acompanhar).not.toHaveBeenCalled()
    await ciclo()
    expect(acompanhar).toHaveBeenCalledTimes(1)
  })

  it('não usa o token do WebView como prova de login quando o portal recusou a sessão', () => {
    expect(estadoPortal(true, true, false)).toEqual({ portais_logados: [], leitura_portal: 'sem_login' })
    expect(estadoPortal(false, false, false).portais_logados).toEqual([])
  })

  it('conserva o sinal de vida, mas não apresenta como disponível uma rodada sem leitura confirmada', () => {
    expect(estadoPortal(true, false, true)).toEqual({ portais_logados: [], leitura_portal: 'sem_leitura' })
    expect(estadoPortal(true, false, false).portais_logados).toEqual(['comprasgov'])
  })
})

describe('sinal preso', () => {
  it('um sinal cuja resposta nunca chega não cala o aparelho: depois do prazo o ciclo tenta de novo', async () => {
    let t = 1_000
    const preso = new Promise<never>(() => {})
    const sinalizar = vi.fn().mockReturnValueOnce(preso).mockResolvedValue(null)
    const ciclo = criarCicloVigia({ sinalizar, acompanhar: vi.fn(), erroSinal: vi.fn(), erroLeitura: vi.fn(), concluir: vi.fn(), agora: () => t, prazoSinalMs: 90_000 })
    void ciclo()
    t = 61_000; await ciclo()
    expect(sinalizar).toHaveBeenCalledTimes(1)
    t = 92_000; await ciclo()
    expect(sinalizar).toHaveBeenCalledTimes(2)
    t = 183_000; await ciclo()
    expect(sinalizar).toHaveBeenCalledTimes(3)
  })
})
