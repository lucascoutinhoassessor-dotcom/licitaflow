import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('só confirma saúde ao serviço Android após sinal aceito e ainda vigente', async () => {
  const fonte = readFileSync(new URL('./painel.js', import.meta.url), 'utf8')
  const inicio = fonte.indexOf('async function sinalizar()')
  const fim = fonte.indexOf('\nasync function acompanhar(', inicio)
  const sinalConfirmado = vi.fn()
  let ligado = true
  const publicar = vi.fn().mockResolvedValue({ id: 'celular' })
  const st = { org: { id: 'org' }, usuario: { id: 'usuario' }, erroSinal: 'erro anterior', aparelhoId: null }
  const sinalizar = runInNewContext(fonte.slice(inicio, fim) + '\nsinalizar', {
    sb: {}, st, carregarConta: async () => {}, nomeAparelho: () => 'Motorola', publicacaoLeitura: publicar,
    nativo: { vigiaLigado: () => ligado, portalLogado: () => false, sinalConfirmado }, mudarStatus: vi.fn(),
  })
  await expect(sinalizar()).resolves.toMatchObject({ orgId: 'org', logado: false })
  expect(sinalConfirmado).toHaveBeenCalledTimes(1)
  publicar.mockRejectedValueOnce(new Error('sem conexão'))
  await expect(sinalizar()).rejects.toThrow('sem conexão')
  publicar.mockResolvedValueOnce(null)
  await sinalizar()
  publicar.mockImplementationOnce(async () => { ligado = false; return { id: 'celular' } })
  await sinalizar()
  expect(sinalConfirmado).toHaveBeenCalledTimes(1)
})
