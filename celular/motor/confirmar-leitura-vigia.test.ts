import { describe, expect, it, vi } from 'vitest'
import { chaveUltimaLeitura, confirmarSinalDeLeitura } from './ciclo-vigia.js'

const sessao = { id: 's1', situacao: 'vigia' }
describe('confirmação da leitura do Vigia Android', () => {
  it('prepara a sessão mesmo que o chat esteja vazio e só confirma a linha exata', async () => {
    const obterSessao = vi.fn().mockResolvedValue(sessao)
    const registrarSinal = vi.fn().mockResolvedValue({ data: { id: 's1' }, error: null })
    await expect(confirmarSinalDeLeitura({ obterSessao, registrarSinal, vigente: () => true })).resolves.toBeUndefined()
    expect(obterSessao).toHaveBeenCalledOnce()
    expect(registrarSinal).toHaveBeenCalledWith('s1')
  })

  it.each([{ data: null, error: null }, { data: { id: 'outra' }, error: null }, { data: null, error: 'negado' }])(
    'não confirma quando o servidor não gravou a sessão exata: %o',
    async (resposta) => {
      await expect(confirmarSinalDeLeitura({
        obterSessao: async () => sessao, registrarSinal: async () => resposta, vigente: () => true,
      })).rejects.toThrow('Não foi possível confirmar')
    },
  )

  it.each([null, { ...sessao, situacao: 'acompanhando' }])('não altera sala ou sessão indisponível: %o', async (s) => {
    const registrarSinal = vi.fn()
    await expect(confirmarSinalDeLeitura({
      obterSessao: async () => s, registrarSinal, vigente: () => true,
    })).rejects.toThrow('Não foi possível confirmar')
    expect(registrarSinal).not.toHaveBeenCalled()
  })

  it('não grava se o usuário mudar a organização durante a preparação', async () => {
    let atual = true
    const registrarSinal = vi.fn()
    await expect(confirmarSinalDeLeitura({
      obterSessao: async () => { atual = false; return sessao }, registrarSinal, vigente: () => atual,
    })).rejects.toThrow('Não foi possível confirmar')
    expect(registrarSinal).not.toHaveBeenCalled()
  })

  it('não exibe uma leitura da empresa ou do usuário anterior', () => {
    expect(chaveUltimaLeitura('u1', 'o1')).not.toBe(chaveUltimaLeitura('u2', 'o1'))
    expect(chaveUltimaLeitura('u1', 'o1')).not.toBe(chaveUltimaLeitura('u1', 'o2'))
  })
})
