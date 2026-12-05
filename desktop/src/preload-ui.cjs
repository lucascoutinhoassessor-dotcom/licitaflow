// Ponte da janela principal: só estas funções chegam à tela, nada do Node.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('pav', {
  estado: () => ipcRenderer.invoke('estado'),
  entrar: (email, senha) => ipcRenderer.invoke('entrar', { email, senha }),
  sair: () => ipcRenderer.invoke('sair'),
  contas: () => ipcRenderer.invoke('contas'),
  trocarOrg: (id) => ipcRenderer.invoke('trocarOrg', id),
  abrirPortal: (id, ambiente) => ipcRenderer.invoke('abrirPortal', { id, ambiente }),
  situacao: (sessaoId, situacao) => ipcRenderer.invoke('situacao', { sessaoId, situacao }),
  abrirSite: (rota) => ipcRenderer.invoke('abrirSite', rota),
  estrategia: (portal, chave, item, parcial) => ipcRenderer.invoke('estrategia', { portal, chave, item, parcial }),
  classificacao: (portal, chave, item) => ipcRenderer.invoke('classificacao', { portal, chave, item }),
  simulacao: (ligada) => ipcRenderer.invoke('simulacao', ligada),
  pararTudo: () => ipcRenderer.invoke('pararTudo'),
  atualizarAgora: () => ipcRenderer.invoke('atualizarAgora'),
  demo: (ligar) => ipcRenderer.invoke('demo', ligar),
  irParaDisputas: (id) => ipcRenderer.invoke('irParaDisputas', id),
  mostrarPortal: (id) => ipcRenderer.invoke('mostrarPortal', id),
  esconderPortal: (id) => ipcRenderer.invoke('esconderPortal', id),
  ocultarPortal: (ligado) => ipcRenderer.invoke('ocultarPortal', ligado),
  abrirSala: (portal, chave) => ipcRenderer.invoke('abrirSala', { portal, chave }),
  atualizarPropostas: (id) => ipcRenderer.invoke('atualizarPropostas', id),
  aoIrParaPropostas: (fn) => ipcRenderer.on('irParaPropostas', (_e, d) => fn(d)),
  aoEstado: (fn) => ipcRenderer.on('estado', (_e, d) => fn(d)),
  aoIrParaDisputa: (fn) => ipcRenderer.on('irParaDisputa', (_e, d) => fn(d)),
  aoTocar: (fn) => ipcRenderer.on('tocar', (_e, d) => fn(d)),
})
