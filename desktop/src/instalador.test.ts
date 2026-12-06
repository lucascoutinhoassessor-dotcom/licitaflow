import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import inst from './instalador.cjs'

/** spawn de mentira: 'ok' começa o processo, 'eperm' falha como o antivírus faz. */
function spawnQue(resultado: 'ok' | 'eperm' | 'lanca') {
  return vi.fn(() => {
    if (resultado === 'lanca') throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' })
    const p = Object.assign(new EventEmitter(), { unref: vi.fn() })
    setTimeout(() => (resultado === 'ok' ? p.emit('spawn') : p.emit('error', Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }))), 0)
    return p
  })
}

describe('abrir o instalador da atualização', () => {
  it('caminho normal: instala em silêncio e pede para abrir o programa de novo', async () => {
    const spawn = spawnQue('ok'), abrir = vi.fn()
    expect(await inst.abrirInstalador({ caminho: 'C:/x/Setup.exe', spawn, abrirComWindows: abrir })).toBe('silencioso')
    expect(spawn.mock.calls[0][1]).toEqual(['--updated', '/S', '--force-run'])
    expect(abrir).not.toHaveBeenCalled()
  })

  it('antivírus recusa (EPERM): abre o instalador pelo Windows', async () => {
    for (const modo of ['eperm', 'lanca'] as const) {
      const abrir = vi.fn(async () => '')
      expect(await inst.abrirInstalador({ caminho: 'C:/x/Setup.exe', spawn: spawnQue(modo), abrirComWindows: abrir })).toBe('janela')
      expect(abrir).toHaveBeenCalledWith('C:/x/Setup.exe')
    }
  })

  it('nada abre: bloqueado (o programa continua aberto e oferece o download)', async () => {
    const registrar = vi.fn()
    expect(await inst.abrirInstalador({ caminho: 'C:/x/Setup.exe', spawn: spawnQue('eperm'), abrirComWindows: async () => 'Access denied', registrar })).toBe('bloqueado')
    expect(registrar).toHaveBeenCalledTimes(2)
    expect(await inst.abrirInstalador({ caminho: null, spawn: spawnQue('ok'), abrirComWindows: async () => '' })).toBe('bloqueado')
  })

  it('link do instalador da versão', () => {
    expect(inst.linkInstalador('0.2.13')).toBe('https://github.com/lucascoutinhoassessor-dotcom/licitaflow/releases/download/v0.2.13/LicitaForce-Pregao-ao-Vivo-Setup.exe')
    expect(inst.linkInstalador('x; rm')).toBe('https://github.com/lucascoutinhoassessor-dotcom/licitaflow/releases/latest')
  })
})
