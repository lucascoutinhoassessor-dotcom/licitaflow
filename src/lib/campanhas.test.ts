import { describe, expect, it } from 'vitest'
import { campanhaVazia, checkoutCampanha, slugValido, videoCampanha } from './campanhas'

describe('landing pages de campanha', () => {
  it('preserva o destino de compra configurado e repassa apenas parâmetros UTM', () => {
    const checkout = checkoutCampanha({ ...campanhaVazia, plano: 'premium', ciclo: 'anual' },
      '?utm_source=google&plano=outro&ciclo=mensal&email=teste%40example.com')
    expect(checkout).toBe('/cliente/checkout?plano=premium&ciclo=anual&utm_source=google')
  })

  it('gera embeds para os provedores aceitos e rejeita origens alternativas', () => {
    expect(videoCampanha('https://youtu.be/abcdefghijk')).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1')
    expect(videoCampanha('https://vimeo.com/12345/abcdef')).toBe('https://player.vimeo.com/video/12345?autoplay=1&h=abcdef')
    expect(videoCampanha('https://youtube.com.example.com/watch?v=abcdefghijk')).toBeNull()
    expect(videoCampanha('javascript:alert(1)')).toBeNull()
  })

  it('aceita apenas segmentos de URL adequados para publicação', () => {
    expect(slugValido('plano-anual-2027')).toBe(true)
    expect(slugValido('../checkout')).toBe(false)
    expect(slugValido('a'.repeat(65))).toBe(false)
  })
})
