import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adiarAvisoNativo, appNativoInstalado, avisoNativoAdiado, linkAbrirNoApp, PACOTE_ANDROID } from './instalacao'
import { noAppNativo } from './pwa'

let dados: Map<string, string>
const nav: Record<string, unknown> = {}
beforeEach(() => {
  dados = new Map()
  for (const k of Object.keys(nav)) delete nav[k]
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => dados.set(k, v),
    removeItem: (k: string) => dados.delete(k),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('app LicitaForce para Android', () => {
  it('link abre o app pelo pacote e cai no site sem ele', () => {
    const l = linkAbrirNoApp('/app/agentes?x=1', 'https://licitaforce.com.br')
    expect(l).toBe(`intent://licitaforce.com.br/app/agentes?x=1#Intent;scheme=https;package=${PACOTE_ANDROID};S.browser_fallback_url=${encodeURIComponent('https://licitaforce.com.br/app/agentes?x=1')};end`)
  })

  it('reconhece o app instalado pelo Chrome e guarda a resposta', async () => {
    nav.getInstalledRelatedApps = (async () => [{ platform: 'play', id: PACOTE_ANDROID }])
    expect(await appNativoInstalado()).toBe(true)
    nav.getInstalledRelatedApps = undefined
    expect(await appNativoInstalado()).toBe(true)
    nav.getInstalledRelatedApps = (async () => [{ platform: 'webapp', url: '/manifest.webmanifest' }])
    expect(await appNativoInstalado()).toBe(false)
    nav.getInstalledRelatedApps = undefined
    expect(await appNativoInstalado()).toBe(false)
  })

  it('aviso fechado volta depois de uma semana', () => {
    expect(avisoNativoAdiado(1_000)).toBe(false)
    adiarAvisoNativo(1_000)
    expect(avisoNativoAdiado(1_000 + 6 * 86_400_000)).toBe(true)
    expect(avisoNativoAdiado(1_000 + 8 * 86_400_000)).toBe(false)
  })

  it('reconhece a página aberta dentro do app', () => {
    nav.userAgent = 'Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile'
    expect(noAppNativo()).toBe(false)
    nav.userAgent += ' LicitaForceApp/1.0.1'
    expect(noAppNativo()).toBe(true)
  })
})
