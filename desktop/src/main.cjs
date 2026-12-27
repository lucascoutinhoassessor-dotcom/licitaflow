// LicitaForce Pregão ao Vivo — processo principal.
// Janela principal (login no LicitaForce, sessões e eventos) + uma janela por portal, onde o usuário faz o
// login e resolve o captcha com as próprias mãos. O programa acompanha a sala e manda os eventos ao site.
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, net, powerMonitor, powerSaveBlocker, safeStorage, shell, webContents } = require('electron')
const os = require('node:os')
const path = require('node:path')
const { criarNuvem } = require('./nuvem.cjs')
const { monitorar, criarAmostrador } = require('./monitor.cjs')
const { acompanharJanelas, carregamentoInterrompido } = require('./janelasPortal.cjs')
const config = require('./config.cjs')
const comprasgov = require('./conectores/comprasgov.cjs')
const { bll, bnc, licitanet, pcp } = require('./conectores/generico.cjs')
const { criarAprendiz, semSegredos, nomesDosCampos } = require('./aprendizLance.cjs')
const { criarMaquina, moeda } = require('./maquina.cjs')
const { criarEstrategias } = require('./estrategias.cjs')
const { criarDemo, CHAVE_DEMO, ITENS_DEMO } = require('./demo.cjs')
const { classificacao } = require('./classificacao.cjs')
const { criarReinicio } = require('./reinicio.cjs')
const { abrirInstalador, linkInstalador } = require('./instalador.cjs')
const { criarSom } = require('./som.cjs')
const vigiaChat = require('./vigiaChat.cjs')
const vigiaQuadro = require('./vigiaQuadro.cjs')
const vigiaItens = require('./vigiaItens.cjs')
const coletaPropostas = require('./coletaPropostas.cjs')
const { criarSino } = require('./sino.cjs')
const { mensagemErroDeConexao } = require('./conexao.cjs')
const { criarVigiaConexao } = require('./vigiaConexao.cjs')
const sessaoPortal = require('./sessaoPortal.cjs')
const tokenPortal = require('./tokenPortal.cjs')
const PAGINA_LOGIN = /loginPortal|openid-connect|\/realms\/|\/login|acesso\.gov\.br|sso\.|captcha/i
let som = null
let sino = null // sino do app: avisos do vigia dos pregões, os mesmos do sino do site

// "demo" é o pregão de mentira da demonstração: usa a leitura do Compras.gov, mas nunca envia nada.
const CONECTORES = { comprasgov, bll, bnc, licitanet, pcp, demo: { ...comprasgov, id: 'demo', nome: 'Demonstração', tituloDaChave: () => 'Demonstração · Pregão 90001/2026 (nada é enviado)', codigoEnviarLance: () => { throw new Error('Demonstração não envia lances') } } }
/** Título guardado no LicitaForce para a compra (títulos automáticos antigos que diziam "Pregão" em tudo são corrigidos). */
function tituloGuardado(idConector, chave) {
  const t = nuvem?.sessaoPorChave(idConector, chave)?.titulo
  return t == null ? undefined : (CONECTORES[idConector]?.corrigirTitulo?.(t, chave) ?? t)
}
let demo = null
let demoTimer = null
const PORTAIS_FUTUROS = []

// Registro local de erros (userData/registro.log), para o suporte entender um problema no computador do cliente.
const repetidas = new Map()
function registrar(...partes) {
  try {
    const arq = path.join(app.getPath('userData'), 'registro.log')
    require('node:fs').appendFileSync(arq, `[${new Date().toISOString()}] ${partes.map((p) => (p instanceof Error ? p.stack : String(p))).join(' ')}\n`)
  } catch { /* sem registro */ }
  // O mesmo vai para o registro da conta no master (a máquina de lances anota os lances por conta própria).
  const [origem, ...resto] = partes
  if (origem === 'maquina') return
  const TIPOS = { erro: ['erro_programa', 'erro'], promessa: ['erro_programa', 'erro'], vigia: ['vigia_chat', 'erro'], atualizacao: ['atualizacao', 'erro'], atualizador: ['atualizacao', 'erro'],
    'atualizando para': ['atualizacao', 'info'], instalador: ['atualizacao', 'info'], inicio: ['programa_aberto', 'info'], ajuste: ['ajuste_recebido', 'erro'] }
  const [tipo, nivel] = TIPOS[origem] ?? ['programa', 'info']
  const texto = `${origem}: ${resto.map((p) => (p instanceof Error ? p.message : String(p))).join(' ')}`
  const pilha = resto.find((p) => p instanceof Error)?.stack
  // A mesma mensagem (ex.: vigia do chat sem internet a cada 20 s) no máximo uma vez a cada 5 minutos.
  const agora = Date.now(), repetida = repetidas.get(texto)
  if (repetida && agora - repetida < 5 * 60_000) return
  repetidas.set(texto, agora)
  if (repetidas.size > 500) repetidas.clear()
  anotarConta({ tipo, nivel: origem === 'vigia' && /aprendido/.test(texto) ? 'info' : nivel, texto, dados: pilha ? { pilha: String(pilha).slice(0, 1500) } : undefined })
}
/** Registro da conta que o master vê (pav_registros). Nunca lança erro. */
function anotarConta(r) { try { nuvem?.registrarConta(r) } catch { /* sem registro */ } }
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

let vigia = null // estado do vigia do chat (criado no início, guardado em userData)
let vigiando = false
const vigiaStatus = { lidas: 0, ultimaLeitura: null, erro: '', mensagens: 0 }

const portalLiberado = (id) => id === 'demo' || nuvem?.estadoPortal(id) === 'liberado'

let telaCongelada = false // autoteste: a tela de exemplo não é trocada pelo estado real
function enviarUi(canal, dados) { if (telaCongelada && canal === 'estado') return; if (principal && !principal.isDestroyed()) principal.webContents.send(canal, dados) }

function estadoUi() {
  return {
    versao: app.getVersion(), computador: os.hostname(),
    conta: nuvem?.org ? { org: nuvem.org } : null,
    status, sessoes: nuvem?.sessoes ?? [], recentes: recentes.slice(0, 80),
    portais: [
      ...Object.values(CONECTORES).filter((c) => c.id !== 'demo').map((c) => ({ id: c.id, nome: c.nome, disponivel: portalLiberado(c.id), acesso: nuvem?.estadoPortal(c.id) ?? 'indisponivel', aberto: portais.has(c.id), logado: !!portais.get(c.id)?.logado, oculto: !!portais.get(c.id)?.oculto, conexao: portais.get(c.id)?.conexao?.estado ?? 'ok', treinamento: !!c.entradas.treinamento, soAcompanha: c.lances === false, lanceAprendido: !!c.lanceAprendido })),
      ...PORTAIS_FUTUROS.map((p) => ({ ...p, disponivel: false })),
    ],
    pendentes: nuvem?.pendentes() ?? 0,
    atualizacao: { ...atualizacao, ...reinicio.estado },
    guia: guiaUi(),
    demo: !!demo,
    simulacao: estrategias?.simulacao ?? true,
    disputa: disputaUi(),
    historico: historico.slice(0, 40),
    ocultarPortal: estrategias?.ocultarPortal ?? true,
    propostas: propostasUi(),
    vigia: vigiaUi(),
    sino: nuvem?.org && sino ? sino.estado : null,
  }
}

/** Situação do vigia do chat para a tela: quantas compras estão sendo lidas e quando foi a última leitura. */
function vigiaUi() {
  const reg = portais.get('comprasgov')
  if (!vigia || !reg || !portalLiberado('comprasgov')) return null
  const agora = new Date()
  const parts = comprasgov.participacoesDe(reg.ctx)
  const vigiadas = parts.filter((p) => vigiaChat.intervaloDe(p, agora) != null)
  return {
    ligado: reg.logado && vigiadas.length > 0,
    compras: vigiadas.length, participacoes: parts.length,
    endereco: vigia.modelo ? (vigia.fonteModelo === 'portal' ? 'aprendido' : 'testado') : 'procurando',
    ultimaLeitura: vigiaStatus.ultimaLeitura, mensagens: vigiaStatus.mensagens, erro: vigiaStatus.erro,
  }
}

/** Espelho das propostas do fornecedor no Compras.gov.br (a lista que a página do portal recebeu). */
function propostasUi() {
  const reg = portais.get('comprasgov')
  if (!reg || !portalLiberado('comprasgov')) return null
  const ctx = reg.ctx
  return {
    logado: reg.logado, oculto: !!reg.oculto, ambiente: reg.ambiente, conexao: reg.conexao?.estado ?? 'ok',
    empresa: ctx.empresaPortal ?? null,
    vistoEm: ctx.participacoesEm ? new Date(ctx.participacoesEm).toISOString() : null,
    salaAbrindo: reg.salaAbrindo?.chave ?? null,
    lista: comprasgov.participacoesDe(ctx).slice(0, 60).map((p) => ({
      ...p, sala: comprasgov.itensDe(ctx, p.chave).some((it) => it.sala),
      titulo: tituloGuardado('comprasgov', p.chave) ?? comprasgov.tituloParticipacao(p),
    })),
  }
}

/** Em que passo o usuário está (para o passo a passo do topo da tela). */
function guiaUi() {
  const regs = [...portais].filter(([id]) => portalLiberado(id)).map(([, reg]) => reg)
  const itens = regs.flatMap((r) => [...r.ctx.estado.values()])
  const ligada = [...portais].some(([id, r]) => portalLiberado(id) && [...r.ctx.estado.values()].some((it) => it.chave && estrategias?.de(id, it.chave, it.item).ligado))
  return {
    conta: !!nuvem?.org,
    portalAberto: regs.length > 0,
    portalLogado: regs.some((r) => r.logado),
    salaAberta: itens.some((it) => it.sala),
    maquinaLigada: ligada,
  }
}

/** Itens de cada pregão aberto nas janelas dos portais, com a estratégia e o que o motor decidiu. */
function disputaUi() {
  const lista = []
  for (const [idConector, reg] of [...portais, ...(demo ? [['demo', { ctx: demo.ctx }]] : [])]) {
    if (!portalLiberado(idConector)) continue
    const conector = CONECTORES[idConector]
    const chaves = [...new Set([...reg.ctx.estado.values()].map((x) => x.chave).filter(Boolean))]
    for (const chave of chaves) {
      const brutos = conector.itensDe(reg.ctx, chave)
      // Compras só consultadas (proposta vista, disputa já encerrada) não entram na máquina, a não ser com item ligado.
      const algumLigado = brutos.some((it) => estrategias.de(idConector, chave, it.item).ligado)
      const naMaquina = idConector === 'demo' || algumLigado || reg.anunciadas?.has(chave) || brutos.some((it) => it.sala && !/encerrad|sele[cç][aã]o/i.test(it.fase ?? ''))
      if (!naMaquina) continue
      const itens = brutos.map((it) => {
        const k = `${idConector}:${chave}:${it.item}`
        return { ...it, apiBase: undefined, estrategia: estrategias.de(idConector, chave, it.item), decisao: maquina?.decisaoDe(k) ?? null }
      })
      lista.push({ portal: idConector, podeLances: conector.lances !== false, chave, relogioMs: reg.ctx.relogioMs ?? null, titulo: tituloGuardado(idConector, chave) ?? conector.tituloDaChave(chave), itens })
    }
  }
  return lista
}
const atualizarUi = () => enviarUi('estado', estadoUi())

function criarPrincipal() {
  principal = new BrowserWindow({
    width: 1040, height: 760, minWidth: 720, minHeight: 560, title: `LicitaForce Pregão ao Vivo · versão ${app.getVersion()}`, icon: icone,
    // Barra de título do Windows, com o logo do LicitaForce e a versão escrita ao lado do nome, como na 0.2.18
    // (a barra escondida da 0.2.19 tirava o logo).
    backgroundColor: '#0b1220', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-ui.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  principal.loadFile(path.join(__dirname, 'ui', 'index.html'))
  // Sem isto, o <title> da página troca o título da janela e a versão some da barra.
  principal.on('page-title-updated', (e) => e.preventDefault())
  // Voltar à janela relê o sino: o que foi lido no site aparece lido aqui.
  principal.on('focus', () => void sino?.atualizar())
  principal.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' } })
  principal.webContents.on('will-navigate', (e) => e.preventDefault())
  // Fechar a janela deixa o programa acompanhando na bandeja; sair só pelo menu.
  principal.on('close', (e) => {
    if (saindo) return
    e.preventDefault(); principal.hide()
    if (portais.size && Notification.isSupported()) new Notification({ silent: true, title: 'Pregão ao Vivo continua acompanhando', body: 'O programa segue na bandeja, ao lado do relógio.', silent: true }).show()
  })
}

/** Número de avisos não lidos do sino na dica da bandeja e no título da janela (barra de tarefas). */
function mostrarSinoNaBandeja(n) {
  const texto = n > 0 ? ` · ${n} ${n === 1 ? 'aviso não lido' : 'avisos não lidos'}` : ''
  try { bandeja?.setToolTip('LicitaForce Pregão ao Vivo' + texto) } catch { /* bandeja fechada */ }
  try { if (principal && !principal.isDestroyed()) principal.setTitle(`LicitaForce Pregão ao Vivo · versão ${app.getVersion()}` + texto) } catch { /* janela fechada */ }
}

function criarBandeja() {
  bandeja = new Tray(nativeImage.createFromPath(icone).resize({ width: 16, height: 16 }))
  bandeja.setToolTip('LicitaForce Pregão ao Vivo')
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o Pregão ao Vivo', click: () => { principal.show(); principal.focus() } },
    { label: 'Mostrar a janela do portal', click: () => { for (const id of portais.keys()) mostrarPortal(id, true) } },
    { type: 'separator' },
    { label: 'Sair', click: () => { saindo = true; app.quit() } },
  ]))
  bandeja.on('click', () => { principal.show(); principal.focus() })
}

// ---------- avisos ----------
const IMPORTANTE = (e) => e.tipo === 'convocacao' || e.tipo === 'situacao' || e.cita_cliente || (e.tipo === 'mensagem' && e.autor === 'Pregoeiro') ||
  (e.tipo === 'aviso' && (e.dados?.fonte === 'quadro' || e.dados?.fonte === 'item') && !e.dados.historico) ||
  (e.tipo === 'fase' && /aleat|encerr|aceit|habilit|recurso|suspens|desempate|adjudic|negocia/i.test(e.texto))

const TITULO_QUADRO = (e) => e.dados.resposta === 'nova' ? 'Resposta publicada no quadro informativo'
  : e.dados.categoria === 'esclarecimento' ? 'Novo esclarecimento no quadro informativo' : e.dados.categoria === 'impugnacao' ? 'Nova impugnação no quadro informativo' : 'Novo aviso no quadro informativo'

const TITULO_ITEM = (e) => ({ desclassificada: 'Proposta desclassificada', inabilitada: 'Empresa inabilitada', adjudicada: 'Item adjudicado à sua empresa', posicao: 'Mudança de posição no item', lider: 'Novo primeiro colocado no item', recurso: 'Intenção de recurso no item' })[e.dados.evento] ?? 'Mudança no item monitorado'

function avisar(sessao, e) {
  if (!IMPORTANTE(e)) return
  const titulo = e.dados?.fonte === 'quadro' ? TITULO_QUADRO(e) : e.dados?.fonte === 'item' ? TITULO_ITEM(e) : e.tipo === 'convocacao' ? 'Convocação do pregoeiro' : e.cita_cliente ? 'O pregoeiro citou sua empresa' : e.tipo === 'fase' ? 'Mudança na sessão' : 'Mensagem na sessão'
  if (Notification.isSupported()) {
    const n = new Notification({ silent: true, title: titulo, body: `${sessao.titulo ?? sessao.chave}\n${e.texto}`.slice(0, 250), icon: icone, urgency: 'critical' })
    n.on('click', () => { principal.show(); principal.focus() })
    n.show()
  }
  enviarUi('tocar', { forte: e.tipo === 'convocacao' || e.cita_cliente })
}

// ---------- portais ----------
function abrirPortal(idConector, ambiente = 'producao') {
  nuvem.checarPortal(idConector)
  const conector = CONECTORES[idConector]
  if (!conector) throw new Error('Portal ainda não disponível.')
  const aberto = portais.get(idConector)
  if (aberto && !aberto.janela.isDestroyed()) { mostrarPortal(idConector, true); return }

  const particao = `persist:portal-${idConector}`
  const janela = new BrowserWindow({
    width: 1280, height: 860, title: `${conector.nome} — Pregão ao Vivo ${app.getVersion()}`, icon: icone, autoHideMenuBar: true,
    // A janela pode ficar escondida durante a disputa: sem isso o Chromium desacelera a página escondida.
    webPreferences: { partition: particao, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  })
  // Agente de navegador comum (alguns portais recusam o "Electron" no identificador).
  janela.webContents.setUserAgent(janela.webContents.getUserAgent().replace(/\s(Electron|licitaforce[^/]*)\/\S+/gi, ''))
  const ctx = { estado: new Map(), apis: new Map(), empresas: [] }
  const aprende = !!conector.lanceAprendido
  if (aprende) { ctx.aprendiz = criarAprendiz(); ctx.chavesPagina = new Map(); ctx.chavesVistas = new Map() }
  const reg = { janela, ativo: janela.webContents, logado: false, ctx, parar: null, ambiente, oculto: false, mostradoPeloUsuario: false, vistoParticipacoes: 0, conexao: criarVigiaConexao({ relogio: idConector === 'comprasgov' }) }
  portais.set(idConector, reg)
  const amostrar = criarAmostrador(path.join(app.getPath('userData'), 'descoberta', idConector))

  // Escondida, a janela volta sozinha quando o portal pede o usuário (login de novo, captcha, gov.br).
  // O portal é uma SPA: a ida ao login pode ser só uma troca de rota (did-navigate-in-page), sem recarregar.
  const pediuLogin = (_e, url) => {
    // Nos portais em que o login não pode ser conferido na página, voltar à tela de login encerra a sessão.
    if (aprende && reg.logado && conector.paginaDoPortal(url) && PAGINA_LOGIN.test(url)) {
      reg.logado = false
      ctx.aprendiz.esquecer()
      atualizarUi()
    }
    if (reg.oculto && PAGINA_LOGIN.test(url)) {
      const ligados = [...ctx.estado.values()].filter((it) => it.chave && estrategias.de(idConector, it.chave, it.item).ligado).length
      anotarConta({ tipo: 'portal_login', nivel: ligados ? 'erro' : 'info', portal: idConector,
        texto: `O portal pediu o login de novo${ligados ? ` com ${ligados} item(ns) ligado(s): a máquina fica parada até o cliente entrar` : ''}.` })
      reg.logado = false
      mostrarPortal(idConector, false, 'O portal pediu o login de novo. Entre na janela do portal; depois ela some sozinha.')
    }
  }
  janela.webContents.on('did-navigate', pediuLogin)
  janela.webContents.on('did-navigate-in-page', pediuLogin)

  reg.reconhecerLogin = () => {
    const primeira = !reg.logado
    reg.logado = true
    if (primeira) anotarConta({ tipo: 'portal_login', nivel: 'info', portal: idConector, texto: `Entrou no portal (${reg.ambiente === 'treinamento' ? 'treinamento' : 'produção'}).` })
    status.erro = '' // erro antigo do acompanhamento não fica na tela depois de um login que deu certo
    atualizarUi()
    // Logado e sem a lista de compras depois de alguns segundos: leva a janela para "minhas compras".
    if (primeira && conector.disputas) {
      clearTimeout(reg.timerLista)
      reg.timerLista = setTimeout(() => {
        if (!portalLiberado(idConector) || janela.isDestroyed() || ctx.participacoesEm || /\/seguro\/fornecedor\/compras/.test(reg.ativo?.getURL?.() ?? '')) return
        carregar(reg, conector.disputas[reg.ambiente] ?? conector.disputas.producao)
      }, 8_000)
    }
  }

  reg.parar = acompanharJanelas(janela, conector, monitorar, {
    habilitado: () => portalLiberado(idConector),
    sessaoAtiva: () => reg.logado,
    contexto: () => { ctx.empresas = nuvem?.empresas ?? []; ctx.agora = new Date(); return ctx },
    amostrar: config.descoberta ? amostrar : null,
    aoLido: () => {
      // A lista "minhas participações" chegou: login feito, empresa escolhida e captcha resolvido.
      if (ctx.participacoesEm && ctx.participacoesEm !== reg.vistoParticipacoes) {
        reg.vistoParticipacoes = ctx.participacoesEm
        esconderPortal(idConector)
        atualizarUi()
      }
      if (aprende) conferirAprendizado(idConector, reg)
    },
    ...(aprende ? {
      aoEnvio: (janelaId, pedido) => {
        // O login (que leva a senha) nunca é observado.
        if (PAGINA_LOGIN.test(pedido.url) || /senha|password/i.test(String(pedido.corpo ?? ''))) return false
        ctx.janela = janelaId
        const chave = conector.chaveDaJanela(ctx)
        const visto = ctx.aprendiz.observar(pedido, { chave, janela: janelaId, estado: ctx.estado })
        if (config.descoberta && chave) amostrar(visto ? { tipo: 'envio_lance', url: pedido.url, corpo: semSegredos(visto) } : { tipo: 'envio', url: pedido.url, corpo: nomesDosCampos(pedido) })
        return ctx.aprendiz.esperando(janelaId, pedido.id)
      },
      aoRespostaEnvio: (janelaId, id, codigo, corpo) => {
        ctx.aprendiz.respondeu(janelaId, id, codigo, corpo)
        conferirAprendizado(idConector, reg)
      },
      aoPagina: (janelaId, url, mesmaPagina) => {
        const chave = conector.chaveDaUrl(url)
        if (chave) ctx.chavesPagina.set(janelaId, chave)
        else if (!mesmaPagina) { ctx.chavesPagina.delete(janelaId); ctx.chavesVistas.delete(janelaId) }
        if (!mesmaPagina && janelaId === reg.ativo?.id) reg.conexao.navegou()
      },
      // BLL e BNC: o número do edital está no título da página (o endereço traz um código que muda a cada acesso).
      aoTitulo: (janelaId, titulo) => { const chave = conector.chaveDoTitulo(titulo); if (chave) ctx.chavesPagina.set(janelaId, chave) },
      aoFechada: (janelaId) => {
        ctx.aprendiz.esquecer(janelaId); ctx.chavesPagina.delete(janelaId); ctx.chavesVistas.delete(janelaId)
        // Sala aberta num popup que fechou: volta a olhar a janela principal do portal.
        if (!janela.isDestroyed() && (!reg.ativo || reg.ativo.isDestroyed())) reg.ativo = janela.webContents
        reg.conexao.navegou()
      },
    } : {}),
    aoLogin: () => reg.reconhecerLogin(),
    // Nos portais em fase de acompanhamento, a sessão nasce com o primeiro evento da sala (não a cada processo aberto).
    aoChave: (chave) => { if (!conector.sessaoSoComEventos) comecar(conector, chave).catch((e) => falha(e)) },
    aoEventos: (chave, eventos) => { avaliar(idConector); anunciarSala(idConector, chave); receber(conector, chave, eventos).catch((e) => falha(e)) },
    aoErro: (m) => falha(new Error(m)),
    // Área de Trabalho do Fornecedor (Comprasnet antigo): o programa seguiu sozinho para o portal novo.
    aoAreaAntiga: (r) => registrar('portal', idConector, 'área antiga do Comprasnet: ' + r),
    // Vigia do chat: aprende o endereço do chat quando o portal mostra um e não duplica as próprias leituras.
    aoResposta: idConector === 'comprasgov' ? (url) => { if (vigia?.aprender(url, conector.chaveDaUrl(url))) registrar('vigia', 'endereço do chat aprendido') } : undefined,
    ignorar: (url) => !!reg.vigiaUrls?.has(url),
    // Sinal de vida da conexão (relógio do WebSocket, respostas e falhas de rede): ver vigiarConexao().
    aoRede: (tipo, id, erro) => {
      const agora = Date.now(), c = reg.conexao
      if (tipo === 'ws_aberto') c.socketAberto(id, agora)
      else if (tipo === 'ws_fechado') c.socketFechado(id, agora)
      else if (tipo === 'ws_quadro') c.quadro(agora)
      else if (tipo === 'ok') c.respostaOk(agora)
      else if (tipo === 'falha') c.falha(erro, agora)
    },
    // A página recarregou sem o token: a sessão do portal acabou, mesmo que a tela ainda mostre o usuário.
    // Só o Compras.gov.br guarda o login no sessionStorage; os outros portais não têm como ser conferidos assim.
    aoSemSessao: () => {
      if (!reg.logado || idConector !== 'comprasgov') return
      reg.logado = false
      anotarConta({ tipo: 'portal_login', nivel: 'info', portal: idConector, texto: 'A sessão do portal terminou (a página voltou sem o login).' })
      if (reg.oculto) mostrarPortal(idConector, false, 'A sessão do portal terminou. Entre de novo na janela do portal; depois ela some sozinha.')
      atualizarUi()
    },
  }, (wc) => { reg.ativo = wc })
  janela.on('closed', () => { clearTimeout(reg.timerLista); clearTimeout(reg.salaAbrindo?.timer); reg.parar?.(); portais.delete(idConector); atualizarUi() })
  carregar(reg, conector.entradas[ambiente] ?? conector.entradas.producao)
  atualizarUi()
}

/** O lance que o usuário deu à mão apareceu na sala: a máquina já sabe enviar naquele item. */
function conferirAprendizado(idConector, reg) {
  for (const a of reg.ctx.aprendiz.conferir(reg.ctx.estado)) {
    const nome = CONECTORES[idConector].nome
    const texto = `Seu lance de ${moeda(a.valor)} no item ${a.item} foi confirmado na sala do ${nome}. A máquina já pode dar os próximos lances deste item.`
    anotarConta({ tipo: 'lance_aprendido', nivel: 'info', portal: idConector, chave: a.chave, item: a.item, texto })
    recentes.unshift({ tipo: 'aviso', item: a.item, autor: 'Máquina de lances', texto, quando: new Date().toISOString(), cita_cliente: false, prazo: null, sessao: tituloGuardado(idConector, a.chave) ?? CONECTORES[idConector].tituloDaChave(a.chave) })
    recentes.splice(200)
    if (Notification.isSupported()) new Notification({ silent: true, title: `${nome}: item ${a.item} pronto`, body: texto, icon: icone }).show()
    avaliar(idConector); atualizarUi()
  }
}

/** Janela que dá o lance: nos portais em que ele é aprendido, a mesma em que o usuário deu o primeiro. */
function janelaDoLance(idConector, reg, chave, item) {
  const m = reg.ctx.aprendiz?.modelo(chave, item)
  if (m) { const wc = webContents.fromId(m.janela); return wc && !wc.isDestroyed() ? wc : null }
  return reg.ativo && !reg.ativo.isDestroyed() ? reg.ativo : reg.janela.webContents
}

/** O portal recusou a sessão (401): guarda a marca do token recusado para não reconhecê-lo de novo. */
async function marcarSessaoRecusada(reg, wc) {
  const s = wc && !wc.isDestroyed() ? await sessaoPortal.lerSessao(wc) : null
  reg.sessaoRecusada = s?.marca ?? null
}

/**
 * Portal marcado sem login, mas a página tem sessão (a internet caiu e voltou, a recarga passou por uma página
 * de erro, o vigia leu numa página sem o token). Parada em "minhas participações", a página não faz nenhuma
 * chamada nova e o login nunca era reconhecido: o selo ficava em "aguardando login" com o usuário logado.
 */
async function conferirLogin(id, reg) {
  if (id !== 'comprasgov' || reg.logado || reg.conferindoLogin || !portalLiberado(id)) return
  const wc = reg.janela.webContents
  const url = wc.isDestroyed() ? '' : wc.getURL()
  // Na tela de login o portal ainda pode ter o token antigo guardado: espera o usuário entrar.
  if (!url || wc.isLoading() || !CONECTORES[id].paginaDoPortal?.(url) || PAGINA_LOGIN.test(url)) return
  reg.conferindoLogin = true
  try {
    const s = await sessaoPortal.lerSessao(wc)
    if (reg.logado || reg.janela.isDestroyed() || !sessaoPortal.sessaoValida(s, { recusada: reg.sessaoRecusada })) return
    registrar('portal', id, 'login reconhecido pela sessão da página')
    reg.reconhecerLogin?.()
  } finally { reg.conferindoLogin = false }
}

/**
 * Mantém a sessão do Compras.gov.br viva (uma vez por minuto): renova o token pelo endpoint do próprio portal antes de
 * ele vencer (tokenPortal.cjs). Parada numa tela, a página não renova sozinha e o token vencia em minutos. Só uma
 * renovação recusada pelo portal (refreshToken encerrado) conta como login encerrado; falha de rede, não.
 */
async function manterSessao(id, reg, agora) {
  if (id !== 'comprasgov' || !reg.logado || reg.mantendoSessao || agora - (reg.sessaoMantidaEm ?? 0) < 60_000) return
  const wc = reg.ativo && !reg.ativo.isDestroyed() && CONECTORES[id].paginaDoPortal?.(reg.ativo.getURL()) ? reg.ativo : reg.janela.webContents
  if (!wc || wc.isDestroyed() || wc.isLoading() || !CONECTORES[id].paginaDoPortal?.(wc.getURL()) || PAGINA_LOGIN.test(wc.getURL())) return
  reg.mantendoSessao = true
  reg.sessaoMantidaEm = agora
  try {
    const r = await wc.executeJavaScript(tokenPortal.codigoManterSessao(), true)
    if (r?.[0]?.renovou) registrar('portal', id, 'sessão renovada pelo portal antes de vencer')
    if (vigiaChat.sessaoRecusada(r) && reg.logado) {
      reg.logado = false
      await marcarSessaoRecusada(reg, wc)
      registrar('portal', id, 'renovação da sessão recusada pelo portal:', r?.[0]?.motivo)
      anotarConta({ tipo: 'portal_conexao', nivel: 'erro', portal: id, texto: 'O Compras.gov.br encerrou o login (a renovação da sessão foi recusada). Entre de novo na janela do portal.' })
      if (reg.oculto) mostrarPortal(id, false, 'O Compras.gov.br encerrou o login. Entre de novo na janela do portal para o vigia continuar.')
      atualizarUi()
    }
  } catch (e) { registrar('portal', id, 'manutenção da sessão sem resposta', e) }
  finally { reg.mantendoSessao = false }
}

/**
 * Confere a cada 10 s se a janela do portal ainda recebe a sala. A tela pode continuar mostrando o usuário
 * logado com a conexão morta (internet caiu, o Windows suspendeu a rede). Sem sinal: recarrega a página
 * (a sessão fica no sessionStorage e a sala reabre no mesmo endereço), com espera crescente entre tentativas.
 */
function vigiarConexao() {
  const agora = Date.now()
  let online = true
  try { online = net.isOnline() } catch { /* sem a informação, considera online */ }
  for (const [id, reg] of portais) {
    if (!reg.conexao || reg.janela.isDestroyed()) continue
    void conferirLogin(id, reg)
    void manterSessao(id, reg, agora)
    const r = reg.conexao.avaliar(agora, { online, logado: reg.logado })
    if (r.mudou) {
      const ligados = [...reg.ctx.estado.values()].filter((it) => it.chave && estrategias?.de(id, it.chave, it.item).ligado).length
      if (r.estado === 'ok') {
        anotarConta({ tipo: 'portal_conexao', nivel: 'info', portal: id, texto: 'A conexão com o portal voltou.' })
        registrar('conexao', id, 'voltou')
        if (reg.avisouSemSinal && Notification.isSupported()) new Notification({ silent: true, title: `${CONECTORES[id].nome}: conexão de volta`, body: 'O Pregão ao Vivo voltou a receber a sala.', icon: icone }).show()
        reg.avisouSemSinal = false
      } else {
        const texto = r.estado === 'sem_internet' ? 'O computador ficou sem internet.' : 'A janela do portal parou de receber a sala.'
        anotarConta({ tipo: 'portal_conexao', nivel: ligados ? 'erro' : 'info', portal: id, texto: texto + (ligados ? ` ${ligados} item(ns) ligado(s) na máquina.` : '') })
        registrar('conexao', id, r.estado, reg.conexao.erro)
      }
      atualizarUi()
    }
    if (r.recarregar) {
      reg.conexao.recarregou(agora)
      registrar('conexao', id, 'recarregando a janela do portal, tentativa', reg.conexao.tentativas)
      const wc = reg.ativo && !reg.ativo.isDestroyed() && CONECTORES[id].paginaDoPortal?.(reg.ativo.getURL()) ? reg.ativo : reg.janela.webContents
      // Recarrega pelo endereço nos outros portais: um reload comum poderia repetir o envio de um formulário.
      try { if (CONECTORES[id].lanceAprendido) wc.loadURL(wc.getURL()).catch((e) => { if (!carregamentoInterrompido(e)) registrar('conexao', id, e) }); else wc.reload() } catch (e) { registrar('conexao', e) }
      // Três tentativas sem voltar: avisa o usuário (a máquina não dá lance sem a sala).
      if (reg.conexao.tentativas >= 3 && !reg.avisouSemSinal) {
        reg.avisouSemSinal = true
        const aviso = 'A conexão com o portal caiu e ainda não voltou. Confira a internet; o programa continua tentando sozinho.'
        if (reg.oculto) mostrarPortal(id, false, aviso)
        else if (Notification.isSupported()) { new Notification({ silent: true, title: `${CONECTORES[id].nome}: sem conexão`, body: aviso, icon: icone }).show(); enviarUi('tocar', { forte: true }) }
      }
    }
  }
  // Enquanto há portal logado, o Windows não entra em suspensão por inatividade (fechar a tampa ainda suspende).
  const precisa = [...portais.values()].some((r) => r.logado && !r.janela.isDestroyed())
  if (precisa && bloqueioSuspensao == null) bloqueioSuspensao = powerSaveBlocker.start('prevent-app-suspension')
  else if (!precisa && bloqueioSuspensao != null) { powerSaveBlocker.stop(bloqueioSuspensao); bloqueioSuspensao = null }
}
let bloqueioSuspensao = null

/** Carrega um endereço na janela do portal; a navegação interrompida (-3) não é erro. */
function carregar(reg, url) {
  if (reg.janela.isDestroyed()) return
  reg.janela.loadURL(url).catch((e) => { if (!carregamentoInterrompido(e)) falha(e) })
}

/** Esconde a janela do portal (preferência do usuário) e traz o Pregão ao Vivo para a frente. */
function esconderPortal(idConector, forcar = false) {
  const reg = portais.get(idConector)
  if (!reg || reg.janela.isDestroyed() || reg.oculto) return
  if (!forcar && (!estrategias.ocultarPortal || reg.mostradoPeloUsuario)) return
  // Janela filha aberta (popup do gov.br, captcha): o usuário ainda está usando o portal.
  if (!forcar && reg.janela.getChildWindows().some((w) => !w.isDestroyed() && w.isVisible())) return
  reg.janela.hide()
  reg.oculto = true
  if (principal && !principal.isDestroyed()) { principal.show(); principal.focus() }
  enviarUi('irParaPropostas', { portal: idConector })
  atualizarUi()
}

/** Mostra a janela do portal. pedido = o usuário clicou (não esconde sozinha de novo até ele mandar). */
function mostrarPortal(idConector, pedido, aviso) {
  const reg = portais.get(idConector)
  if (!reg || reg.janela.isDestroyed()) return
  reg.oculto = false
  if (pedido) reg.mostradoPeloUsuario = true
  reg.janela.show(); reg.janela.focus()
  if (aviso) {
    if (Notification.isSupported()) new Notification({ silent: true, title: `${CONECTORES[idConector].nome}: precisa de você`, body: aviso, icon: icone }).show()
    enviarUi('tocar', { forte: true })
  }
  atualizarUi()
}

/** Abre a sala de disputa de uma compra da lista, com a janela do portal escondida. */
function abrirSala(idConector, chave) {
  nuvem.checarPortal(idConector)
  const reg = portais.get(idConector)
  const conector = CONECTORES[idConector]
  if (!reg || reg.janela.isDestroyed() || !reg.logado) throw new Error('Entre no portal primeiro.')
  const p = reg.ctx.participacoes?.get(chave)
  const url = p ? conector.salaDe?.(p.origem, chave) : null
  if (!url) throw new Error('Compra não encontrada na sua lista do portal.')
  // A máquina dá lances pela página aberta: trocar de sala no meio de uma disputa ligada a interromperia.
  const ligadaEmOutra = [...reg.ctx.estado.values()].some((it) => it.chave && it.chave !== chave && estrategias.de(idConector, it.chave, it.item).ligado)
  if (ligadaEmOutra) throw new Error('A máquina de lances está ligada em outro pregão. Pare os itens dele antes de abrir outra sala.')
  clearTimeout(reg.salaAbrindo?.timer)
  reg.salaAbrindo = {
    chave,
    // A sala não respondeu: mostra o portal para o usuário entrar nela pela própria página.
    timer: setTimeout(() => {
      reg.salaAbrindo = null
      if (reg.janela.isDestroyed() || conector.itensDe(reg.ctx, chave).some((it) => it.sala)) return atualizarUi()
      mostrarPortal(idConector, false, 'Não consegui abrir a sala sozinho. Entre na sala de disputa desta compra na janela do portal: o programa reconhece e esconde a janela de novo.')
    }, 20_000),
  }
  carregar(reg, url)
  atualizarUi()
}

/** Primeira vez que os itens de uma sala aparecem: traz o Pregão ao Vivo para a frente, já na máquina de lances. */
function anunciarSala(idConector, chave) {
  const reg = portais.get(idConector)
  const conector = CONECTORES[idConector]
  if (!reg || !chave) return
  if (!reg.anunciadas) reg.anunciadas = new Set()
  // Só sala de verdade (serviço da disputa) e com disputa por vir ou em andamento; resultado já encerrado não chama.
  if (reg.anunciadas.has(chave) || !conector.itensDe(reg.ctx, chave).some((it) => it.sala && !/encerrad|sele[cç][aã]o/i.test(it.fase ?? ''))) return
  reg.anunciadas.add(chave)
  if (reg.salaAbrindo?.chave === chave) { clearTimeout(reg.salaAbrindo.timer); reg.salaAbrindo = null }
  // Sala reconhecida: a janela do portal sai da frente (o usuário configura tudo aqui).
  // Onde o primeiro lance é dado à mão, a janela do portal continua à vista e com o foco.
  if (reg.logado && !reg.mostradoPeloUsuario && !reg.oculto && !conector.lanceAprendido) esconderPortal(idConector)
  const titulo = tituloGuardado(idConector, chave) ?? conector.tituloDaChave(chave)
  if (Notification.isSupported()) new Notification({ silent: true, title: 'Sala de disputa reconhecida', body: `${titulo}
Os itens já estão na máquina de lances do Pregão ao Vivo.`, icon: icone }).show()
  enviarUi('tocar', { forte: false })
  if (!conector.lanceAprendido && principal && !principal.isDestroyed()) { principal.show(); principal.focus() }
  atualizarUi()
  enviarUi('irParaDisputa', { portal: idConector, chave })
}

async function comecar(conector, chave) {
  if (!nuvem?.org || !portalLiberado(conector.id)) return
  const s = await nuvem.garantirSessao(conector.id, chave, conector.tituloDaChave(chave))
  atualizarUi()
  return s
}

async function receber(conector, chave, eventos) {
  if (!nuvem?.org || !portalLiberado(conector.id)) return
  let s = nuvem.sessaoPorChave(conector.id, chave)
  if (!s) s = await comecar(conector, chave)
  if (!s || s.situacao !== 'acompanhando' || !portalLiberado(conector.id)) return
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
  const ultimaLeitura = vigiaStatus.ultimaLeitura
  const leituraValida = typeof ultimaLeitura === 'string' && Number.isFinite(Date.parse(ultimaLeitura)) && Date.parse(ultimaLeitura) <= Date.now()
  for (const [id, reg] of portais) {
    for (const it of reg.ctx.estado.values()) {
      if (!it.chave) continue
      const e = estrategias.de(id, it.chave, it.item)
      if (e.ligado) itens.push({ chave: it.chave, item: it.item, minimo: e.minimo, titulo: tituloGuardado(id, it.chave) ?? CONECTORES[id].tituloDaChave(it.chave), descricao: String(it.descricao ?? '').slice(0, 80) })
    }
  }
  return { simulacao: estrategias.simulacao, itens_ligados: itens.slice(0, 50), demo: !!demo, registros: nuvem?.saudeRegistros(), portais_logados: [...portais].filter(([, r]) => r.logado).map(([id]) => id), coleta_propostas: true, ...(leituraValida ? { ultima_leitura_confirmada_em: ultimaLeitura } : {}) }
}

/** Registro de cada mudança feita pelo cliente num item: liga, desliga, mínimo, desconto, quando dar lances. */
function anotarEstrategia(portal, chave, item, antes, depois) {
  const CAMPOS = { minimo: 'lance mínimo', desconto: 'desconto', tipoDesconto: 'tipo de desconto', casas4: '4 casas', soNoFim: 'só na fase final', faltandoMs: 'faltando (ms)' }
  const mudou = Object.keys(CAMPOS).filter((c) => antes[c] !== depois[c])
  const base = { portal, chave, item, dados: { antes: Object.fromEntries(Object.keys(CAMPOS).map((c) => [c, antes[c]])), depois: Object.fromEntries(Object.keys(CAMPOS).map((c) => [c, depois[c]])), simulacao: estrategias.simulacao } }
  if (antes.ligado !== depois.ligado) {
    anotarConta({ ...base, tipo: depois.ligado ? 'item_ligado' : 'item_desligado', nivel: 'info',
      texto: depois.ligado
        ? `Cliente ligou a máquina no item ${item}: mínimo ${moeda(depois.minimo ?? 0)}, desconto ${depois.desconto}${depois.tipoDesconto === 'percentual' ? '%' : ' R$'}${depois.faltandoMs ? `, só faltando ${depois.faltandoMs / 1000} s` : ''}${estrategias.simulacao ? ' (simulação)' : ''}.`
        : `Cliente desligou a máquina no item ${item}.` })
  }
  if (mudou.length) {
    anotarConta({ ...base, tipo: 'estrategia', nivel: 'info',
      texto: `Cliente mudou no item ${item}: ${mudou.map((c) => `${CAMPOS[c]} ${antes[c] ?? '—'} → ${depois[c] ?? '—'}`).join('; ')}.` })
  }
}

/** Ajuste fino (reação e intervalo) definido pelo master: buscado a cada minuto, guardado no disco. */
async function atualizarAjuste() {
  const conta = nuvem.org?.id
  try {
    const a = await nuvem.ajustes()
    if (!a || nuvem.org?.id !== conta || estrategias.conta !== conta) return
    const antes = estrategias.ajuste
    if (estrategias.definirAjuste(a)) {
      const depois = estrategias.ajuste
      anotarConta({ tipo: 'ajuste_recebido', nivel: 'info', dados: { antes, depois, proprio: !!a.proprio },
        texto: `Ajuste fino do master aplicado: reação ${depois.reacaoMs} ms, intervalo ${depois.intervaloMs} ms${a.proprio ? ' (desta conta)' : ' (padrão geral)'}.` })
      for (const id of portais.keys()) avaliar(id)
    }
  } catch (e) {
    // Sem o ajuste novo, a máquina segue com a última cópia guardada.
    registrar('ajuste', e)
  }
}

// ---------- ciclo ----------
let cicloPendente = false
async function ciclo() {
  if (!nuvem || cicloPendente) return
  cicloPendente = true
  try {
    if (nuvem.org) {
      // Renovação independente de eventos e do motor; sem aumentar a frequência de consulta ao portal.
      const confirmado = await nuvem.atualizarPortais()
      for (const [id, reg] of portais) {
        if (portalLiberado(id)) { reg.semLiberacao = false; continue }
        if (reg.semLiberacao) continue
        reg.semLiberacao = true
        for (const k of estrategias.ligados()) {
          const [portal, chave, item] = k.split(':')
          if (portal === id) estrategias.mudar(portal, chave, item, { ligado: false })
        }
        // Não fecha a janela oficial durante uma disputa: a pessoa ainda pode operá-la manualmente.
        mostrarPortal(id, true, confirmado
          ? 'Este portal já não está liberado no LicitaForce. O acompanhamento e a máquina foram parados; use a janela oficial se precisar.'
          : 'Não foi possível confirmar o acesso. O acompanhamento e a máquina foram parados; use a janela oficial se precisar.')
      }
      await nuvem.sinalDeVida(estadoMaquina())
      await atualizarAjuste()
      const n = await nuvem.enviarFila()
      await nuvem.enviarRegistros().catch(() => 0)
      status.conectado = confirmado
      if (n) status.ultimoEnvio = new Date().toISOString()
      if (confirmado && status.erro && mensagemErroDeConexao(status.erro)) status.erro = ''
    }
  } catch (e) {
    status.conectado = false
    status.erro = nuvem.erroAmigavel(e)
  } finally { cicloPendente = false; atualizarUi() }
}

// ---------- concorrentes por item (pedidos do site, página pública da compra) ----------
let coletando = false
/** Atende um pedido de concorrentes por vez: abre a página pública da compra escondida e guarda as propostas. */
async function coletarConcorrentes() {
  if (coletando || !nuvem?.org) return
  coletando = true
  let pedido = null
  try {
    pedido = await nuvem.proximoPedidoPropostas()
    if (!pedido) return
    const criarJanela = () => {
      const w = new BrowserWindow({
        show: false, width: 1280, height: 860, title: 'Compras.gov.br — concorrentes da compra', icon: icone, autoHideMenuBar: true,
        // Partição própria e sem login: a sessão do fornecedor (janela do portal) não é usada nem alterada.
        webPreferences: { partition: 'persist:publico-comprasgov', contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
      })
      w.webContents.setUserAgent(w.webContents.getUserAgent().replace(/\s(Electron|licitaforce[^/]*)\/\S+/gi, ''))
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      return w
    }
    const mostrar = (w, mensagem) => {
      if (w.isDestroyed()) return
      w.setTitle(mensagem.slice(0, 120)); w.show(); w.focus()
      try { new Notification({ title: 'LicitaForce · concorrentes', body: mensagem }).show() } catch { /* sem notificação */ }
    }
    const r = await coletaPropostas.coletarCompra({ idCompra: pedido.id_compra, itens: pedido.itens, criarJanela, mostrar })
    if (!r.itens.length) {
      await nuvem.concluirPedidoPropostas(pedido.id, { itensColetados: 0, erro: r.verificacao ? 'O Compras.gov.br pediu a confirmação de que é uma pessoa e ela não foi concluída.' : 'O Compras.gov.br ainda não mostra propostas para esta compra.' })
      return
    }
    const token = await nuvem.tokenAcesso()
    if (!token) throw new Error('Entre de novo no LicitaForce pelo programa.')
    await coletaPropostas.enviar({ siteUrl: config.siteUrl, token, idCompra: pedido.id_compra, itens: r.itens })
    await nuvem.concluirPedidoPropostas(pedido.id, { itensColetados: r.itens.length })
    registrar('concorrentes', `compra ${pedido.id_compra}: ${r.itens.length} item(ns), ${r.faltaram} sem resposta`)
  } catch (e) {
    registrar('concorrentes', e?.message ?? String(e))
    if (pedido) await nuvem.concluirPedidoPropostas(pedido.id, { erro: e?.message ?? String(e) }).catch(() => {})
  } finally {
    coletando = false
  }
}

// ---------- vigia do chat (todas as participações, sem a sala aberta) ----------
const ERRO_LEITURA = 'O vigia não conseguiu ler o chat de uma compra. Ele tenta de novo sozinho.'
/** Lê o chat de algumas participações vencidas por vez (até 3 a cada 20 s), com a sessão da janela do portal. */
async function vigiar() {
  const reg = portais.get('comprasgov')
  if (!portalLiberado('comprasgov') || vigiando || !vigia || !nuvem?.org || !reg || reg.janela.isDestroyed() || !reg.logado) return
  const wc = reg.ativo && !reg.ativo.isDestroyed() ? reg.ativo : reg.janela.webContents
  if (!comprasgov.paginaDoPortal(wc.getURL())) return
  const agora = new Date()
  const conta = nuvem.contaVigia()
  if (!conta) return
  const estado = vigia.comprasDaConta(conta)
  const parts = comprasgov.participacoesDe(reg.ctx)
  const lista = vigiaChat.devidas(parts, estado, agora, 3)
  if (!lista.length) {
    // Nenhuma compra a vigiar (ex.: só restam antigas): o aviso de falha de leitura não tem mais razão de ficar na tela.
    if (vigiaStatus.erro === ERRO_LEITURA && !parts.some((p) => vigiaChat.intervaloDe(p, agora) != null)) { vigiaStatus.erro = ''; atualizarUi() }
    return
  }
  vigiando = true
  if (!reg.vigiaUrls) reg.vigiaUrls = new Set()
  let falhaDeEnvio = false
  try {
    for (const p of lista) {
      if (!portalLiberado('comprasgov') || reg.janela.isDestroyed() || !reg.logado || conta !== nuvem.contaVigia()) break
      const chaveCursor = conta + ':' + p.chave
      if (await lerQuadro(p, conta, chaveCursor, estado[p.chave], wc, reg, agora) === 'sessao') return
      if (await lerItensMonitorados(p, conta, chaveCursor, estado[p.chave], wc, reg, agora) === 'sessao') return
      const itens = comprasgov.itensDe(reg.ctx, p.chave).map((it) => it.item)
      let lidas = null, modeloUsado = null, respostas = []
      for (const modelo of vigia.modelos()) {
        const urls = vigiaChat.urlsDe(modelo, p.origem, p.chave, itens)
        if (!urls.length) continue
        for (const u of urls) reg.vigiaUrls.add(u)
        let r
        try { r = await wc.executeJavaScript(vigiaChat.codigoLerChat(urls), true) } finally { setTimeout(() => { for (const u of urls) reg.vigiaUrls.delete(u) }, 5_000) }
        if (vigiaChat.sessaoRecusada(r)) {
          reg.logado = false
          await marcarSessaoRecusada(reg, wc)
          vigiaStatus.erro = 'O Compras.gov.br recusou a sessão. Entre de novo na janela do portal para retomar o vigia.'
          if (reg.oculto) mostrarPortal('comprasgov', false, vigiaStatus.erro)
          return
        }
        respostas = respostas.concat(r ?? [])
        // Chat sem mensagens (resposta vazia) só conta com o endereço aprendido do portal: com um endereço de teste
        // seria impossível distinguir de um endereço errado.
        const doPortal = vigia.fonteModelo === 'portal' && modelo === vigia.modelo
        const boas = (r ?? []).filter((x) => x.ok && (vigiaChat.pareceChat(x.corpo) || (doPortal && !x.grande && vigiaChat.chatVazio(x.corpo))))
        if (boas.length) { lidas = boas; modeloUsado = modelo; break }
      }
      if (reg.janela.isDestroyed() || conta !== nuvem.contaVigia()) break
      const anterior = estado[p.chave]
      if (!lidas) {
        vigia.registrar(chaveCursor, { lidoEm: agora.getTime(), falhas: (anterior?.falhas ?? 0) + 1 })
        // Falha não fica calada: vai para o registro da conta no Master (no máximo 1 vez a cada 5 min por compra).
        vigiaStatus.erro = ERRO_LEITURA
        registrar('vigia', `não leu o chat da compra ${p.chave} (${comprasgov.nomeModalidade(p.modalidade)}, ${vigia.fonteModelo === 'portal' ? 'endereço aprendido' : 'endereço de teste'}): ${vigiaChat.motivoFalha(respostas)}`)
        if (vigia.fonteModelo === 'teste' && (anterior?.falhas ?? 0) >= 2) { vigia.esquecerModelo(); registrar('vigia', 'endereço de teste do chat descartado após 3 falhas') }
        continue
      }
      if (!vigia.modelo || vigia.fonteModelo !== 'portal') vigia.confirmar(modeloUsado)
      const ctx = { ...reg.ctx, empresas: nuvem?.empresas ?? [], agora }
      const eventos = lidas.flatMap((x) => comprasgov.lerResposta(x.url, x.corpo, ctx).eventos)
      const { novos, avisar: paraAvisar, vistos } = vigiaChat.separarNovos(eventos, anterior, agora)
      const titulo = comprasgov.tituloParticipacao(p)
      let s
      try {
        s = await nuvem.garantirVigia('comprasgov', p.chave, titulo, conta)
        if (!s) {
          if (conta === nuvem.contaVigia()) vigia.registrar(chaveCursor, { lidoEm: agora.getTime(), falhas: 0 })
          continue
        }
        await vigiaChat.confirmarLeitura({
          novos,
          confirmar: (eventos) => nuvem.confirmarEventosVigia(conta, s, eventos),
          registrar: () => vigia.registrar(chaveCursor, { lidoEm: agora.getTime(), falhas: 0, vistos }),
        })
      } catch (e) {
        if (conta !== nuvem.contaVigia()) break
        // Não avance os fingerprints: a próxima leitura pode recuperar a mensagem no próprio portal.
        vigia.registrar(chaveCursor, { lidoEm: agora.getTime(), falhas: (anterior?.falhas ?? 0) + 1 })
        falhaDeEnvio = true
        vigiaStatus.erro = 'O chat foi lido, mas o LicitaForce não confirmou o recebimento. O vigia vai tentar de novo.'
        registrar('vigia', e.message)
        continue
      }
      if (conta !== nuvem.contaVigia()) break
      vigiaStatus.ultimaLeitura = agora.toISOString()
      if (!falhaDeEnvio) vigiaStatus.erro = ''
      vigiaStatus.lidas++
      nuvem.marcarLidaVigia(s.id)
      if (!novos.length) continue
      vigiaStatus.mensagens += novos.length
      const avisos = new Set(paraAvisar.map((e) => e.impressao))
      for (const e of novos) {
        recentes.unshift({ ...e, sessao: comprasgov.corrigirTitulo(s.titulo, p.chave) ?? titulo })
        if (avisos.has(e.impressao)) avisar(s, e)
      }
      recentes.splice(200)
    }
  } catch (e) {
    vigiaStatus.erro = 'Não foi possível ler o chat agora: ' + (e?.message ?? e)
    registrar('vigia', vigiaStatus.erro)
  } finally {
    vigiando = false
    vigia.salvar()
    atualizarUi()
  }
}

/**
 * Quadro informativo (avisos, esclarecimentos e impugnações) de uma participação, no máximo a cada 10 minutos.
 * Falha aqui não atrapalha a leitura do chat: só tenta de novo na próxima volta. Devolve 'sessao' se o portal
 * recusou a sessão.
 */
async function lerQuadro(p, conta, chaveCursor, anterior, wc, reg, agora) {
  if (!vigiaQuadro.quadroDevido(anterior, agora)) return
  const urls = vigiaQuadro.urlsQuadro(p.origem, p.chave)
  if (!urls.length) return
  try {
    for (const u of urls) reg.vigiaUrls.add(u)
    let r
    try { r = await wc.executeJavaScript(vigiaQuadro.codigoLerQuadro(urls), true) } finally { setTimeout(() => { for (const u of urls) reg.vigiaUrls.delete(u) }, 5_000) }
    if (vigiaChat.sessaoRecusada(r)) {
      reg.logado = false
      await marcarSessaoRecusada(reg, wc)
      vigiaStatus.erro = 'O Compras.gov.br recusou a sessão. Entre de novo na janela do portal para retomar o vigia.'
      if (reg.oculto) mostrarPortal('comprasgov', false, vigiaStatus.erro)
      return 'sessao'
    }
    const lidas = (r ?? []).map((x) => (x.ok ? vigiaQuadro.lerInformativos(x.url, x.corpo) : null))
    // Só avança o cursor quando as três listas responderam: assim nada se perde numa resposta incompleta.
    if (lidas.some((x) => x == null) || conta !== nuvem.contaVigia()) { vigia.registrar(chaveCursor, { quadroLidoEm: agora.getTime() }); return }
    const { eventos, primeira, quadroVistos, quadroPerguntas } = vigiaQuadro.eventosQuadro(lidas.flat(), anterior, { agora, empresas: nuvem?.empresas ?? [] })
    if (eventos.length) {
      const titulo = comprasgov.tituloParticipacao(p)
      const s = await nuvem.garantirVigia('comprasgov', p.chave, titulo, conta)
      if (!s) { vigia.registrar(chaveCursor, { quadroLidoEm: agora.getTime() }); return }
      await nuvem.confirmarEventosVigia(conta, s, eventos)
      if (!primeira) for (const e of eventos) {
        recentes.unshift({ ...e, sessao: comprasgov.corrigirTitulo(s.titulo, p.chave) ?? titulo })
        avisar(s, e)
      }
      recentes.splice(200)
    }
    if (conta === nuvem.contaVigia()) vigia.registrar(chaveCursor, { quadroLidoEm: agora.getTime(), quadroVistos, quadroPerguntas })
  } catch (e) {
    // O LicitaForce não confirmou: não avança os vistos, a próxima leitura manda de novo (sem duplicar no banco).
    vigia.registrar(chaveCursor, { quadroLidoEm: agora.getTime() })
    registrar('vigia', 'quadro informativo: ' + (e?.message ?? e))
  }
}

/**
 * Itens monitorados (escolhidos no LicitaForce) de uma participação, no máximo a cada 5 minutos: posição e situação
 * da proposta da empresa, primeiro colocado e intenções de recurso. Falha aqui não atrapalha o chat.
 */
async function lerItensMonitorados(p, conta, chaveCursor, anterior, wc, reg, agora) {
  if (!vigiaItens.itensDevidos(anterior, agora)) return
  let itens
  try { itens = vigiaItens.itensValidos((await nuvem.itensMonitorados())[p.chave]) } catch { return }
  if (!itens.length) return
  const urls = vigiaItens.urlsItens(p.origem, p.chave, itens)
  try {
    for (const u of urls) reg.vigiaUrls.add(u)
    let r
    try { r = await wc.executeJavaScript(vigiaItens.codigoLerItens(urls), true) } finally { setTimeout(() => { for (const u of urls) reg.vigiaUrls.delete(u) }, 5_000) }
    if (vigiaChat.sessaoRecusada(r)) {
      reg.logado = false
      await marcarSessaoRecusada(reg, wc)
      vigiaStatus.erro = 'O Compras.gov.br recusou a sessão. Entre de novo na janela do portal para retomar o vigia.'
      if (reg.oculto) mostrarPortal('comprasgov', false, vigiaStatus.erro)
      return 'sessao'
    }
    if (conta !== nuvem.contaVigia()) return
    const atuais = vigiaItens.lerItens(r, (nuvem?.empresas ?? []).map((e) => e.cnpj))
    const anteriores = anterior?.itens ?? {}
    const eventos = vigiaItens.eventosItens(atuais, anteriores, { agora, chave: p.chave })
    if (eventos.length) {
      const titulo = comprasgov.tituloParticipacao(p)
      const s = await nuvem.garantirVigia('comprasgov', p.chave, titulo, conta)
      if (!s) { vigia.registrar(chaveCursor, { itensLidoEm: agora.getTime() }); return }
      await nuvem.confirmarEventosVigia(conta, s, eventos)
      for (const e of eventos) {
        recentes.unshift({ ...e, sessao: comprasgov.corrigirTitulo(s.titulo, p.chave) ?? titulo })
        avisar(s, e)
      }
      recentes.splice(200)
    }
    // Itens que não responderam desta vez mantêm a referência anterior (não vira "primeira leitura" de novo).
    if (conta === nuvem.contaVigia()) vigia.registrar(chaveCursor, { itensLidoEm: agora.getTime(), itens: { ...anteriores, ...atuais } })
  } catch (e) {
    vigia.registrar(chaveCursor, { itensLidoEm: agora.getTime() })
    registrar('vigia', 'itens monitorados: ' + (e?.message ?? e))
  }
}

// ---------- máquina de lances (ciclo em maquina.cjs) ----------
function registrarLance({ portal = 'comprasgov', titulo, item, chave, valor, enviado, texto }) {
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
  const s = enviado ? nuvem?.sessaoPorChave(portal, chave) : null
  if (s && s.situacao === 'acompanhando') {
    nuvem.enfileirar(s.id, [{ tipo: 'lance', item, autor: 'Máquina de lances', texto: `Lance enviado pela máquina: ${moeda(valor)}`, quando: e.quando, prazo: null, cita_cliente: false,
      impressao: require('node:crypto').createHash('sha1').update(`maquina|${chave}|${item}|${valor}|${e.quando}`).digest('hex') }])
  }
  atualizarUi()
}

function avaliar(idConector) {
  if (!portalLiberado(idConector)) return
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
  if (!nuvem?.org) return
  if (nuvem.registrosPendentes()) void nuvem.enviarRegistros().catch(() => 0)
  if (!nuvem.pendentes()) return
  try {
    if (await nuvem.enviarFila()) { status.ultimoEnvio = new Date().toISOString(); status.conectado = true; atualizarUi() }
  } catch (e) { status.conectado = false; status.erro = nuvem.erroAmigavel(e); atualizarUi() }
}

function registrarIpc() {
  ipcMain.handle('som', () => som?.atual ?? null)
  ipcMain.handle('estado', () => estadoUi())
  ipcMain.handle('entrar', async (_e, { email, senha }) => {
    if (typeof email !== 'string' || typeof senha !== 'string') throw new Error('Dados inválidos')
    const conta = await nuvem.entrar(email.trim(), senha)
    estrategias.definirConta(nuvem.org?.id)
    await atualizarAjuste()
    anotarConta({ tipo: 'programa_aberto', nivel: 'info', texto: `Programa conectado à conta (versão ${app.getVersion()}).` })
    status.conectado = true; status.erro = ''
    atualizarUi()
    void sino.atualizar()
    return conta
  })
  ipcMain.handle('sair', async () => {
    estrategias.pararTudo()
    anotarConta({ tipo: 'parar_tudo', nivel: 'info', texto: 'Máquina parada ao sair da conta.' })
    for (const p of portais.values()) if (!p.janela.isDestroyed()) p.janela.close()
    await nuvem.sair(); estrategias.definirConta(null); recentes.length = 0; historico.length = 0; status.conectado = false
    sino.limpar()
    atualizarUi()
  })
  ipcMain.handle('trocarOrg', async (_e, orgId) => {
    estrategias.pararTudo()
    anotarConta({ tipo: 'parar_tudo', nivel: 'info', texto: 'Máquina parada para trocar de conta.' })
    for (const p of portais.values()) if (!p.janela.isDestroyed()) p.janela.close()
    const c = await nuvem.prepararConta(String(orgId))
    estrategias.definirConta(nuvem.org?.id); recentes.length = 0; historico.length = 0
    await atualizarAjuste(); atualizarUi(); void sino.atualizar(); return c
  })
  ipcMain.handle('contas', async () => nuvem.prepararConta(nuvem.org?.id))
  ipcMain.handle('abrirPortal', async (_e, { id, ambiente }) => {
    // Uma abertura explícita revalida a seleção; não depende só do estado desenhado na tela.
    if (!await nuvem.atualizarPortais(true)) throw new Error('Não foi possível confirmar a liberação do portal. Confira a conexão e tente de novo.')
    atualizarUi()
    abrirPortal(String(id), ambiente === 'treinamento' ? 'treinamento' : 'producao')
  })
  ipcMain.handle('situacao', async (_e, { sessaoId, situacao }) => {
    if (!['acompanhando', 'pausada', 'encerrada'].includes(situacao)) throw new Error('Situação inválida')
    await nuvem.mudarSituacao(String(sessaoId), situacao)
    await nuvem.carregarSessoes(); atualizarUi()
  })
  ipcMain.handle('estrategia', (_e, { portal, chave, item, parcial }) => {
    if (!CONECTORES[portal] || !/^[A-Za-z0-9._/-]{1,60}$/.test(String(chave)) || !/^\d{1,5}$/.test(String(item))) throw new Error('Item inválido')
    if (portal !== 'demo' && parcial?.ligado) nuvem.checarPortal(portal)
    if (parcial?.ligado && CONECTORES[portal].lances === false) throw new Error(`Lances automáticos no ${CONECTORES[portal].nome} ainda não estão disponíveis. Por enquanto o programa acompanha a sala, mostra a classificação e avisa você.`)
    const antes = estrategias.de(portal, String(chave), String(item))
    const r = estrategias.mudar(portal, String(chave), String(item), parcial ?? {})
    if (portal !== 'demo') anotarEstrategia(portal, String(chave), String(item), antes, r)
    avaliar(portal); atualizarUi(); void ciclo()
    return r
  })
  ipcMain.handle('classificacao', (_e, { portal, chave, item }) => {
    if (!CONECTORES[portal] || !/^[A-Za-z0-9._/-]{1,60}$/.test(String(chave)) || !/^\d{1,5}$/.test(String(item))) throw new Error('Item inválido')
    if (portal !== 'demo') nuvem.checarPortal(portal)
    const ctx = portal === 'demo' ? demo?.ctx : portais.get(portal)?.ctx
    return ctx ? classificacao(ctx, String(chave), String(item)) : { fonte: 'vazio', linhas: [] }
  })
  ipcMain.handle('irParaDisputas', (_e, id) => {
    nuvem.checarPortal(String(id))
    const reg = portais.get(String(id))
    const conector = CONECTORES[String(id)]
    if (!reg || reg.janela.isDestroyed() || !conector?.disputas) throw new Error('Abra o portal primeiro.')
    carregar(reg, conector.disputas[reg.ambiente] ?? conector.disputas.producao)
    if (!reg.oculto) { reg.janela.show(); reg.janela.focus() }
  })
  ipcMain.handle('mostrarPortal', (_e, id) => {
    if (!portais.has(String(id))) throw new Error('Abra o portal primeiro.')
    mostrarPortal(String(id), true)
  })
  ipcMain.handle('esconderPortal', (_e, id) => {
    const reg = portais.get(String(id))
    if (!reg) throw new Error('Abra o portal primeiro.')
    reg.mostradoPeloUsuario = false
    esconderPortal(String(id), true)
  })
  // Amostras do que as salas mandaram (só neste computador), para o cliente enviar ao suporte se quiser.
  ipcMain.handle('abrirAmostras', async () => {
    const pasta = path.join(app.getPath('userData'), 'descoberta')
    require('node:fs').mkdirSync(pasta, { recursive: true })
    const erro = await shell.openPath(pasta)
    if (erro) throw new Error('Não foi possível abrir a pasta das amostras.')
  })
  ipcMain.handle('ocultarPortal', (_e, ligado) => { estrategias.definirOcultarPortal(ligado !== false); atualizarUi() })
  ipcMain.handle('abrirSala', (_e, { portal, chave }) => {
    if (!/^\d{17}$/.test(String(chave))) throw new Error('Compra inválida')
    abrirSala(String(portal), String(chave))
  })
  ipcMain.handle('atualizarPropostas', (_e, id) => {
    nuvem.checarPortal(String(id))
    const reg = portais.get(String(id))
    const conector = CONECTORES[String(id)]
    if (!reg || reg.janela.isDestroyed() || !conector?.disputas) throw new Error('Abra o portal primeiro.')
    const ligada = [...reg.ctx.estado.values()].some((it) => it.chave && estrategias.de(String(id), it.chave, it.item).ligado)
    if (ligada) throw new Error('A máquina de lances está ligada: a janela do portal fica na sala até você parar os itens.')
    carregar(reg, conector.disputas[reg.ambiente] ?? conector.disputas.producao)
  })
  ipcMain.handle('simulacao', (_e, ligada) => {
    const antes = estrategias.simulacao
    estrategias.definirSimulacao(ligada !== false)
    if (antes !== estrategias.simulacao) anotarConta({ tipo: 'modo_simulacao', nivel: 'info', texto: estrategias.simulacao ? 'Cliente ligou o modo simulação (lances não são enviados).' : 'Cliente desligou o modo simulação: lances de verdade.' })
    atualizarUi(); void ciclo()
  })
  ipcMain.handle('demo', (_e, ligar) => { if (ligar) iniciarDemo(); else pararDemo(); atualizarUi() })
  ipcMain.handle('atualizarAgora', () => { if (!instalarAtualizacao(true)) throw new Error('Nenhuma atualização pronta.') })
  ipcMain.handle('adiarAtualizacao', () => reinicio.adiar())
  ipcMain.handle('baixarInstalador', () => shell.openExternal(atualizacao.link ?? linkInstalador(atualizacao.versao)))
  ipcMain.handle('pararTudo', () => {
    const ligados = estrategias.ligados().filter((k) => !k.startsWith('demo:'))
    if (ligados.length) anotarConta({ tipo: 'parar_tudo', nivel: 'info', texto: `Cliente clicou em "Parar tudo" (${ligados.length} item(ns) ligado(s)).`, dados: { itens: ligados.slice(0, 30) } })
    estrategias.pararTudo(); for (const id of portais.keys()) avaliar(id); atualizarUi(); void ciclo() })
  ipcMain.handle('sinoAtualizar', () => sino.atualizar())
  ipcMain.handle('sinoMarcar', async (_e, { ids, todas } = {}) => { await sino.marcar(Array.isArray(ids) ? ids.slice(0, 1000) : [], todas === true); return sino.estado })
  ipcMain.handle('abrirSite', (_e, rota) => shell.openExternal(config.siteUrl + (typeof rota === 'string' && rota.startsWith('/') ? rota : '/app/pregao-ao-vivo')))
}

// ---------- atualização automática ----------
// Procura versão nova ao abrir e a cada 30 minutos e baixa em segundo plano. Baixada, o aviso aparece na tela
// com a contagem de 60 s e o programa reinicia na versão nova. Com itens ligados, espera a disputa acabar
// (ou o botão "Atualizar agora").
const atualizacao = { estado: 'nenhuma', versao: null, progresso: 0 }
let atualizador = null

// Ocupada = item ligado numa sala que está aberta agora, numa janela de portal aberta, e que ainda não acabou.
// Item ligado de um pregão antigo (sala fechada) não conta: antes ele segurava a atualização para sempre.
function maquinaOcupada() {
  if (!estrategias) return false
  for (const [id, reg] of portais) {
    if (!reg?.janela || reg.janela.isDestroyed()) continue
    for (const it of reg.ctx.estado.values()) {
      if (!it.chave || it.item == null || !estrategias.de(id, it.chave, it.item).ligado) continue
      if (!/encerrad|fechad|cancel|desert|fracass|homolog|adjudic|julg|aceit|habilit/i.test(it.fase ?? '')) return true
    }
  }
  return false
}

const reinicio = criarReinicio({
  ocupada: maquinaOcupada,
  instalar: () => instalarAtualizacao(false),
  aoMudar: ({ comecou }) => {
    if (comecou) {
      // O aviso com a contagem precisa ser visto: traz a janela principal para a frente, mesmo vinda da bandeja.
      if (principal && !principal.isDestroyed()) { if (principal.isMinimized()) principal.restore(); principal.show(); principal.focus() }
      if (Notification.isSupported()) {
        new Notification({ silent: true, title: `Nova versão ${atualizacao.versao ?? ''} do Pregão ao Vivo`, body: 'O programa vai atualizar e reiniciar em 1 minuto.', icon: icone }).show()
      }
      enviarUi('tocar', { forte: false })
    }
    atualizarUi()
  },
})

let instalando = false
function instalarAtualizacao(forcar = false) {
  if (!atualizador || atualizacao.estado !== 'pronta' || instalando) return false
  if (!forcar && maquinaOcupada()) return false
  registrar('atualizando para', atualizacao.versao)
  instalando = true
  atualizacao.instalando = true
  atualizarUi()
  // O próprio programa abre o instalador (ver instalador.cjs) e só fecha quando ele abriu. O quitAndInstall do
  // atualizador fechava o programa mesmo com o antivírus recusando o instalador, e ele não voltava.
  atualizador.autoInstallOnAppQuit = false
  void abrirInstalador({ caminho: atualizador.installerPath, spawn: require('node:child_process').spawn, abrirComWindows: (c) => shell.openPath(c), registrar })
    .then((r) => {
      registrar('instalador', r)
      if (r !== 'bloqueado') { saindo = true; setTimeout(() => app.exit(0), 1500); return }
      instalando = false
      atualizacao.instalando = false
      atualizador.autoInstallOnAppQuit = true
      Object.assign(atualizacao, { estado: 'bloqueada', link: linkInstalador(atualizacao.versao) })
      reinicio.limpar()
      if (principal && !principal.isDestroyed()) { if (principal.isMinimized()) principal.restore(); principal.show(); principal.focus() }
      if (Notification.isSupported()) {
        new Notification({ silent: true, title: 'Atualização bloqueada pelo antivírus', body: `A versão ${atualizacao.versao ?? 'nova'} não pôde ser instalada sozinha. Abra o Pregão ao Vivo e clique em "Baixar instalador".`, icon: icone }).show()
      }
      atualizarUi()
    })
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
      if (maquinaOcupada() && Notification.isSupported()) {
        new Notification({ silent: true, title: `Nova versão ${atualizacao.versao ?? ''} do Pregão ao Vivo`, body: 'A atualização entra quando a máquina de lances estiver parada.', icon: icone }).show()
      }
      reinicio.conferir()
    })
    // Falha no download ou na conferência do arquivo: a faixa não fica parada em "100%"; tenta de novo na próxima busca.
    autoUpdater.on('error', (e) => {
      registrar('atualizacao', e)
      if (atualizacao.estado === 'baixando') { Object.assign(atualizacao, { estado: 'nenhuma', progresso: 0 }); atualizarUi() }
    })
    const procurar = () => { if (atualizacao.estado === 'nenhuma') autoUpdater.checkForUpdates().catch((e) => registrar('atualizacao', e)) }
    procurar()
    setInterval(procurar, 15 * 60_000)
    // Atualização baixada esperando a máquina parar ou adiada: confere a cada 15 segundos.
    setInterval(() => { if (atualizacao.estado === 'pronta') reinicio.conferir() }, 15_000)
  } catch (e) { registrar('atualizador', e) }
}

app.on('second-instance', () => { if (principal) { principal.show(); principal.focus() } })
// Sair pelo menu (ou pelo Windows fechando o programa): avisa o LicitaForce antes, para o site não mostrar o
// computador "lendo agora" por mais 3 minutos e o celular assumir o vigia na hora. Espera no máximo 2,5 s.
let despedido = false
function despedir(motivo) {
  if (!nuvem) return Promise.resolve()
  registrar('conexao', 'Avisando o LicitaForce: ' + motivo)
  const limite = new Promise((r) => setTimeout(r, 2_500))
  return Promise.race([nuvem.despedida().catch((e) => registrar('despedida', e)), limite])
}
app.on('before-quit', (e) => {
  saindo = true
  if (despedido || !nuvem) return
  despedido = true
  e.preventDefault()
  void despedir('programa fechando').finally(() => app.quit())
})
app.on('window-all-closed', () => { /* continua na bandeja */ })

app.whenReady().then(async () => {
  nuvem = criarNuvem({
    config, safeStorage, nomeComputador: os.hostname().slice(0, 80), versao: app.getVersion(),
    arquivoSessao: path.join(app.getPath('userData'), 'conta.bin'),
  })
  estrategias = criarEstrategias(app.getPath('userData'))
  sino = criarSino({ sb: nuvem.cliente, conta: () => nuvem.contaAberta(), aoMudar: (e) => { atualizarUi(); mostrarSinoNaBandeja(e.naoLidas) } })
  vigia = vigiaChat.criarVigia(path.join(app.getPath('userData'), 'vigia-chat.json'))
  // Som do aviso igual ao do site (o áudio enviado no master), conferido a cada 10 minutos.
  som = criarSom({ supabaseUrl: config.supabaseUrl, pasta: app.getPath('userData'), aoMudar: (url) => enviarUi('som', url) })
  void som.atualizar()
  setInterval(() => void som.atualizar(), 10 * 60_000)
  maquina = criarMaquina({
    estrategias,
    executar: (idPortal, codigo, { chave, item } = {}) => {
      // Segunda barreira, imediatamente antes de qualquer envio já agendado pelo motor.
      if (!portalLiberado(idPortal)) return Promise.resolve({ ok: false, status: 0, mensagem: 'O portal não está liberado para esta conta.' })
      const reg = portais.get(idPortal)
      if (!reg || reg.janela.isDestroyed()) return Promise.resolve({ ok: false, status: 0, mensagem: 'A janela do portal está fechada.' })
      const alvo = janelaDoLance(idPortal, reg, chave, item)
      if (!alvo) return Promise.resolve({ ok: false, status: 0, mensagem: 'A janela da sala está fechada.' })
      return alvo.executeJavaScript(codigo, true)
    },
    validarSessao: async (idPortal, chave, item) => {
      if (!portalLiberado(idPortal)) return false
      if (!nuvem.org || estrategias.conta !== nuvem.org.id || !estrategias.temAjuste) return false
      const reg = portais.get(idPortal), sessao = nuvem?.sessaoPorChave(idPortal, chave)
      if (!reg?.logado || !sessao || sessao.situacao !== 'acompanhando') return false
      const wc = CONECTORES[idPortal].lanceAprendido ? janelaDoLance(idPortal, reg, chave, item) : reg.ativo
      if (!wc || wc.isDestroyed() || !CONECTORES[idPortal].paginaDoPortal?.(wc.getURL())) return false
      // Sala no mesmo endereço em que o lance manual foi dado, e fora da tela de login.
      if (CONECTORES[idPortal].lanceAprendido) return !wc.isLoading() && !PAGINA_LOGIN.test(wc.getURL()) && (reg.ctx.chavesPagina.get(wc.id) ?? chave) === chave
      const presente = await wc.executeJavaScript("Boolean(sessionStorage.getItem('accessToken'))")
      if (!presente) {
        reg.logado = false
        if (reg.oculto) mostrarPortal(idPortal, false, 'A sessão do portal terminou. Entre de novo na janela do portal para a máquina continuar.')
        atualizarUi()
      }
      return presente === true && portalLiberado(idPortal)
    },
    registrar: registrarLance,
    log: anotarConta,
    notificar: (titulo, corpo) => {
      if (Notification.isSupported()) new Notification({ silent: true, title: titulo, body: corpo, icon: icone }).show()
      enviarUi('tocar', { forte: true })
    },
    simulado: (idPortal) => idPortal === 'demo' || estrategias.simulacao,
    tituloDe: (idPortal, chave) => tituloGuardado(idPortal, chave) ?? CONECTORES[idPortal].tituloDaChave(chave),
  })
  registrarIpc()
  criarPrincipal()
  criarBandeja()
  registrar('inicio', app.getVersion(), app.isPackaged ? 'instalado' : 'desenvolvimento')
  estrategias.pararTudo()
  try { if (await nuvem.usuario()) { await nuvem.prepararConta(); estrategias.definirConta(nuvem.org?.id); await atualizarAjuste(); anotarConta({ tipo: 'programa_aberto', nivel: 'info', texto: `Programa iniciado (versão ${app.getVersion()}).` }); status.conectado = true } } catch (e) { status.erro = nuvem.erroAmigavel(e) }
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
          portais: estadoUi().portais.map((p) => (p.id === 'comprasgov' ? { ...p, acesso: 'liberado', disponivel: true, aberto: true, logado: true, oculto: true } : { ...p, acesso: 'em_breve', disponivel: false })),
          ocultarPortal: true,
          propostas: { logado: true, oculto: true, ambiente: 'producao', empresa: { nome: 'EXEMPLO COMERCIO LTDA', cnpj: '12345678000190' }, vistoEm: agora, salaAbrindo: null, lista: [
            { chave: '15841905900122026', titulo: 'UASG 158419 · Pregão 90012/2026', orgao: 'INSTITUTO FEDERAL DE EXEMPLO', situacao: 'Publicada', abertura: '2026-12-05T10:00:00', objeto: 'Aquisição de papel A4 e material de expediente para as unidades.', sala: true },
            { chave: '92973505000042027', titulo: 'FUNDO ESPECIAL · Pregão 4/2027', orgao: 'TRIBUNAL DE JUSTICA DE MATO GROSSO DO SUL', situacao: 'Publicada', abertura: '2027-01-04T16:18:00', objeto: 'Camas hospitalares elétricas.', sala: false },
            { chave: '24010606002972022', titulo: 'INPE · Pregão 297/2022', orgao: 'INSTIT.NAC.DE PESQ.ESPACIAIS-S.J.CAMPOS - MCT', situacao: 'Publicada', julgamentoIniciado: true, abertura: '2022-12-09T08:00:01', objeto: 'Discos de armazenamento de dados.', sala: false },
          ] },
          disputa: [{ portal: 'comprasgov', chave: '15841905900122026', titulo: 'UASG 158419 · Pregão 90012/2026', itens: [
            { item: '1', descricao: 'Papel A4 75 g/m²', fase: 'Em disputa', melhor: 5, meu: 18.59, posicao: null, proposta: 21.5, estimado: 24.9, fimContagem: Date.now() + 95_000, estrategia: { ligado: true, minimo: 3.99, desconto: 0.5, tipoDesconto: 'valor', casas4: false, soNoFim: false, reacaoMs: 350, intervaloMs: 0, faltandoMs: 1500 }, decisao: { motivo: 'Lance programado para quando faltar 1,5 s para o fim da contagem.' } },
            { item: '2', descricao: 'Caneta esferográfica azul', fase: 'Aguardando disputa', melhor: null, meu: null, posicao: null, estrategia: { ligado: false, minimo: null, desconto: 0.01, tipoDesconto: 'valor', casas4: true, soNoFim: true, intervaloSeg: 20 }, decisao: null },
          ] }] }
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'sino') exemplo.sino = { naoLidas: 2, erro: '', atualizadoEm: agora, itens: [
          { id: '1', titulo: 'O celular assumiu o vigia', texto: 'O computador não está lendo o Compras.gov.br. O celular Moto G continua acompanhando o chat dos seus pregões.', data: agora, link: '/app/agentes/sentinela', lida: false },
          { id: '2', titulo: 'Sentinela: mensagem do pregoeiro', texto: 'Pregão 90012/2026 · item 3: Senhores licitantes, a sessão será retomada às 14h.', data: agora, link: '/app/agentes/sentinela', lida: false },
          { id: '3', titulo: 'Vigia de volta no computador', texto: 'O computador ESCRITORIO voltou a ler o Compras.gov.br. O Sentinela segue avisando aqui.', data: agora, link: '/app/agentes/sentinela', lida: true },
        ] }
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'instalando') exemplo.atualizacao = { estado: 'pronta', versao: '0.2.14', progresso: 100, instalando: true, reiniciarEm: Date.now() - 1000, adiadoAte: null, aguardandoMaquina: false }
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'bloqueada') exemplo.atualizacao = { estado: 'bloqueada', versao: '0.2.13', progresso: 100, link: linkInstalador('0.2.13'), reiniciarEm: null, adiadoAte: null, aguardandoMaquina: false }
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'atualizacao') exemplo.atualizacao = { estado: 'pronta', versao: '0.2.9', progresso: 100, reiniciarEm: Date.now() + 42_000, adiadoAte: null, aguardandoMaquina: false }
        telaCongelada = true
        await principal.webContents.executeJavaScript(`desenhar(${JSON.stringify(exemplo)})`)
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'sino') await principal.webContents.executeJavaScript("document.getElementById('botaoSino').click()")
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'disputa') await principal.webContents.executeJavaScript("document.getElementById('disputa').scrollIntoView()")
        if (process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'propostas') await principal.webContents.executeJavaScript("document.getElementById('cartaoPropostas').scrollIntoView()")
        await new Promise((r) => setTimeout(r, 300))
      }
      principal.show(); principal.focus(); principal.moveTop()
      await new Promise((r) => setTimeout(r, process.env.LICITAFORCE_AUTOTESTE_PAINEL === 'classificacao' ? 2500 : 500))
      const img = await principal.webContents.capturePage()
      require('node:fs').writeFileSync(process.env.LICITAFORCE_AUTOTESTE, img.toPNG())
      console.log('AUTOTESTE', await principal.webContents.executeJavaScript('document.body.innerText.slice(0, 600)'))
      console.log('AUTOTESTE_SOM', await principal.webContents.executeJavaScript("document.getElementById('som').src.slice(0, 40)"))
      saindo = true; app.quit()
    }, 1500))
  }
  setInterval(ciclo, 60_000)
  // Sino: os avisos do vigia chegam aqui em até 30 s (e na hora ao voltar para a janela).
  void sino.atualizar()
  setInterval(() => void sino.atualizar(), 30_000)
  setInterval(() => void vigiar(), 20_000)
  setInterval(vigiarConexao, 10_000)
  // Voltou da suspensão: a conexão antiga da sala morreu, mesmo que a página ainda mostre tudo.
  // Windows suspendendo ou desligando: o computador sai do vigia na hora (o celular assume) em vez de seguir
  // "lendo agora" no site por 3 minutos. No Windows o desligamento não passa pelo before-quit.
  powerMonitor.on('suspend', () => { registrar('conexao', 'Windows suspenso'); void despedir('Windows suspenso') })
  powerMonitor.on('shutdown', () => void despedir('sistema desligando'))
  principal?.on('query-session-end', () => void despedir('Windows desligando'))
  principal?.on('session-end', () => void despedir('Windows desligando'))
  powerMonitor.on('resume', () => {
    registrar('conexao', 'Windows voltou da suspensão')
    // O sinal de vida volta logo, sem esperar o próximo minuto (passados os 30 s de guarda da despedida).
    setTimeout(() => void ciclo(), 31_000)
    for (const reg of portais.values()) reg.conexao?.retomou()
    setTimeout(vigiarConexao, 5_000)
  })
  setInterval(() => void coletarConcorrentes(), 15_000)
  setInterval(enviarEventos, 3_000)
  // Motor de lances: além de reagir a cada novidade da sala, confere os itens ligados a cada 50 ms
  // (os tempos de reação e de "faltando X ms" são configurados em milissegundos).
  setInterval(() => { for (const id of portais.keys()) avaliar(id); if (demo) avaliar('demo') }, 50)
  atualizacoes()
})
