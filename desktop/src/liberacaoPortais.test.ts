import { describe, expect, it, vi } from 'vitest'
import app from './liberacaoPortais.cjs'
import { RECURSOS_PREGAO_PORTAIS } from '../../src/lib/recursosPregaoPortais'

describe('permissões por portal no Windows', () => {
  it('reusa o catálogo existente e confirma o módulo pai antes de qualquer portal', async () => {
    const conta = { orgId: 'org-qa' }
    const ler = vi.fn().mockResolvedValueOnce({ 'recurso-pav-portal-bll': 'liberado' }).mockResolvedValueOnce({ 'pregao-ao-vivo': 'liberado' })
    const permissao = app.criarLiberacaoPortais({ ler, conta: () => conta })
    expect(permissao.estado('bll')).toBe('indisponivel')
    await permissao.atualizar()
    expect(permissao.estado('bll')).toBe('oculto')
    await permissao.atualizar({ forcar: true })
    expect(RECURSOS_PREGAO_PORTAIS.map(x => x.id)).toEqual(app.IDS_PORTAIS.map((id: string) => app.ENTITLEMENT_KEY + id))
    expect(app.IDS_PORTAIS.every((id: string) => permissao.estado(id) === 'liberado')).toBe(true)
    expect(permissao.estado('portal-futuro')).toBe('oculto')
  })

  it('uma alteração explicitamente lida afeta só aquele portal, sem presumir erro de rede como autorização', async () => {
    const conta = { orgId: 'org-qa' }
    let tempo = 1_000
    const ler = vi.fn()
      .mockResolvedValueOnce({ 'pregao-ao-vivo': 'liberado', 'recurso-pav-portal-bll': 'oculto', 'recurso-pav-portal-pcp': 'em_breve' })
      .mockRejectedValueOnce(new Error('offline'))
    const permissao = app.criarLiberacaoPortais({ ler, conta: () => conta, agora: () => tempo })
    expect(await permissao.atualizar()).toBe(true)
    expect(await permissao.atualizar()).toBe(true)
    expect(ler).toHaveBeenCalledTimes(1)
    expect(permissao.estado('bll')).toBe('oculto')
    expect(permissao.estado('pcp')).toBe('em_breve')
    expect(permissao.estado('bnc')).toBe('liberado')
    await expect(permissao.atualizar({ forcar: true })).rejects.toThrow('offline')
    expect(permissao.estado('bll')).toBe('oculto')
    tempo += app.VALIDADE_MS
    expect(permissao.estado('bnc')).toBe('indisponivel')
  })

  it('deduplica consulta em andamento e nunca reaproveita a licença de outra conta', async () => {
    let conta = { orgId: 'a' }
    let responder: (r: object) => void = () => {}
    const ler = vi.fn().mockImplementationOnce(() => new Promise(r => { responder = r }))
      .mockResolvedValueOnce({ 'pregao-ao-vivo': 'liberado', 'recurso-pav-portal-bll': 'oculto' })
    const permissao = app.criarLiberacaoPortais({ ler, conta: () => conta })
    const pendente = permissao.atualizar()
    const mesmo = permissao.atualizar({ forcar: true })
    await Promise.resolve()
    expect(ler).toHaveBeenCalledTimes(1)
    conta = { orgId: 'b' }
    await permissao.atualizar()
    responder({ 'pregao-ao-vivo': 'liberado' })
    expect(await pendente).toBe(false)
    expect(await mesmo).toBe(false)
    expect(permissao.estado('bll')).toBe('oculto')
    permissao.limpar()
    expect(permissao.estado('comprasgov')).toBe('indisponivel')
  })
})
