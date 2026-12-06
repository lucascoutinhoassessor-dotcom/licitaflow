// Abre o instalador da versão nova já baixada. Antivírus como o Avast às vezes recusam que o programa inicie
// um instalador recém-baixado (o Windows devolve "spawn EPERM"). Antes, o atualizador fechava o programa
// mesmo assim e ele não voltava. Agora tenta em ordem e só fecha o programa quando o instalador abriu:
//  1. instalação silenciosa que abre o programa de novo no fim (o caminho normal);
//  2. o instalador com a janela dele, aberto pelo Windows (como um clique duplo no arquivo);
//  3. nada abriu: devolve 'bloqueado' para a tela oferecer o download do instalador pelo navegador.

const ESPERA_ANTIVIRUS_MS = 150_000

/**
 * Inicia o instalador pelo PowerShell (Start-Process), que volta assim que o instalador começou. Iniciar o
 * instalador direto travava o programa ("Não está respondendo") por até 2 minutos enquanto o antivírus
 * examinava o arquivo: a criação do processo prende quem a pede. Assim quem espera é o PowerShell, e a tela
 * segue respondendo. Com erro, o Start-Process não abre caixa de mensagem (o "start" do cmd abria).
 * O caminho vai por variável de ambiente: nada de aspas montadas na linha de comando.
 */
function iniciar(spawn, arquivo, args, esperaMs = ESPERA_ANTIVIRUS_MS) {
  return new Promise((resolve, reject) => {
    const lista = args.map((a) => `'${String(a).replace(/'/g, "''")}'`).join(',')
    const comando = `try { Start-Process -FilePath $env:LF_INSTALADOR -ArgumentList ${lista} -ErrorAction Stop; exit 0 } catch { exit 1 }`
    let filho
    try {
      filho = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', comando],
        { windowsHide: true, stdio: 'ignore', env: { ...process.env, LF_INSTALADOR: arquivo } })
    } catch (e) { reject(e); return }
    const tempo = setTimeout(() => reject(new Error('O instalador não abriu em ' + Math.round(esperaMs / 1000) + ' s')), esperaMs)
    filho.once('error', (e) => { clearTimeout(tempo); reject(e) })
    filho.once('exit', (codigo) => { clearTimeout(tempo); codigo === 0 ? resolve() : reject(new Error('Start-Process saiu com código ' + codigo)) })
  })
}

/**
 * caminho: instalador baixado. spawn: child_process.spawn. abrirComWindows: shell.openPath (devolve '' quando deu certo).
 * Devolve 'silencioso' | 'janela' | 'bloqueado'.
 */
async function abrirInstalador({ caminho, spawn, abrirComWindows, registrar = () => {}, esperaMs }) {
  if (!caminho) return 'bloqueado'
  try {
    await iniciar(spawn, caminho, ['--updated', '/S', '--force-run'], esperaMs)
    return 'silencioso'
  } catch (e) { registrar('instalador silencioso recusado', e) }
  try {
    const erro = await abrirComWindows(caminho)
    if (!erro) return 'janela'
    registrar('instalador pelo Windows recusado', erro)
  } catch (e) { registrar('instalador pelo Windows recusado', e) }
  return 'bloqueado'
}

const PAGINA_RELEASES = 'https://github.com/lucascoutinhoassessor-dotcom/licitaflow/releases'

/** Link direto do instalador da versão (o navegador baixa; o usuário abre o arquivo). */
function linkInstalador(versao) {
  return /^\d+\.\d+\.\d+$/.test(String(versao ?? ''))
    ? `${PAGINA_RELEASES}/download/v${versao}/LicitaForce-Pregao-ao-Vivo-Setup.exe`
    : `${PAGINA_RELEASES}/latest`
}

module.exports = { abrirInstalador, linkInstalador }
