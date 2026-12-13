import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// build/installer.nsh entra no script do electron-builder (25.1.8) ANTES dos arquivos dele. Duas armadilhas
// que já derrubaram o build do instalador no Windows:
//  - com customCheckAppRunning definido, o electron-builder não inclui getProcessInfo.nsh nem declara $pid,
//    que a checagem padrão (_CHECK_APP_RUNNING) usa;
//  - $uninstallerFileNameTemp e $installationDir só são declarados depois, dentro de uninstallOldVersion:
//    usados aqui viram texto literal (aviso 6000) e a nova tentativa de desinstalar rodaria um caminho vazio.
const nsh = readFileSync(join(__dirname, '..', 'build', 'installer.nsh'), 'utf8')
const codigo = nsh.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')

describe('build/installer.nsh', () => {
  it('traz a biblioteca e a variável que a checagem padrão do programa aberto precisa', () => {
    expect(codigo).toMatch(/!include\s+"getProcessInfo\.nsh"/)
    expect(codigo).toMatch(/^Var pid$/m)
    expect(codigo).toContain('!insertmacro _CHECK_APP_RUNNING')
  })
  it('não usa variáveis que o electron-builder só declara depois', () => {
    expect(codigo).not.toMatch(/\$uninstallerFileNameTemp|\$installationDir|\$uninstallerFileName\b/)
    expect(codigo).toContain('$PLUGINSDIR\\old-uninstaller.exe')
  })
  it('não usa rótulos (as duas conferências entram na mesma função)', () => {
    expect(codigo).not.toMatch(/^\s*[A-Za-z_][\w.]*:\s*$/m)
  })
})
