import { describe, expect, it, vi } from 'vitest'
import { carregarCentralDoVigia } from './central-avisos.js'

function dados(sessao: string | null) {
  return {
    auth: { getSession: vi.fn(async () => ({ data: { session: sessao ? { user: { id: sessao } } : null } })) },
    rpc: vi.fn(async () => ({
      data: { naoLidas: 1, itens: [{ titulo: 'aviso', texto: 'texto', lida: false }, { titulo: 'lido', texto: '', lida: true }] },
      error: null,
    })),
  }
}

describe('Sino Android do Sentinela', () => {
  it('consulta somente a central da organização ativa e mostra itens não lidos', async () => {
    const sb = dados('usuario')
    await expect(carregarCentralDoVigia(sb, 'usuario', 'org')).resolves.toEqual({ naoLidas: 1, itens: [{ titulo: 'aviso', texto: 'texto' }] })
    expect(sb.rpc).toHaveBeenCalledWith('central_notificacoes', { p_org: 'org', p_pagina: 1, p_so_nao_lidas: true })
  })

  it.each([null, 'outra conta'])('não consulta sem a sessão da conta esperada (%s)', async (sessao) => {
    const sb = dados(sessao)
    await expect(carregarCentralDoVigia(sb, 'usuario', 'org')).rejects.toThrow('Conta mudou')
    expect(sb.rpc).not.toHaveBeenCalled()
  })

  it('não confunde resposta inválida com zero avisos', async () => {
    const sb = dados('usuario')
    sb.rpc.mockResolvedValue({ data: { naoLidas: -1, itens: [] }, error: null })
    await expect(carregarCentralDoVigia(sb, 'usuario', 'org')).rejects.toThrow('indisponível')
  })
})
