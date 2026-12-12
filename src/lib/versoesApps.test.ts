import { describe, expect, it } from 'vitest'
import { compararVersoes, versoesPublicadas } from './versoesApps'

describe('versoesApps', () => {
  it('lê a versão de cada app dos arquivos do repositório', () => {
    const v = versoesPublicadas()
    for (const app of ['licitaforce', 'sentinela', 'pregao'] as const) expect(v[app]).toMatch(/^\d+\.\d+\.\d+$/)
  })
  it('separa a versão de cada flavor', () => {
    const g = 'create("sentinela") { versionName = "1.2.4" }\ncreate("licitaforce") { versionName = "1.0.3" }'
    expect(versoesPublicadas(g, '{"version":"0.2.23"}')).toEqual({ sentinela: '1.2.4', licitaforce: '1.0.3', pregao: '0.2.23' })
  })
  it('compara número a número', () => {
    expect(compararVersoes('1.2.10', '1.2.9')).toBe(1)
    expect(compararVersoes('1.0.2', '1.0.3')).toBe(-1)
    expect(compararVersoes('1.0', '1.0.0')).toBe(0)
  })
})
