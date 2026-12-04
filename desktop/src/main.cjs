// LicitaForce Pregão ao Vivo — processo principal.
// Janela principal (login no LicitaForce, sessões e eventos) + uma janela por portal, onde o usuário faz o
// login e resolve o captcha com as próprias mãos. O programa acompanha a sala e manda os eventos ao site.
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, safeStorage, shell } = require('electron')
const os = require('node:os')
const path = require('node:path')
const { criarNuvem } = require('./nuvem.cjs')
const { monitorar, criarAmostrador } = require('./monitor.cjs')
const { acompanharJanelas } = require('./janelasPortal.cjs')
const config = require('./config.cjs')
const comprasgov = require('./conectores/comprasgov.cjs')
const { bll, bnc, licitanet, pcp } = require('./conectores/generico.cjs')
const { criarMaquina, moeda } = require('./maquina.cjs')
const { criarEstrategias } = require('./estrategias.cjs')
const { criarDemo, CHAVE_DEMO, ITENS_DEMO } = require('./demo.cjs')
const { classificacao } = require('./classificacao.cjs')

// "demo" é o pregão de mentira da demonstração: usa a leitura do Compras.gov, mas nunca envia nada.
const CONECTORES = { comprasgov, bll, bnc, licitanet, pcp, demo: { ...comprasgov, id: 'demo', nome: 'Demonstração', tituloDaChave: () => 'Demonstração · Pregão 90001/2026 (nada é enviado)', codigoEnviarLance: () => { throw new Error('Demonstração não envia lances') } } }
let demo = null
let demoTimer = null
const PORTAIS_FUTUROS = []

// Registro local de erros (userData/registro.log), para o suporte entender um problema no computador do cliente.
function registrar(...partes) {
  try {
    const arq = path.join(app.getPath('userData'), 'registro.log')
    require('node:fs').appendFileSync(arq, `[${new Date().toISOString()}] ${partes.map((p) => (p instanceof Error ? p.stack : String(p))).join(' ')}\n`)
  } catch { /* sem registro */ }
}
process.on('uncaughtException', (e) => registrar('erro', e))
process.on('unhandledRejection', (e) => registrar('promessa', e))

// Autoteste usa um perfil separado: não mexe na conta nem nas estratégias do programa instalado.
if (process.env.LICITAFORCE_AUTOTESTE) app.setPath('userData', path.join(os.tmpdir(), 'licitaforce-pav-autoteste'))
if (!app.requestSingleInstanceLock()) app.quit()
app.setAppUserModelId('br.com.licitaforce.pregaoaovivo')

let principal = null
let bandeja = null
let saindo = false
let nuvem = null
const portais = new Map() // id do conector → { janela, parar, logado, estado: Map por chave }
const recentes = [] // últimos eventos para a janela principal
const status = { conectado: false, erro: '', ultimoEnvio: null }
const icone = path.join(__dirname, '..', 'build', 'icon.png')
let estrategias = null
let maquina = null
const historico = [] // lances da máquina (enviados e simulados), para a tela

let telaCongelada = false // autoteste: a tela de exemplo não é trocada pelo estado real
function enviarUi(canal, dados) { if (telaCongelada && canal === 'estado') return; if (principal && !principal.isDestroyed()) principal.webContents.send(canal, dados) }

function estadoUi() {
  return {
    versao: app.getVersion(), computador: os.hostname(),
    conta: nuvem?.org ? { org: nuvem.org } : null,
    status, sessoes: nuvem?.sessoes ?? [], recentes: recentes.slice(0, 80),
    portais: [
      ...Object.values(CONECTORES).filter((c) => c.id !== 'demo').map((c) => ({ id: c.id, nome: c.nome, disponivel: true, aberto: portais.has(c.id), logado: !!portais.get(c.id)?.logado, treinamento: !!c.entradas.treinamento, soAcompanha: c.lances === false })),
      ...PORTAIS_FUTUROS.map((p) => ({ ...p, disponivel: false })),
    ],
    pendentes: nuvem?.pendentes() ?? 0,
    atualizacao,
    guia: guiaUi(),
    demo: !!demo,
    simulacao: estrategias?.simulacao ?? true,
    disputa: disputaUi(),
    historico: historico.slice(0, 40),
  }
}

/** Em que passo o usuário está (para o passo a passo do topo da tela). */
function guiaUi() {
  const regs = [...portais.values()]
  const itens = regs.flatMap((r) => [...r.ctx.estado.values()])
  return {
    conta: !!nuvem?.org,
    portalAberto: regs.length > 0,
    portalLogado: regs.some((r) => r.logado),
    salaAberta: itens.length > 0,
    maquinaLigada: itens.some((it) => it.chave && estrategias?.de(CONECTORES.comprasgov.id, it.chave, it.item).ligado),
  }
}

/** Itens de cada pregão aberto nas janelas dos portais, com a estratégia e o que o motor decidiu. */
function disputaUi() {
  const lista = []
  for (const [idConector, reg] of [...portais, ...(demo ? [['demo', { ctx: demo.ctx }]] : [])]) {
    const conector = CONECTORES[idConector]
    const chaves = [...new Set([...reg.ctx.estado.values()].map((x) => x.chave).filter(Boolean))]
    for (const chave of chaves) {
      const itens = conector.itensDe(reg.ctx, chave).map((it) => {
        const k = `${idConector}:${chave}:${it.item}`
        return { ...it, apiBase: undefined, estrategia: estrategias.de(idConector, chave, it.item), decisao: maquina?.decisaoDe(k) ?? null }
      })
      lista.push({ portal: idConector, podeLances: conector.lances !== false, chave, titulo: nuvem?.sessaoPorChave(idConector, chave)?.titulo ?? conector.tituloDaChave(chave), itens })
    }
  }
  return lista
}
const atualizarUi = () => enviarUi('estado', estadoUi())

function criarPrincipal() {
  principal = new BrowserWindow({
    width: 1040, height: 760, minWidth: 720, minHeight: 560, title: 'LicitaForce Pregão ao Vivo', icon: icone,
    backgroundColor: '#0b1220', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-ui.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  principal.loadFile(path.join(__dirname, 'ui', 'index.html'))
  principal.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' } })
  principal.webContents.on('will-navigate', (e) => e.preventDefault())
  // Fechar a janela deixa o programa acompanhando na bandeja; sair só pelo menu.
  principal.on('close', (e) => {
    if (saindo) return
    e.preventDefault(); principal.hide()
    if (portais.size && Notification.isSupported()) new Notification({ title: 'Pregão ao Vivo continua acompanhando', body: 'O programa segue na bandeja, ao lado do relógio.', silent: true }).show()
  })
}

function criarBandeja() {
  bandeja = new Tray(nativeImage.createFromPath(icone).resize({ width: 16, height: 16 }))
  bandeja.setToolTip('LicitaForce Pregão ao Vivo')
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o Pregão ao Vivo', click: () => { principal.show(); principal.focus() } },
    { type: 'separator' },
    { label: 'Sair', click: () => { saindo = true; app.quit() } },
  ]))
  bandeja.on('click', () => { principal.show(); principal.focus() })
}

// ---------- avisos ----------
const IMPORTANTE = (e) => e.tipo === 'convocacao' || e.tipo === 'situacao' || e.cita_cliente || (e.tipo === 'mensagem' && e.autor === 'Pregoeiro') ||
  (e.tipo === 'fase' && /aleat|encerr|aceit|habilit|recurso|suspens|desempate|adjudic|negocia/i.test(e.texto))

function avisar(sessao, e) {
  if (!IMPORTANTE(e)) return
  const titulo = e.tipo === 'convocacao' ? 'Convocação do pregoeiro' : e.cita_cliente ? 'O pregoeiro citou sua empresa' : e.tipo === 'fase' ? 'Mudança na sessão' : 'Mensagem na sessão'
  if (Notification.isSupported()) {
    const n = new Notification({ title: titulo, body: `${sessao.titulo ?? sessao.chave}\n${e.texto}`.slice(0, 250), icon: icone, urgency: 'critical' })
    n.on('click', () => { principal.show(); principal.focus() })
    n.show()
  }
  enviarUi('tocar', { forte: e.tipo === 'convocacao' || e.cita_cliente })
}

// ---------- portais ----------
function abrirPortal(idConector, ambiente = 'producao') {
  const conector = CONECTORES[idConector]
  if (!conector) throw new Error('Portal ainda não disponível.')
  const aberto = portais.get(idConector)
  if (aberto && !aberto.janela.isDestroyed()) { aberto.janela.show(); aberto.janela.focus(); return }

  const particao = `persist:portal-${idConector}`
  const janela = new BrowserWindow({
    width: 1280, height: 860, title: `${conector.nome} — Pregão ao Vivo`, icon: icone, autoHideMenuBar: true,
    webPreferences: { partition: particao, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  })
  // Agente de navegador comum (alguns portais recusam o "Electron" no identificador).
  janela.webContents.setUserAgent(janela.webContents.getUserAgent().replace(/\s(Electron|licitaforce[^/]*)\/\S+/gi, ''))
  const ctx = { estado: new Map(), apis: new Map(), empresas: [] }
  const reg = { janela, ativo: janela.webContents, logado: false, ctx, parar: null, ambiente }
  portais.set(idConector, reg)
  const amostrar = criarAmostrador(path.join(app.getPath('userData'), 'descoberta', idConector))

  reg.parar = acompanharJanelas(janela, conector, monitorar, {
    contexto: () => { ctx.empresas = nuvem?.empresas ?? []; ctx.agora = new Date(); return ctx },
    amostrar: config.descoberta ? amostrar : null,
    aoLogin: () => { reg.logado = true; atualizarUi() },
    // Nos portais em fase de acompanhamento, a sessão nasce com o primeiro evento da sala (não a cada processo aberto).
    aoChave: (chave) => { if (!conector.sessaoSoComEventos) comecar(conector, chave).catch((e) => falha(e)) },
    aoEventos: (chave, eventos) => { avaliar(idConector); anunciarSala(idConector, chave); receber(conector, chave, eventos).catch((e) => falha(e)) },
    aoErro: (m) => falha(new Error(m)),
  }, (wc) => { reg.ativo = wc })
  janela.on('closed', () => { reg.parar?.(); portais.delete(idConector); atualizarUi() })
  janela.loadURL(conector.entradas[ambiente] ?? conector.entradas.producao)
  atualizarUi()
}

/** Primeira vez que os itens de uma sala aparecem: traz o Pregão ao Vivo para a frente, já na máquina de lances. */
function anunciarSala(idConector, chave) {
  const reg = portais.get(idConector)
  const conector = CONECTORES[idConector]
  if (!reg || !chave) return
  if (!reg.anunciadas) reg.anunciadas = new Set()
  if (reg.anunciadas.has(chave) || !conector.itensDe(reg.ctx, chave).length) return
  reg.anunciadas.add(chave)
  const titulo = nuvem?.sessaoPorChave(idConector, chave)?.titulo ?? conector.tituloDaChave(chave)
  if (Notification.isSupported()) new Notification({ title: 'Sala de disputa reconhecida', body: `${titulo}
Os itens já estão na máquina de lances do Pregão ao Vivo.`, icon: icone }).show()
  if (principal && !principal.isDestroyed()) { principal.show(); principal.focus() }
  atualizarUi()
  enviarUi('irParaDisputa', { portal: idConector, chave })
}

async function comecar(conector, chave) {
  if (!nuvem?.org) return
  const s = await nuvem.garantirSessao(conector.id, chave, conector.tituloDaChave(chave))
  atualizarUi()
  return s
}

async function receber(conector, chave, eventos) {
  if (!nuvem?.org) return
  let s = nuvem.sessaoPorChave(conector.id, chave)
  if (!s) s = await comecar(conector, chave)
  if (!s || s.situacao !== 'acompanhando') return
  nuvem.enfileirar(s.id, eventos)
  for (const e of eventos) {
    recentes.unshift({ ...e, sessao: s.titulo ?? s.chave })
    avisar(s, e)
  }
  recentes.splice(200)
  atualizarUi()
}

function falha(e) {
  status.erro = e?.message ?? String(e)
  atualizarUi()
}

/** Estado da máquina mandado com o sinal de vida (o master vê quem está dando lances agora). */
function estadoMaquina() {
  const itens = []
  for (const [id, reg] of portais) {
    for (const it of reg.ctx.estado.values()) {
      if (!it.chave) continue
      const e = estrategias.de(id, it.chave, it.item)
      if (e.ligado) itens.push({ chave: it.chave, item: it.item, minimo: e.minimo, titulo: nuvem?.sessaoPorChave(id, it.chave)?.titulo ?? CONECTORES[id].tituloDaChave(it.chave), descricao: String(it.descricao ?? '').slice(0, 80) })
    }
  }
  return { simulacao: estrategias.simulacao, itens_ligados: itens.slice(0, 50), demo: !!demo, portais_logados: [...portais].filter(([, r]) => r.logado).map(([id]) => id) }
}

// ---------- ciclo ----------
async function ciclo() {
  if (!nuvem) return
  try {
    if (nuvem.org) {
      await nuvem.sinalDeVida(estadoMaquina())
      const n = await nuvem.enviarFila()
      status.conectado = true
      if (n) status.ultimoEnvio = new Date().toISOString()
      if (status.erro && /internet|conex/i.test(status.erro)) status.erro = ''
    }
  } catch (e) {
    status.conectado = false
    status.erro = nuvem.erroAmigavel(e)
  }
  atualizarUi()
}

// ---------- máquina de lances (ciclo em maquina.cjs) ----------
function registrarLance({ titulo, item, chave, valor, enviado, texto }) {
  if (chave === CHAVE_DEMO) {
    demo?.aplicarLance(item, valor)
    texto = `Demonstração: a máquina deu lance de ${moeda(valor)} no item ${item}.`
    enviado = false
  }
  const e = { tipo: enviado ? 'lance' : 'aviso', item, autor: 'Máquina de lances', texto, quando: new Date().toISOString(), cita_cliente: false, prazo: null }
  historico.unshift({ ...e, sessao: titulo, simulado: !enviado })
  historico.splice(100)
  recentes.unshift({ ...e, sessao: titulo })
  recentes.splice(200)
  if (!enviado) registrar('maquina', chave, item, texto)
  // Lance de verdade também vai para a linha do tempo no LicitaForce.
  const s = enviado ? nuvem?.sessaoPorChave('comprasgov', chave) : null
  if (s && s.situacao === 'acompanhando') {
    nuvem.enfileirar(s.id, [{ tipo: 'lance', item, autor: 'Máquina de lances', texto: `Lance enviado pela máquina: ${moeda(valor)}`, quando: e.quando, prazo: null, cita_cliente: false,
      impressao: require('node:crypto').createHash('sha1').update(`maquina|${chave}|${item}|${valor}|${e.quando}`).digest('hex') }])
  }
  atualizarUi()
}

function avaliar(idConector) {
  const ctx = idConector === 'demo' ? demo?.ctx : portais.get(idConector)?.ctx
  if (!ctx || !maquina) return
  const { mudou } = maquina.avaliar(idConector, CONECTORES[idConector], ctx)
  if (mudou) atualizarUi()
}

// ---------- demonstração ----------
function iniciarDemo() {
  pararDemo()
  demo = criarDemo({
    aoEvento: (e) => {
      recentes.unshift({ tipo: e.tipo, item: e.item ?? null, autor: 'Demonstração', texto: e.texto, quando: new Date().toISOString(), cita_cliente: false, prazo: null, sessao: 'Demonstração' })
      recentes.splice(200)
    },
  })
  demo.iniciar()
  // Valores sugeridos para o cliente só clicar em Ligar (intervalo curto para ver a máquina trabalhando).
  for (const it of ITENS_DEMO) estrategias.mudar('demo', CHAVE_DEMO, it.item, { ligado: false, minimo: it.minimoSugerido, desconto: it.desconto, tipoDesconto: 'valor', intervaloSeg: 3, soNoFim: false })
  demoTimer = setInterval(() => { if (!demo) return; demo.tique(); avaliar('demo'); atualizarUi() }, 3_000)
}

function pararDemo() {
  if (demoTimer) clearInterval(demoTimer)
  demoTimer = null
  if (demo) for (const it of ITENS_DEMO) estrategias.mudar('demo', CHAVE_DEMO, it.item, { ligado: false })
  demo = null
}

// Eventos saem em poucos segundos; o sinal de vida fica no ciclo de 1 minuto.
async function enviarEventos() {
  if (!nuvem?.org || !nuvem.pendentes()) return
  try {
    if (await nuvem.enviarFila()) { status.ultimoEnvio = new Date().toISOString(); status.conectado = true; atualizarUi() }
  } catch (e) { status.conectado = false; status.erro = nuvem.erroAmigavel(e); atualizarUi() }
}

function registrarIpc() {
  ipcMain.handle('estado', () => estadoUi())
  ipcMain.handle('entrar', async (_e, { email, senha }) => {
    if (typeof email !== 'string' || typeof senha !== 'string') throw new Error('Dados inválidos')
    const conta = await nuvem.entrar(email.trim(), senha)
    status.conectado = true; status.erro = ''
    atualizarUi()
    return conta
  })
  ipcMain.handle('sair', async () => {
    for (const p of portais.values()) if (!p.janela.isDestroyed()) p.janela.close()
    await nuvem.sair(); recentes.length = 0; status.conectado = false
    atualizarUi()
  })
  ipcMain.handle('trocarOrg', async (_e, orgId) => { const c = await nuvem.prepararConta(String(orgId)); atualizarUi(); return c })
  ipcMain.handle('contas', async () => nuvem.prepararConta(nuvem.org?.id))
  ipcMain.handle('abrirPortal', (_e, { id, ambiente }) => { abrirPortal(String(id), ambiente === 'treinamento' ? 'treinamento' : 'producao') })
  ipcMain.handle('situacao', async (_e, { sessaoId, situacao }) => {
    if (!['acompanhando', 'pausada', 'encerrada'].includes(situacao)) throw new Error('Situação inválida')
    await nuvem.mudarSituacao(String(sessaoId), situacao)
    await nuvem.carregarSessoes(); atualizarUi()
  })
  ipcMain.handle('estrategia', (_e, { portal, chave, item, parcial }) => {
    if (!CONECTORES[portal] || !/^[A-Za-z0-9._/-]{1,60}$/.test(String(chave)) || !/^\d{1,5}$/.test(String(item))) throw new Error('Item inválido')
    if (parcial?.ligado && CONECTORES[portal].lances === false) throw new Error(`Lances automáticos no ${CONECTORES[portal].nome} ainda não estão disponíveis. Por enquanto o programa acompanha a sala, mostra a classificação e avisa você.`)
    const r = estrategias.mudar(portal, String(chave), String(item), parcial ?? {})
    avaliar(portal); atualizarUi(); void ciclo()
    return r
  })
  ipcMain.handle('classificacao', (_e, { portal, chave, item }) => {
    if (!CONECTORES[portal] || !/^[A-Za-z0-9._/-]{1,60}$/.test(String(chave)) || !/^\d{1,5}$/.test(String(item))) throw new Error('Item inválido')
    const ctx = portal === 'demo' ? demo?.ctx : portais.get(portal)?.ctx
    return ctx ? classificacao(ctx, String(chave), String(item)) : { fonte: 'vazio', linhas: [] }
  })
  ipcMain.handle('irParaDisputas', (_e, id) => {
    const reg = portais.get(String(id))
    const conector = CONECTORES[String(id)]
    if (!reg || reg.janela.isDestroyed() || !conector?.disputas) throw new Error('Abra o portal primeiro.')
    reg.janela.loadURL(conector.disputas[reg.ambiente] ?? conector.disputas.producao)
    reg.janela.show(); reg.janela.focus()
  })
  ipcMain.handle('simulacao', (_e, ligada) => { estrategias.definirSimulacao(ligada !== false); atualizarUi(); void ciclo() })
  ipcMain.handle('demo', (_e, ligar) => { if (ligar) iniciarDemo(); else pararDemo(); atualizarUi() })
  ipcMain.handle('atualizarAgora', () => { if (!instalarAtualizacao(true)) throw new Error('Nenhuma atualização pronta.') })
  ipcMain.handle('pararTudo', () => { estrategias.pararTudo(); for (const id of portais.keys()) avaliar(id); atualizarUi(); void ciclo() })
  ipcMain.handle('abrirSite', (_e, rota) => shell.openExternal(config.siteUrl + (typeof rota === 'string' && rota.startsWith('/') ? rota : '/app/pregao-ao-vivo')))
}

// ---------- atualização automática ----------
// Procura versão nova ao abrir e a cada 30 minutos, baixa em segundo plano e reinicia sozinho para instalar
// quando a máquina de lances está parada. Com itens ligados, espera a disputa acabar (ou o botão "Atualizar agora").
const atualizacao = { estado: 'nenhuma', versao: null, progresso: 0 }
let atualizador = null

const maquinaOcupada = () => (estrategias?.ligados() ?? []).some((k) => !k.startsWith('demo:'))

function instalarAtualizacao(forcar = false) {
  if (!atualizador || atualizacao.estado !== 'pronta') return false
  if (!forcar && maquinaOcupada()) return false
  registrar('atualizando para', atualizacao.versao)
  saindo = true
  setImmediate(() => atualizador.quitAndInstall(true, true)) // instala em silêncio e abre de novo
  return true
}

function atualizacoes() {
  if (!app.isPackaged) return
  try {
    const { autoUpdater } = require('electron-updater')
    atualizador = autoUpdater
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on('update-available', (i) => { Object.assign(atualizacao, { estado: 'baixando', versao: i?.version ?? null, progresso: 0 }); atualizarUi() })
    autoUpdater.on('download-progress', (p) => { atualizacao.progresso = Math.round(p?.percent ?? 0); atualizarUi() })
    autoUpdater.on('update-downloaded', (i) => {
      Object.assign(atualizacao, { estado: 'pronta', versao: i?.version ?? atualizacao.versao, progresso: 100 })
      atualizarUi()
      if (Notification.isSupported()) {
        new Notification({ title: `Pregão ao Vivo ${atualizacao.versao ?? ''} pronto`, body: maquinaOcupada() ? 'A atualização entra quando a máquina de lances estiver parada.' : 'O programa vai reiniciar em 1 minuto para atualizar.', icon: icone, silent: true }).show()
      }
      setTimeout(() => instalarAtualizacao(false), 60_000)
    })
    autoUpdater.on('error', (e) => registrar('atualizacao', e))
    const procurar = () => { if (atualizacao.estado === 'nenhuma') autoUpdater.checkForUpdates().catch((e) => registrar('atualizacao', e)) }
    procurar()
    setInterval(procurar, 30 * 60_000)
    // Atualização baixada esperando a máquina parar: confere a cada 2 minutos.
    setInterval(() => instalarAtualizacao(false), 2 * 60_000)
  } catch (e) { registrar('atualizador', e) }
}

app.on('second-instance', () => { if (principal) { principal.show(); principal.focus() } })
app.on('before-quit', () => { saindo = true })
app.on('window-all-closed', () => { /* continua na bandeja */ })

app.whenReady().then(async () => {
  nuvem = criarNuvem({
    config, safeStorage, nomeComputador: os.hostname().slice(0, 80), versao: app.getVersion(),
    arquivoSessao: path.join(app.getPath('userData'), 'conta.bin'),
  })
  estrategias = criarEstrategias(app.getPath('userData'))
  maquina = criarMaquina({
    estrategias,
    executar: (idPortal, codigo) => {
      const reg = portais.get(idPortal)
      if (!reg || reg.janela.isDestroyed()) return Promise.resolve({ ok: false, status: 0, mensagem: 'A janela do portal está fechada.' })
      const alvo = reg.ativo && !reg.ativo.isDestroyed() ? reg.ativo : reg.janela.webContents
      return alvo.executeJavaScript(codigo, true)
    },
    validarSessao: async (idPortal, chave) => {
      const reg = portais.get(idPortal), sessao = nuvem?.sessaoPorChave(idPortal, chave)
      if (!reg?.logado || !sessao || sessao.situacao !== 'acompanhando') return false
      const wc = reg.ativo
      if (!wc || wc.isDestroyed() || !CONECTORES[idPortal].paginaDoPortal?.(wc.getURL())) return false
      const presente = await wc.executeJavaScript("Boolean(sessionStorage.getItem('accessToken'))")
      if (!presente) { reg.logado = false; atualizarUi() }
      return presente === true
    },
    registrar: registrarLance,
    notificar: (titulo, corpo) => {
      if (Notification.isSupported()) new Notification({ title: titulo, body: corpo, icon: icone }).show()
      enviarUi('tocar', { forte: true })
    },
    simulado: (idPortal) => idPortal === 'demo' || estrategias.simulacao,
    tituloDe: (idPortal, chave) => nuvem?.sessaoPorChave(idPortal, chave)?.titulo ?? CONECTORES[idPortal].tituloDaChave(chave),
  })
  registrarIpc()
  criarPrincipal()
  criarBandeja()
  registrar('inicio', app.getVersion(), app.isPackaged ? 'instalado' : 'desenvolvimento')
  try { if (await nuvem.usuario()) { await nuvem.prepararConta(); status.conectado = true } } catch (e) { status.erro = nuvem.erroAmigavel(e) }
  atualizarUi()
  // Autoteste (LICITAFORCE_AUTOTESTE=arquivo.png): abre a tela, salva uma imagem dela e sai.
  if (process.env.LICITAFORCE_AUTOTESTE) {
    const quandoCarregar = (fn) => (principal.webContents.isLoading() ? principal.webContents.once('did-finish-load', fn) : fn())
    quandoCarregar(() => setTimeout(async () => {
      if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'demo' || process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'classificacao') {
        // Demonstração de verdade (pregão de mentira) com o item 1 ligado por alguns segundos.
        iniciarDemo()
        estrategias.mudar('demo', CHAVE_DEMO, '1', { ligado: true })
        await new Promise((r) => setTimeout(r, 10_000))
        const exemplo = { ...estadoUi(), conta: { org: { nome: 'Org de exemplo' } }, status: { conectado: true, erro: '', ultimoEnvio: null } }
        telaCongelada = true
        await principal.webContents.executeJavaScript(`desenhar(${JSON.stringify(exemplo)})`)
        await principal.webContents.executeJavaScript("document.getElementById('barraDemo').scrollIntoView()")
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'classificacao') await principal.webContents.executeJavaScript("document.querySelector('.link-classif').click()")
        await new Promise((r) => setTimeout(r, process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'classificacao' ? 800 : 300))
      } else if (process.env.LICITAFORCE_AUTOTESTE_PAINEL) {
        // Painel com dados de exemplo (sem conta real), só para conferir o desenho da tela.
        const agora = new Date().toISOString()
        const exemplo = { ...estadoUi(), conta: { org: { nome: 'Org de exemplo' } }, status: { conectado: true, erro: '', ultimoEnvio: agora },
          sessoes: [{ id: '1', chave: '15841905900122026', titulo: 'UASG 158419 · Pregão 90012/2026', situacao: 'acompanhando', ultimo_evento_em: agora, processos: { objeto: 'Papel A4 para as unidades' } }],
          recentes: [
            { tipo: 'convocacao', item: '1', autor: 'Pregoeiro', texto: 'Convoco a empresa EXEMPLO LTDA a enviar a proposta ajustada no prazo de 2 (duas) horas.', quando: agora, prazo: new Date(Date.now() + 7200e3).toISOString(), cita_cliente: true, sessao: 'Pregão 90012/2026' },
            { tipo: 'fase', item: '3', autor: 'Sistema', texto: 'Item 3: Encerramento aleatório', quando: agora, sessao: 'Pregão 90012/2026' },
            { tipo: 'lance', item: '3', autor: 'Sistema', texto: 'Item 3: melhor lance R$ 10,20 · seu lance R$ 10,35', quando: agora, sessao: 'Pregão 90012/2026' },
          ],
          simulacao: true,
          guia: { conta: true, portalAberto: true, portalLogado: true, salaAberta: false, maquinaLigada: false },
          portais: estadoUi().portais.map((p) => (p.id === 'comprasgov' ? { ...p, aberto: true, logado: true } : p)),
          disputa: [{ portal: 'comprasgov', chave: '15841905900122026', titulo: 'UASG 158419 · Pregão 90012/2026', itens: [
            { item: '1', descricao: 'Papel A4 75 g/m²', fase: 'Em disputa aberta', melhor: 5, meu: 18.59, posicao: 4, estrategia: { ligado: true, minimo: 3.99, desconto: 0.5, tipoDesconto: 'valor', casas4: false, soNoFim: false, intervaloSeg: 20 }, decisao: { motivo: 'Intervalo mínimo: próximo lance em 12 s.' } },
            { item: '2', descricao: 'Caneta esferográfica azul', fase: 'Aguardando disputa', melhor: null, meu: null, posicao: null, estrategia: { ligado: false, minimo: null, desconto: 0.01, tipoDesconto: 'valor', casas4: true, soNoFim: true, intervaloSeg: 20 }, decisao: null },
          ] }] }
        telaCongelada = true
        await principal.webContents.executeJavaScript(`desenhar(${JSON.stringify(exemplo)})`)
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'disputa') await principal.webContents.executeJavaScript("document.getElementById('disputa').scrollIntoView()")
        await new Promise((r) => setTimeout(r, 300))
      }
      principal.show(); principal.focus(); principal.moveTop()
      await new Promise((r) => setTimeout(r, process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'classificacao' ? 2500 : 500))
      const img = await principal.webContents.capturePage()
      require('node:fs').writeFileSync(process.env.LICITAFORCE_AUTOTESTE, img.toPNG())
      console.log('AUTOTESTE', await principal.webContents.executeJavaScript('document.body.innerText.slice(0, 600)'))
      saindo = true; app.quit()
    }, 1500))
  }
  setInterval(ciclo, 60_000)
  setInterval(enviarEventos, 3_000)
  // Motor de lances: além de reagir a cada novidade da sala, confere os itens ligados a cada segundo.
  setInterval(() => { for (const id of portais.keys()) avaliar(id); if (demo) avaliar('demo') }, 250)
  atualizacoes()
})
