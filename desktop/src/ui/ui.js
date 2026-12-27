// Tela principal do Pregão ao Vivo. Só fala com o processo principal pela ponte window.pav.
const $ = (id) => document.getElementById(id)
const el = (tag, cls, texto) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e }
const hora = (iso) => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''

const ROTULO = { mensagem: 'Mensagem', convocacao: 'Convocação', fase: 'Fase', lance: 'Lance', posicao: 'Posição', situacao: 'Sessão', aviso: 'Aviso' }
const SITUACAO = { acompanhando: 'Acompanhando', vigia: 'Vigia do chat', pausada: 'Pausada', encerrada: 'Encerrada' }

function botao(texto, cls, fn) { const b = el('button', cls, texto); b.addEventListener('click', fn); return b }

async function agir(fn, botaoAlvo) {
  if (botaoAlvo) botaoAlvo.disabled = true
  try { await fn() } catch (e) { mostrarErro(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) } finally { if (botaoAlvo) botaoAlvo.disabled = false }
}
function mostrarErro(m) { const f = $('erroGeral'); f.textContent = m; f.classList.toggle('oculto', !m) }

function desenhar(s) {
  // O aviso da atualização aparece em qualquer tela, até na de entrar.
  avisoAtualizacao = s.atualizacao?.estado === 'pronta' && (s.atualizacao.reiniciarEm || s.atualizacao.instalando) ? s.atualizacao : null
  desenharContagem()
  const logado = !!s.conta
  $('entrar').classList.toggle('oculto', logado)
  $('painel').classList.toggle('oculto', !logado)
  const estado = logado && s.status.conectado ? 'ok' : logado ? 'alerta' : ''
  $('ponto').className = 'ponto ' + estado
  $('aoVivo').className = 'aovivo ' + estado
  $('textoAoVivo').textContent = estado === 'ok' ? 'Ao vivo' : estado === 'alerta' ? 'Conectando…' : 'Desconectado'
  $('aoVivo').title = estado === 'ok' ? 'Programa ativo e conectado ao LicitaForce' : estado === 'alerta' ? 'Programa ativo, reconectando ao LicitaForce' : 'Entre com a sua conta do LicitaForce'
  $('versaoTopo').textContent = s.versao ? `versão ${s.versao}` : ''

  const topo = $('topoDir'); topo.replaceChildren()
  if (logado) {
    const nome = el('span', 'mudo', s.conta.org.nome); nome.title = s.conta.org.nome
    topo.append(nome, botao('Sair', 'secundario', () => agir(() => window.pav.sair())))
  }
  if (!logado) { window.desenharSino?.(s); return }
  mostrarErro(s.status.erro)

  const portais = $('portais'); portais.replaceChildren()
  if (s.portais.every(p => p.acesso === 'oculto')) portais.append(el('p', 'mudo', 'Nenhum portal está liberado para esta conta.'))
  for (const p of s.portais) {
    if (p.acesso === 'oculto') continue
    const c = el('div', 'portal' + (p.disponivel ? '' : ' desligado'))
    c.append(el('strong', null, p.nome))
    if (!p.disponivel) {
      // Em breve: aparece destacado, sem nenhum botão (não abre o portal nem o login).
      const breve = p.acesso !== 'indisponivel'
      if (breve) c.classList.add('breve')
      c.append(el('span', breve ? 'selo breve' : 'selo', breve ? 'Em breve' : 'não verificado'))
      if (breve) c.append(el('span', 'mudo nota-portal', 'Disponível em breve. Ainda não abre por aqui.'))
      portais.append(c); continue
    }
    const semSinal = p.logado && p.conexao && p.conexao !== 'ok'
    c.append(el('span', 'selo ' + (semSinal ? 'alerta' : p.logado ? 'ok' : p.aberto ? 'alerta' : ''),
      semSinal ? (p.conexao === 'sem_internet' ? 'sem internet · aguardando' : 'sem sinal · reconectando')
        : p.logado ? (p.oculto ? 'logado · escondido' : 'logado') : p.aberto ? 'aguardando login' : 'fechado'))
    const acoes = el('div', 'acoes')
    acoes.append(botao(p.aberto ? 'Mostrar janela' : 'Abrir portal', '', (e) => agir(() => window.pav.abrirPortal(p.id, 'producao'), e.target)))
    if (!p.aberto && p.treinamento) acoes.append(botao('Treinamento', 'secundario', (e) => agir(() => window.pav.abrirPortal(p.id, 'treinamento'), e.target)))
    c.append(acoes)
    if (p.soAcompanha) c.append(el('span', 'mudo nota-portal', 'Acompanha a sala, o chat e a classificação. Lances automáticos: em breve.'))
    if (p.lanceAprendido) {
      c.append(el('span', 'mudo nota-portal', 'Acompanha a sala que estiver aberta. Para a máquina dar lances, dê o primeiro lance de cada item à mão na janela do portal.'))
      c.append(botao('Amostras da sala', 'link', (e) => agir(() => window.pav.abrirAmostras(), e.target)))
    }
    portais.append(c)
  }

  const lista = $('sessoes'); lista.replaceChildren()
  if (!s.sessoes.length) lista.append(el('li', 'vazio', 'Nenhuma sessão ainda. Abra a sala de disputa de um pregão na janela do portal.'))
  for (const x of s.sessoes) {
    const li = el('li', 'sessao')
    const info = el('div')
    info.append(el('strong', null, x.titulo ?? x.chave))
    info.append(el('div', 'mudo', [x.processos?.objeto ? 'Processo: ' + x.processos.objeto.slice(0, 90) : 'Sem processo ligado', x.ultimo_evento_em ? 'último evento ' + hora(x.ultimo_evento_em) : ''].filter(Boolean).join(' · ')))
    li.append(info, el('span', 'selo ' + (x.situacao === 'acompanhando' || x.situacao === 'vigia' ? 'ok' : ''), SITUACAO[x.situacao] ?? x.situacao))
    const acoes = el('div', 'acoes')
    if (x.situacao === 'acompanhando' || x.situacao === 'vigia') acoes.append(botao('Pausar', 'secundario', (e) => agir(() => window.pav.situacao(x.id, 'pausada'), e.target)))
    else if (s.portais.some(p => p.id === x.portal && p.disponivel)) acoes.append(botao('Retomar', 'secundario', (e) => agir(() => window.pav.situacao(x.id, 'acompanhando'), e.target)))
    acoes.append(botao('Encerrar', 'secundario', (e) => agir(() => window.pav.situacao(x.id, 'encerrada'), e.target)))
    li.append(acoes)
    lista.append(li)
  }

  const ev = $('eventos'); ev.replaceChildren()
  if (!s.recentes.length) ev.append(el('li', 'vazio', 'As mensagens do pregoeiro, convocações, fases dos itens e lances aparecem aqui assim que acontecem.'))
  for (const e of s.recentes) {
    const li = el('li', 'evento ' + e.tipo + (e.cita_cliente ? ' cita' : ''))
    const cab = el('div', 'cab')
    cab.append(el('span', 'tipo', ROTULO[e.tipo] ?? e.tipo), el('span', 'mudo', [e.sessao, e.item ? 'item ' + e.item : '', e.autor, hora(e.quando)].filter(Boolean).join(' · ')))
    li.append(cab, el('p', null, e.texto))
    if (e.prazo) li.append(el('p', 'prazo', 'Prazo: ' + hora(e.prazo)))
    ev.append(li)
  }

  window.desenharGuia?.(s)
  const a = s.atualizacao ?? {}
  $('faixaAtualizacao').classList.toggle('oculto', a.estado !== 'baixando' && a.estado !== 'pronta' && a.estado !== 'bloqueada')
  $('faixaAtualizacao').classList.toggle('bloqueada', a.estado === 'bloqueada')
  $('botaoBaixarInstalador').classList.toggle('oculto', a.estado !== 'bloqueada')
  $('textoAtualizacao').textContent = a.estado === 'bloqueada'
    ? `O antivírus deste computador (Avast, por exemplo) não deixou a versão ${a.versao ?? 'nova'} instalar sozinha. Clique em "Baixar instalador", abra o arquivo baixado e o programa atualiza mantendo tudo como está.`
    : a.estado !== 'pronta'
    ? (a.progresso >= 100 ? `Conferindo a versão ${a.versao ?? 'nova'} baixada…` : `Baixando a versão ${a.versao ?? 'nova'} (${a.progresso ?? 0}%)…`)
    : a.aguardandoMaquina
      ? `Versão ${a.versao ?? 'nova'} baixada. A contagem para atualizar começa quando a máquina de lances parar.`
      : a.adiadoAte
        ? `Versão ${a.versao ?? 'nova'} baixada. Atualização adiada até ${new Date(a.adiadoAte).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`
        : `Versão ${a.versao ?? 'nova'} baixada. O programa reinicia em instantes para atualizar.`
  $('botaoAtualizar').classList.toggle('oculto', a.estado !== 'pronta')
  window.desenharPropostas?.(s)
  window.desenharSino?.(s)
  window.desenharDisputa?.(s)

  $('rodape').textContent = `Computador ${s.computador} · versão ${s.versao}` + (s.pendentes ? ` · ${s.pendentes} evento(s) aguardando envio` : '') +
    (s.status.ultimoEnvio ? ` · último envio ${hora(s.status.ultimoEnvio)}` : '')
}

$('formEntrar').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  $('erroEntrar').textContent = ''
  $('botaoEntrar').disabled = true
  try { await window.pav.entrar($('email').value, $('senha').value); $('senha').value = '' } catch (e) {
    $('erroEntrar').textContent = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  } finally { $('botaoEntrar').disabled = false }
})
$('verSite').addEventListener('click', () => window.pav.abrirSite('/app/pregao-ao-vivo'))
$('botaoAtualizar').addEventListener('click', () => {
  if (window.confirm('Reiniciar agora para atualizar? A máquina de lances para durante a atualização (menos de 1 minuto).')) agir(() => window.pav.atualizarAgora())
})

// Aviso de atualização na tela, com a contagem até o programa reiniciar (a hora vem do processo principal).
let avisoAtualizacao = null
const TOTAL_CONTAGEM = 60
function desenharContagem() {
  const a = avisoAtualizacao
  $('avisoAtualizacao').classList.toggle('oculto', !a)
  if (!a) return
  const restam = a.instalando ? 0 : Math.max(0, Math.ceil((a.reiniciarEm - Date.now()) / 1000))
  $('tituloAvisoAtualizacao').textContent = `Nova versão ${a.versao ?? ''} disponível`.replace('  ', ' ')
  $('textoAvisoAtualizacao').textContent = restam > 0 ? 'O Pregão ao Vivo vai atualizar e reiniciar em:' : a.instalando ? 'Abrindo o instalador. Se o antivírus estiver conferindo o arquivo, isso pode levar até 2 minutos: o programa continua funcionando.' : 'Atualizando e reiniciando…'
  for (const id of ['contagemAtualizacao', 'botaoAtualizarJa', 'botaoAdiar']) $(id).classList.toggle('oculto', !!a.instalando)
  $('barraContagem').parentElement.classList.toggle('oculto', !!a.instalando)
  $('contagemAtualizacao').textContent = `${Math.floor(restam / 60)}:${String(restam % 60).padStart(2, '0')}`
  $('barraContagem').style.width = `${Math.min(100, (restam / TOTAL_CONTAGEM) * 100)}%`
}
setInterval(desenharContagem, 1000)
$('botaoAtualizarJa').addEventListener('click', () => agir(() => window.pav.atualizarAgora(), $('botaoAtualizarJa')))
$('botaoBaixarInstalador').addEventListener('click', () => agir(() => window.pav.baixarInstalador(), $('botaoBaixarInstalador')))
$('botaoAdiar').addEventListener('click', () => agir(() => window.pav.adiarAtualizacao(), $('botaoAdiar')))

window.pav.aoEstado(desenhar)
// Som do aviso: o áudio enviado no master (igual ao do site) ou, sem ele, o padrão que vem no programa.
const SOM_PADRAO = 'sons/aviso.mp3'
function usarSom(url) { const a = $('som'); const novo = url || SOM_PADRAO; if (a.getAttribute('src') !== novo) a.src = novo }
window.pav.som?.().then(usarSom).catch(() => {})
window.pav.aoSom?.(usarSom)
window.pav.aoTocar(({ forte }) => {
  const a = $('som'); a.currentTime = 0; a.volume = forte ? 1 : 0.6
  a.play().catch(() => {})
})
window.pav.estado().then(desenhar)

// A sala de um pregão foi reconhecida: mostra a máquina de lances.
window.pav.aoIrParaDisputa(() => { const e = document.getElementById('disputa'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }) })
window.pav.aoIrParaPropostas(() => { const e = document.getElementById('cartaoPropostas'); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }) })
