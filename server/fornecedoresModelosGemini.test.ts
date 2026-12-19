import { describe, expect, it } from 'vitest'
import { modelosParaPesquisa, resumirFalhasGemini } from './fornecedoresFontes.js'

describe('modelos da pesquisa na internet (Gemini)', () => {
  it('sem a lista da chave, mantém a ordem antiga', () => {
    expect(modelosParaPesquisa('gemini-3.6-flash')).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.6-flash'])
  })
  it('chave sem o 2.5: não tenta o 2.5; usa apelidos, o modelo da fila e outros Flash da chave', () => {
    const chave = ['gemini-3.6-flash', 'gemini-3.6-flash-lite', 'gemini-3.6-pro', 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-3.7-flash-preview']
    const ordem = modelosParaPesquisa('gemini-3.6-flash', chave)
    expect(ordem).not.toContain('gemini-2.5-flash')
    expect(ordem).not.toContain('gemini-3.7-flash-preview')
    expect(ordem.slice(0, 3)).toEqual(['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.6-flash'])
    expect(ordem).toContain('gemini-3.6-flash-lite')
    expect(ordem.length).toBeLessThanOrEqual(6)
  })
  it('chave que ainda tem o 2.5: ele vem primeiro (pesquisa grátis)', () => {
    expect(modelosParaPesquisa('gemini-3.6-flash', ['gemini-2.5-flash', 'gemini-3.6-flash'])[0]).toBe('gemini-2.5-flash')
  })
  it('limite sem detalhe legível mostra o texto do Google', () => {
    const e = resumirFalhasGemini([{ modelo: 'gemini-3.6-flash', erro: { cota: true, cotaInfo: { periodo: null, gratis: false, limite: null, tentarEm: null }, detalhe: 'Resource has been exhausted (e.g. check quota).' } }])
    expect(e?.message).toContain('Google: "Resource has been exhausted (e.g. check quota)."')
  })
})
