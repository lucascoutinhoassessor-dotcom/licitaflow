import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const arquivo = (p: string) => readFileSync(p, 'utf8')
const config = JSON.parse(arquivo('vercel.json'))
const home = 'https://licitaforce.com.br/'
const guia = '/guias/encontrar-editais-pncp'
const headers = (chave: string) => config.headers.filter(h => h.headers.some(x => x.key === chave))
const rewriteSpa = config.rewrites.find(r => r.destination === '/index.html')

describe('descoberta e indexação das páginas públicas do LicitaForce', () => {
  it('publica arquivos reais e o sitemap só lista páginas públicas canônicas', () => {
    expect(arquivo('public/robots.txt')).toMatch(/^User-agent: \*\nAllow: \/\n/)
    expect(arquivo('public/robots.txt')).toContain('Sitemap: https://licitaforce.com.br/sitemap.xml')
    expect(arquivo('public/robots.txt')).not.toMatch(/Disallow|noindex/i)
    const xml = arquivo('public/sitemap.xml')
    expect(xml).toContain('http://www.sitemaps.org/schemas/sitemap/0.9')
    expect([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1])).toEqual([home, new URL(guia, home).href])
    expect(xml).not.toContain('<lastmod>')
    const match = new RegExp(`^${rewriteSpa.source}$`)
    for (const p of ['/robots.txt', '/sitemap.xml', '/api/resultados', '/assets/main.js', '/pncp-arquivos/1', '/offline.html', '/sw.js']) expect(match.test(p), p).toBe(false)
    for (const p of ['/', '/app', '/master/clientes/abc', '/convite/abc', '/redefinir-senha', '/entrar', '/mercados/leiloes', '/checkout']) expect(match.test(p), p).toBe(true)
  })
  it('publica o guia legível sem JavaScript, com link na landing e alias único', () => {
    const html = arquivo(`public${guia}.html`)
    expect(html).toContain(`<link rel="canonical" href="${new URL(guia, home).href}">`)
    expect(html).toMatch(/<h1[^>]*>[^<]+<\/h1>/)
    expect(html).not.toMatch(/<script|noindex/i)
    expect(arquivo('src/pages/landing/Landing.tsx')).toContain(`href="${guia}"`)
    expect(config.redirects).toContainEqual({ source: `${guia}.html`, destination: guia, permanent: true })
    const regrada = config.rewrites.find(r => r.source === guia)
    expect(regrada).toEqual({ source: guia, destination: `${guia}.html` })
    expect(config.rewrites.indexOf(regrada)).toBeLessThan(config.rewrites.indexOf(rewriteSpa))
  })
  it('usa canonical HTTP na home e impede indexação de login, pagamentos e área autenticada sem bloquear rastreio no robots', () => {
    expect(config.headers.every(r => r.headers.every(h => typeof h.key === 'string' && typeof h.value === 'string'))).toBe(true)
    expect(headers('Link')).toEqual([{ source:'/',headers:[{key:'Link',value:`<${home}>; rel="canonical"`}]}])
    const cfg = headers('X-Robots-Tag')
    expect(cfg.every(x => x.headers.some(h => h.key === 'X-Robots-Tag' && h.value === 'noindex'))).toBe(true)
    const r = new RegExp(`^${cfg[0].source}$`)
    for (const p of ['/cliente', '/cliente/', '/cliente/entrar', '/cliente/checkout', '/cliente/app', '/cliente/app/processos/12', '/app', '/app/', '/app/processos/12', '/master', '/master/entrar', '/mercados', '/mercados/veiculos', '/checkout', '/obrigado', '/entrar', '/cadastro', '/recuperar-senha', '/redefinir-senha', '/confirmar-email', '/convite/abc', '/cobrancas', '/suporte', '/onboarding']) expect(r.test(p), p).toBe(true)
    for (const p of ['/', '/clientela', '/cliente-faq', '/api/pagamentos', '/robots.txt', '/sitemap.xml', '/artigos/perguntas', '/aplicativo', guia]) expect(r.test(p), p).toBe(false)
    expect(arquivo('index.html')).toMatch(/<title>LicitaForce \| Plataforma de Gestão de Licitações e Pregões<\/title>/)
  })
})
