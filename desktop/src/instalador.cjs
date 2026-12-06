// Abre o instalador da versão nova já baixada. Antivírus como o Avast às vezes recusam que o programa inicie
// um instalador recém-baixado (o Windows devolve "spawn EPERM"). Antes, o atualizador fechava o programa
// mesmo assim e ele não voltava. Agora tenta em ordem e só fecha o programa quando o instalador abriu:
//  1. instalação silenciosa que abre o programa de novo no fim (o caminho normal);
//  2. o instalador com a janela dele, aberto pelo Windows (como um clique duplo no arquivo);
//  3. nada abriu: devolve 'bloqueado' para a tela oferecer o download do instalador pelo navegador.

/** Inicia um processo e espera saber se ele começou de verdade (o erro do Windows chega depois, por evento). */
function iniciar(spawn, arquivo, args) {
  return new Promise((resolve, reject) => {
    let filho
    try { filho = spawn(arquivo, args, { detached: true, stdio: 'ignore' }) } catch (e) { reject(e); return }
    filho.once('error', reject)
    filho.once('spawn', () => { filho.unref?.(); resolve() })
  })
}

/**
 * caminho: instalador baixado. spawn: child_process.spawn. abrirComWindows: shell.openPath (devolve '' quando deu certo).
 * Devolve 'silencioso' | 'janela' | 'bloqueado'.
 */
async function abrirInstalador({ caminho, spawn, abrirComWindows, registrar = () => {} }) {
  if (!caminho) return 'bloqueado'
  try {
    await iniciar(spawn, caminho, ['--updated', '/S', '--force-run'])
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
