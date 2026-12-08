import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { atualizarConfiguracoesSite, observarConfiguracoesSite } from './configuracoesSite'

afterEach(() => vi.unstubAllGlobals())

function preparar() {
  const janela = new EventTarget()
  vi.stubGlobal('window', janela)
  vi.stubGlobal('localStorage', { setItem: vi.fn() })
  const qc = new QueryClient()
  for (const key of ['site-publico', 'catalogo-planos', 'dias-teste-gratis', 'site-admin']) qc.setQueryData([key], 'anterior')
  qc.setQueryData(['catalogo-planos', true], 'preços anteriores')
  return { janela, qc }
}

describe('configurações públicas do master', () => {
  it('invalida conteúdo, prazo e preços públicos ao salvar, preservando o rascunho', async () => {
    const { qc } = preparar()
    await atualizarConfiguracoesSite(qc)
    for (const key of ['site-publico', 'catalogo-planos', 'dias-teste-gratis']) expect(qc.getQueryState([key])?.isInvalidated).toBe(true)
    expect(qc.getQueryState(['catalogo-planos', true])?.isInvalidated).toBe(true)
    expect(qc.getQueryState(['site-admin'])?.isInvalidated).toBe(false)
    expect(localStorage.setItem).toHaveBeenCalledOnce()
    qc.clear()
  })

  it('atualiza a outra aba sem retransmitir e remove o observador', () => {
    const { janela, qc } = preparar()
    const parar = observarConfiguracoesSite(qc)
    const evento = (key: string) => Object.assign(new Event('storage'), { key })
    janela.dispatchEvent(evento('outro-dado'))
    expect(qc.getQueryState(['site-publico'])?.isInvalidated).toBe(false)
    janela.dispatchEvent(evento('lf:configuracoes-site'))
    expect(qc.getQueryState(['site-publico'])?.isInvalidated).toBe(true)
    expect(localStorage.setItem).not.toHaveBeenCalled()
    parar()
    qc.setQueryData(['site-publico'], 'nova publicação')
    janela.dispatchEvent(evento('lf:configuracoes-site'))
    expect(qc.getQueryState(['site-publico'])?.isInvalidated).toBe(false)
    qc.clear()
  })

  it('mantém a atualização local quando o navegador bloqueia armazenamento', async () => {
    const { qc } = preparar()
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('Bloqueado') } })
    await atualizarConfiguracoesSite(qc)
    expect(qc.getQueryState(['site-publico'])?.isInvalidated).toBe(true)
    qc.clear()
  })
})
