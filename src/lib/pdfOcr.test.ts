import { describe, expect, it } from 'vitest'
import { aguardarOcr, escalaParaOcr, textoParaBuscaPdf } from './pdfOcr'

describe('OCR do leitor de PDF', () => {
  it('mantém a rasterização e as dimensões dentro dos limites no celular', () => {
    for (const [w, h] of [[595, 842], [10_000, 20_000], [80, 19_000], [70, 110]]) {
      const k = escalaParaOcr(w, h)
      expect(k).toBeGreaterThan(0)
      expect(k).toBeLessThanOrEqual(3.2)
      expect(Math.max(w, h) * k).toBeLessThanOrEqual(2400.001)
      expect(w * h * k * k).toBeLessThanOrEqual(3_600_001)
    }
    expect(() => escalaParaOcr(1000, 0)).toThrow('dimensões inválidas')
  })

  it('a busca preserva o texto nativo e só usa OCR como alternativa em páginas imagem', () => {
    const leitura = { texto: 'Ata digitalizada', confianca: 99, limitado: false }
    expect(textoParaBuscaPdf('Texto original', leitura)).toEqual({ texto: 'Texto original', ocr: false })
    expect(textoParaBuscaPdf('   ', leitura)).toEqual({ texto: 'Ata digitalizada', ocr: true })
    expect(textoParaBuscaPdf('   ')).toEqual({ texto: '', ocr: false })
  })

  it('libera a espera ao cancelar uma leitura sem resposta', async () => {
    const c = new AbortController()
    const pendente = aguardarOcr(new Promise(() => {}), c.signal)
    c.abort()
    await expect(pendente).rejects.toMatchObject({ name: 'AbortError' })
    await expect(aguardarOcr(Promise.reject(new Error('rejeição do worker')), c.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
