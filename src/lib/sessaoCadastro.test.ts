import { describe, expect, it, vi } from 'vitest'
import { criarOrgComSessaoValida } from './sessaoCadastro'

describe('cadastro após exclusão de conta', () => {
  const mesmoUsuario = () => Promise.resolve({ data: { user: { id: 'login-atual' } }, error: null })
  const criar = () => vi.fn(async () => ({ data: 'nova-org', error: null }))

  it.each(['user_not_found', 'session_not_found', 'bad_jwt'])('recusa sessão inválida: %s', async code => {
    const rpc = criar()
    await expect(criarOrgComSessaoValida('login-atual', async () => ({ data: { user: null }, error: { code } }), rpc))
      .resolves.toEqual({ tipo: 'reentrar' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('não cria em outra conta se a sessão mudou', async () => {
    const rpc = criar()
    await expect(criarOrgComSessaoValida('login-excluido', mesmoUsuario, rpc)).resolves.toEqual({ tipo: 'conta_mudou' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('sem rede ou com erro temporário, não presume exclusão nem grava', async () => {
    const rpc = criar()
    const erro = { code: 'unexpected_failure' }
    await expect(criarOrgComSessaoValida('login-atual', async () => ({ data: { user: null }, error: erro }), rpc)).rejects.toBe(erro)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('captura remoção concorrente da conta e nunca reenvia a criação', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '23503', message: 'violates foreign key constraint "organizations_created_by_fkey"' } }))
    await expect(criarOrgComSessaoValida('login-atual', mesmoUsuario, rpc)).resolves.toEqual({ tipo: 'reentrar' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('outros erros do banco continuam sendo erros, não encerram sessão', async () => {
    const erro = { code: '23503', message: 'outra_chave_fkey' }
    await expect(criarOrgComSessaoValida('login-atual', mesmoUsuario, async () => ({ data: null, error: erro }))).rejects.toBe(erro)
  })

  it('mantém o fluxo normal para conta recriada com sessão nova', async () => {
    const rpc = criar()
    await expect(criarOrgComSessaoValida('login-atual', mesmoUsuario, rpc)).resolves.toEqual({ tipo: 'criada', id: 'nova-org' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})
