import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { criarRetomadaPortal } from './retomar-portal.js'

it('um novo login libera a leitura mesmo quando o aparelho está de reserva', () => {
  const fonte = readFileSync(new URL('./painel.js', import.meta.url), 'utf8')
  const inicio = fonte.indexOf('const portalMudou = criarRetomadaPortal(')
  const fim = fonte.indexOf('\nasync function lerCompras()', inicio)
  let logado = false
  const st = { loginRecusado: true, logadoAntes: false, erro: 'sessão recusada', leituraFalhou: true,
    vigia: { eleito: { id: 'pc-outro' } }, ultimaLeitura: '2026-12-14T10:00:00Z' }
  const ciclo = vi.fn(), desenhar = vi.fn(), mudarStatus = vi.fn()
  const portalMudou = runInNewContext(fonte.slice(inicio, fim) + '\nportalMudou', {
    criarRetomadaPortal, st, nativo: { portalLogado: () => logado }, ciclo, desenhar, mudarStatus,
  })
  portalMudou(false)
  expect(st.loginRecusado).toBe(true)
  logado = true
  portalMudou(true)
  expect(st.loginRecusado).toBe(false)
  expect(st.logadoAntes).toBe(true)
  expect(ciclo).toHaveBeenCalledTimes(1)
  expect(mudarStatus).toHaveBeenCalledWith(expect.stringContaining('Aguardando a confirmação da leitura'))
  // Um login novo não inventa confirmação de chat nem apaga uma falha de leitura.
  expect(st.leituraFalhou).toBe(true)
  expect(st.ultimaLeitura).toBe('2026-12-14T10:00:00Z')
})

it('voltar à tela com o mesmo token não apaga uma recusa nem repete ciclos', () => {
  const retomar = vi.fn(), atualizar = vi.fn()
  const portalMudou = criarRetomadaPortal({ logado: () => true, retomar, atualizar })
  portalMudou(true)
  portalMudou()
  expect(retomar).not.toHaveBeenCalled()
  portalMudou(false)
  portalMudou(true)
  portalMudou(true)
  expect(retomar).toHaveBeenCalledTimes(1)
  expect(atualizar).toHaveBeenCalledTimes(5)
})
