import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { estadoPortal } from './ciclo-vigia.js'

it('publica a revisão do motor carregado junto do sinal, sem nova chamada HTTP nem prova fictícia de leitura', async () => {
  const fonte = readFileSync(new URL('./painel.js', import.meta.url), 'utf8')
  const inicio = fonte.indexOf('const publicacaoLeitura = criarPublicacaoDeLeitura(')
  const fim = fonte.indexOf('\nasync function sinalizar()', inicio)
  const gravar = vi.fn()
  const tabela = { upsert: (dados: unknown) => { gravar(dados); return tabela }, select: () => tabela, abortSignal: () => tabela, maybeSingle: async () => ({ data: { id: 'android' }, error: null }) }
  const publicar = runInNewContext(fonte.slice(inicio, fim) + '\npublicacaoLeitura', {
    criarPublicacaoDeLeitura: (fn: unknown) => fn, estadoPortal,
    sb: { from: () => tabela }, nativo: { portalLogado: () => true, versao: () => '1.2.13' },
    st: { loginRecusado: false, leituraFalhou: false }, lerAjustes: () => null,
    __REVISAO_PAINEL__: '83263f731d100190e92dd46c1782863caa1172e0',
    agoraISO: () => '2026-12-15T18:00:00.000Z', setTimeout, clearTimeout, AbortController,
  })
  await publicar({ org: 'org', usuario: 'u', nome: 'Motorola', leituraConfirmada: false })
  expect(gravar).toHaveBeenCalledTimes(1)
  const estado = gravar.mock.calls[0][0].estado
  expect(estado.revisao_painel).toBe('83263f731d100190e92dd46c1782863caa1172e0')
  expect(estado).not.toHaveProperty('ultima_leitura_confirmada_em')
})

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
