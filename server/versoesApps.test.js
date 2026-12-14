import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { metadadosPainel } from '../scripts/versoes-android.mjs'
import { estadoDaVersao, mostrarVersoes } from '../public/baixar/versoes.js'

describe('central pública de versões', () => {
  it('identifica a revisão do build e os APKs pelo nome do flavor', () => {
    const gradle = '    create("sentinela") {\n        versionCode = 10\n        versionName = "1.2.7"\n    }\n    create("licitaforce") {\n        versionCode = 8\n        versionName = "1.0.7"\n        if (firebase) {\n            resValue()\n        }\n    }'
    const dados = metadadosPainel(gradle, { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), GITHUB_SHA: 'b'.repeat(40) })
    expect(dados).toEqual({ revisao: 'aaaaaaaa', apps: { licitaforce: { codigo: 8, nome: '1.0.7' }, sentinela: { codigo: 10, nome: '1.2.7' } } })
    expect(metadadosPainel('', { VERCEL_GIT_COMMIT_SHA: 'inválido' })).toEqual({ revisao: null, apps: { licitaforce: null, sentinela: null } })
  })

  it('não diz que o APK mais novo do GitHub já saiu só porque houve um deploy web', () => {
    expect(estadoDaVersao({ codigo: 9, nome: '1.0.8' }, 8, '1.0.7')).toEqual({
      mensagem: 'APK publicado: build 8. O número da versão ainda não pôde ser confirmado.', local: '1.0.7', orientacao: null,
    })
    expect(estadoDaVersao({ codigo: 9, nome: '1.0.8' }, null, '1.0.7').mensagem).not.toContain('1.0.8')
  })

  it('mostra duas versões sem inferir a instalação do outro APK', async () => {
    const elementos = new Map()
    const doc = { getElementById(id) { if (!elementos.has(id)) elementos.set(id, {}); return elementos.get(id) } }
    const respostas = {
      '/baixar/compilacao.json': { revisao: 'aaaabbbb', apps: { licitaforce: { codigo: 8, nome: '1.0.7' }, sentinela: { codigo: 10, nome: '1.2.7' } } },
      '/baixar/versoes.json': { licitaforce: 8, sentinela: 10 },
    }
    const buscar = async (url) => ({ ok: true, json: async () => respostas[url] })
    await mostrarVersoes(doc, { navigator: { userAgent: 'Android LicitaForceApp/1.0.6' } }, buscar)
    expect(elementos.get('revisao').textContent).toContain('aaaabbbb')
    expect(elementos.get('licitaforce-instalado').textContent).toContain('1.0.6')
    expect(elementos.get('licitaforce-orientacao').textContent).toContain('mais recente')
    expect(elementos.get('sentinela-instalado').hidden).toBe(true)
    expect(elementos.get('sentinela-publicado').textContent).toContain('1.2.7')
    await mostrarVersoes(doc, { navigator: { userAgent: 'Android' }, LFNativo: { versao: () => '1.2.7' } }, buscar)
    expect(elementos.get('sentinela-instalado').textContent).toContain('1.2.7')
    expect(elementos.get('sentinela-orientacao').textContent).toContain('basta reabrir')
    expect(elementos.get('licitaforce-instalado').hidden).toBe(true)
  })

  it('mantém downloads no domínio e rotas de APK legadas', () => {
    const html = readFileSync('public/baixar/index.html', 'utf8')
    const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
    expect(config.rewrites).toContainEqual({ source: '/baixar', destination: '/baixar/index.html' })
    expect(config.rewrites).toContainEqual({ source: '/baixar/versoes.json', destination: '/api/baixar-app?metadados=versoes' })
    for (const app of ['licitaforce', 'sentinela']) {
      expect(html).toContain(`href="/baixar/${app}.apk"`)
      expect(config.rewrites.some(r => r.source === `/baixar/${app}.apk` && r.destination.startsWith('/api/baixar-app'))).toBe(true)
    }
  })
})
