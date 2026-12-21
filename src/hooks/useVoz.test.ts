import { describe, expect, it } from 'vitest'
import { decidirParadaGravacao, falaTerminou, formatoGravacaoVoz, SILENCIO_MS } from './useVoz'

describe('microfone: quando a fala termina', () => {
  it('envia depois de 4,2 s sem falar', () => {
    expect(SILENCIO_MS).toBe(4200)
    expect(falaTerminou({ agora: 10_000, inicio: 0, ultimaFala: 6_000 })).toBe(null)
    expect(falaTerminou({ agora: 10_200, inicio: 0, ultimaFala: 6_000 })).toBe('silencio')
  })
  it('detecta ausência de sinal de fala depois de 9 s', () => {
    expect(falaTerminou({ agora: 8_000, inicio: 0, ultimaFala: null })).toBe(null)
    expect(falaTerminou({ agora: 9_000, inicio: 0, ultimaFala: null })).toBe('sem-fala')
  })
  it('para no máximo de 2 minutos', () => {
    expect(falaTerminou({ agora: 120_000, inicio: 0, ultimaFala: 119_900 })).toBe('maximo')
  })
})

describe('gravação web em celulares e desktop', () => {
  it('não joga fora áudio por silêncio do medidor; passa a pedir parada manual', () => {
    expect(decidirParadaGravacao('sem-fala', false)).toBe('manual')
    expect(decidirParadaGravacao('sem-fala', true)).toBeNull()
    expect(decidirParadaGravacao('silencio', true)).toBeNull()
  })

  it('mantém envio após silêncio no desktop saudável, e não envia no limite se pediu parada manual', () => {
    expect(decidirParadaGravacao('silencio', false)).toBe('enviar')
    expect(decidirParadaGravacao('maximo', false)).toBe('enviar')
    expect(decidirParadaGravacao('maximo', true)).toBe('cancelar')
  })

  it('reconhece WebM e MP4 de áudio, sem fingir MIME se o navegador não o informou', () => {
    expect(formatoGravacaoVoz(['', 'audio/mp4'])).toBe('audio/mp4')
    expect(formatoGravacaoVoz(['audio/webm;codecs=opus'])).toBe('audio/webm;codecs=opus')
    expect(formatoGravacaoVoz(['', 'video/mp4', 'audio/desconhecido'])).toBeUndefined()
  })
})
