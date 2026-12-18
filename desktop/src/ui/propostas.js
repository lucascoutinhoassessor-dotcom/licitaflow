// "Minhas propostas no Compras.gov.br": espelho da lista que a própria página do portal recebeu depois do
// login (empresa escolhida e captcha resolvidos pelo usuário). A janela do portal fica escondida; daqui o
// usuário abre a sala de disputa de cada compra e configura os lances na máquina.
/* global window, document */
;(function () {
  const novo = (tag, cls, texto) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e }
  const erroDe = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  // Datas do portal vêm em horário de Brasília, sem fuso.
  const data = (s) => {
    if (!s) return ''
    const d = new Date(String(s).slice(0, 19) + '-03:00')
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  }
  function botao(texto, cls, fn) {
    const b = novo('button', cls, texto)
    b.addEventListener('click', async () => { b.disabled = true; try { await fn() } catch (e) { window.alert(erroDe(e)) } finally { b.disabled = false } })
    return b
  }

  window.desenharPropostas = function (s) {
    const cartao = document.getElementById('cartaoPropostas')
    if (!cartao) return
    const p = s.propostas
    cartao.classList.toggle('oculto', !p)
    if (!p) return

    const acoes = document.getElementById('acoesPropostas')
    const pref = novo('label', 'interruptor')
    const chk = novo('input'); chk.type = 'checkbox'; chk.checked = s.ocultarPortal !== false
    chk.addEventListener('change', () => window.pav.ocultarPortal(chk.checked))
    pref.append(chk, document.createTextNode(' Esconder o portal depois do login'))
    acoes.replaceChildren(
      pref,
      p.oculto ? botao('Mostrar portal', 'secundario', () => window.pav.mostrarPortal('comprasgov'))
        : botao('Esconder portal', 'secundario', () => window.pav.esconderPortal('comprasgov')),
      ...(p.logado ? [botao('Atualizar lista', 'secundario', () => window.pav.atualizarPropostas('comprasgov'))] : []),
    )

    const info = document.getElementById('infoPropostas')
    info.replaceChildren()
    if (p.empresa) info.append(document.createTextNode('Empresa: '), novo('span', 'empresa-portal', p.empresa.nome + (p.empresa.cnpj ? ` (${p.empresa.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')})` : '')), document.createTextNode(' · '))
    info.append(document.createTextNode(
      !p.logado ? 'Faça o login como fornecedor na janela do portal e escolha a empresa. Depois a janela sai da frente e as suas propostas aparecem aqui.'
        : p.conexao === 'sem_internet' ? 'Sem internet no computador. Quando a rede voltar, o programa reconecta a janela do portal sozinho.'
        : p.conexao === 'sem_sinal' ? 'A janela do portal parou de receber a sala. Reconectando sozinho…'
        : !p.vistoEm ? 'Login feito. Carregando a sua lista de compras no portal… (se o portal pedir captcha, resolva na janela dele).'
          : `${p.oculto ? 'Portal escondido, acompanhando em segundo plano.' : 'Janela do portal visível.'} Lista lida às ${new Date(p.vistoEm).toLocaleTimeString('pt-BR')}.` + (p.ambiente === 'treinamento' ? ' Ambiente de treinamento.' : ''),
    ))

    // Vigia do chat: lê o chat do pregoeiro de todas as participações, sem precisar abrir a sala.
    const vg = document.getElementById('vigiaChat')
    if (vg) {
      const v = s.vigia
      vg.classList.toggle('oculto', !v || !p.logado)
      vg.classList.toggle('alerta', !!v?.erro)
      vg.textContent = !v ? '' : v.erro ? `Vigia do chat: ${v.erro}`
        : !v.compras ? 'Vigia do chat: nenhuma compra em sessão ou julgamento agora. Quando uma sessão abrir, o chat dela passa a ser lido sozinho.'
          : `Vigia do chat ligado: lendo o chat do pregoeiro de ${v.compras} compra(s), sem precisar abrir a sala.` +
            (v.ultimaLeitura ? ` Última leitura às ${new Date(v.ultimaLeitura).toLocaleTimeString('pt-BR')}.` : ' Primeira leitura em instantes.') +
            (v.endereco === 'procurando' ? ' Se o chat não aparecer, abra uma vez a sala ou as mensagens de uma compra na janela do portal: o programa aprende o caminho.' : '') +
            (v.mensagens ? ` ${v.mensagens} mensagem(ns) nova(s) enviada(s) ao LicitaForce.` : '')
    }

    const lista = document.getElementById('propostas')
    lista.replaceChildren()
    if (p.logado && p.vistoEm && !p.lista.length) lista.append(novo('li', 'vazio', 'Nenhuma participação na lista do portal. Se você tem propostas, clique em "Atualizar lista".'))
    for (const x of p.lista) {
      const li = novo('li', 'proposta' + (x.sala ? ' na-sala' : ''))
      const corpo = novo('div')
      corpo.append(novo('strong', null, x.titulo))
      // Disputa de lances já acabou (julgamento, homologada ou compra encerrada): não há sala para a máquina.
      const semDisputa = !x.sala && (x.homologada || x.julgamentoIniciado || /encerrad|homolog|revog|anulad/i.test(x.situacao ?? ''))
      const situacao = x.homologada ? 'Homologada' : x.julgamentoIniciado && !/encerrad|revog|anulad/i.test(x.situacao ?? '') ? 'Em julgamento (seleção do fornecedor)' : x.situacao
      corpo.append(novo('div', 'mudo', [x.orgao, situacao, x.abertura ? 'sessão ' + data(x.abertura) : x.fimPropostas ? 'propostas até ' + data(x.fimPropostas) : '', x.diligencia ? 'diligência em andamento' : ''].filter(Boolean).join(' · ')))
      if (x.objeto) corpo.append(novo('p', 'objeto', x.objeto.length > 220 ? x.objeto.slice(0, 220) + '…' : x.objeto))
      const lado = novo('div', 'acoes')
      if (x.sala) lado.append(novo('span', 'selo ok', 'na máquina'))
      if (semDisputa) {
        lado.append(novo('span', 'selo', 'disputa encerrada'))
        lado.append(botao('Ver no portal', 'secundario', () => window.pav.mostrarPortal('comprasgov')))
        lado.title = 'A disputa de lances desta compra já terminou: agora o pregoeiro analisa as propostas e a habilitação. Acompanhe pelo portal.'
      } else if (p.salaAbrindo === x.chave) lado.append(novo('span', 'selo alerta', 'abrindo a sala…'))
      else lado.append(botao(x.sala ? 'Recarregar sala' : 'Abrir sala', x.sala ? 'secundario' : '', () => window.pav.abrirSala('comprasgov', x.chave)))
      li.append(corpo, lado)
      lista.append(li)
    }
  }
})()
