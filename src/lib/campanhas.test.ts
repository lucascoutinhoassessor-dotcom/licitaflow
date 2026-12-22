import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { aliasPublicoCampanha, campanhaVazia, caminhoCampanha, checkoutCampanha, segmentosReservados, slugValido, videoCampanha } from './campanhas'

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

  it('aplica as mesmas reservas no React, na inicialização do PWA e no CSP da Vercel', () => {
    const script = readFileSync('public/pwa.js', 'utf8')
    const regras = JSON.parse(readFileSync('vercel.json', 'utf8')).headers as { source: string; headers: { key: string; value: string }[] }[]
    const campanhas = regras.find(regra => regra.source.includes('(?=[a-z0-9-]') && !regra.source.startsWith('/((?!campanha'))
    const geral = regras.find(regra => regra.source.startsWith('/((?!campanha'))
    const regexCampanhas = new RegExp(`^${campanhas.source}$`)
    const regexGeral = new RegExp(`^${geral.source}$`)
    function destino(pathname: string) {
      let resultado: string | undefined
      runInNewContext(script, {
        location: { hostname: 'licitaforce.com.br', pathname, search: '?utm_source=teste', hash: '', replace: (valor: string) => { resultado = valor } },
        navigator: {}, window: { addEventListener() {} },
        document: { documentElement: { classList: { add() {} } }, head: { appendChild() {} }, createElement: () => ({}) },
      })
      return resultado
    }
    for (const slug of segmentosReservados) {
      expect(aliasPublicoCampanha('/' + slug), slug).toBe(false)
      expect(regexCampanhas.test('/' + slug), slug).toBe(false)
      expect(regexGeral.test('/' + slug), slug).toBe(slug !== 'campanha')
      expect(caminhoCampanha(slug)).toBe('/campanha/' + slug)
    }
    for (const url of ['/vsl', '/campanha-dezembro/', '/fornecedores', '/informatica']) {
      expect(aliasPublicoCampanha(url), url).toBe(true)
      expect(regexCampanhas.test(url), url).toBe(true)
      expect(regexGeral.test(url), url).toBe(false)
      expect(destino(url), url).toBeUndefined()
    }
    expect(destino('/checkout')).toBe('/cliente/checkout?utm_source=teste')
    expect(destino('/campanha/oferta')).toBeUndefined()
    expect(destino('/cliente/campanha/oferta')).toBe('/campanha/oferta?utm_source=teste')
  })
})
