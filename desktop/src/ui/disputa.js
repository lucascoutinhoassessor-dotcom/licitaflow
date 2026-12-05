// Tela da máquina de lances: um cartão por pregão, uma linha por item, com lance mínimo, desconto,
// opções e o botão de ligar/parar. As linhas são criadas uma vez e só atualizadas, para não apagar o que
// o usuário está digitando quando a sala muda.
/* global window, document */
;(function () {
  const linhas = new Map()
  const grupos = new Map()
  const moeda = (v) => v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 })
  const numeroBr = (v) => v == null ? '' : String(v).replace('.', ',')
  const novo = (tag, cls, texto) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e }
  let simulacao = true

  // "Quando dar lances": o que cada escolha faz, em palavras do cliente.
  const QUANDO = {
    ja: { rotulo: 'Já: cobrir sempre que for superado', explica: 'Começa assim que o item abre para lances e cobre o melhor lance toda vez que alguém passar na sua frente, até o seu lance mínimo. Bom para garantir a primeira posição o tempo todo.' },
    fim: { rotulo: 'Só no encerramento (aleatório ou prorrogação)', explica: 'Fica parada enquanto a disputa principal corre e só começa quando o item entra no encerramento: o tempo aleatório (até 10 minutos, no modo aberto e fechado) ou a prorrogação (no modo aberto, cada lance nos últimos 2 minutos prorroga). Assim você não mostra o seu preço cedo.' },
    segundos: { rotulo: 'Só nos segundos finais da contagem', explica: 'Só dá lance quando faltar o tempo escolhido para o fim da contagem do item, pelo relógio do portal. Ex.: 30 segundos = lances apenas nos últimos 30 s. Se o portal não mostrar a contagem, a máquina espera.' },
  }
  const modoQuando = (e) => (Number(e.faltandoMs) > 0 ? 'segundos' : e.soNoFim ? 'fim' : 'ja')
  const segundosDe = (v) => { const n = Number(String(v ?? '').replace(',', '.').trim()); return Number.isFinite(n) && n > 0 ? Math.min(n, 600) : 30 }

  async function mudar(it, parcial) {
    try { await window.pav.estrategia(it.portal, it.chave, it.item, parcial) } catch (e) {
      window.alert(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }

  // ---------- Janela de Classificação (melhores lances do item, atualizada a cada 2 s) ----------
  let classif = null
  const hora = (iso) => { if (!iso) return '—'; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) }

  function fecharClassificacao() {
    if (!classif) return
    clearInterval(classif.timer); classif.fundo.remove(); document.removeEventListener('keydown', classif.tecla); classif = null
  }

  async function preencherClassificacao() {
    if (!classif) return
    const { it, corpo, rodape } = classif
    let r
    try { r = await window.pav.classificacao(it.portal, it.chave, it.item) } catch { r = { fonte: 'vazio', linhas: [] } }
    if (!classif) return
    if (!r.linhas.length) {
      corpo.replaceChildren(novo('p', 'mudo', 'Ainda não há lances deste item. Eles aparecem aqui assim que a disputa começar e a sala mostrar o primeiro lance.'))
    } else {
      const tabela = novo('table', 'tabela-classif')
      const cab = novo('tr'); for (const t of ['Posição', 'Origem', 'Valor', 'Data e hora']) cab.append(novo('th', null, t))
      const thead = novo('thead'); thead.append(cab)
      const tbody = novo('tbody')
      for (const l of r.linhas) {
        const tr = novo('tr', l.meu ? 'meu' : null)
        tr.append(novo('td', null, `${l.posicao}º`), novo('td', null, l.origem), novo('td', 'valor', moeda(l.valor)), novo('td', 'mudo', hora(l.quando)))
        tbody.append(tr)
      }
      tabela.append(thead, tbody)
      corpo.replaceChildren(tabela)
    }
    rodape.textContent = r.fonte === 'portal'
      ? 'Classificação enviada pelo portal à sala de disputa.'
      : r.fonte === 'acompanhamento'
        ? 'Lances vistos pelo programa desde que a sala foi aberta (o portal não mostra quem é cada concorrente). Os seus lances aparecem em verde.'
        : ''
  }

  function abrirClassificacao(it) {
    fecharClassificacao()
    const fundo = novo('div', 'fundo-janela')
    const janela = novo('div', 'janela-classif'); janela.setAttribute('role', 'dialog'); janela.setAttribute('aria-modal', 'true')
    const topo = novo('div', 'topo-janela')
    const titulo = novo('div'); titulo.append(novo('strong', null, `Classificação · Item ${it.item}`), novo('div', 'mudo', it.descricao || ''))
    const fechar = novo('button', 'secundario', 'Fechar'); fechar.addEventListener('click', fecharClassificacao)
    topo.append(titulo, fechar)
    const corpo = novo('div', 'corpo-janela'); corpo.append(novo('p', 'mudo', 'Carregando…'))
    const rodape = novo('p', 'mudo rodape-janela')
    janela.append(topo, corpo, rodape); fundo.append(janela); document.body.append(fundo)
    fundo.addEventListener('click', (e) => { if (e.target === fundo) fecharClassificacao() })
    const tecla = (e) => { if (e.key === 'Escape') fecharClassificacao() }
    document.addEventListener('keydown', tecla)
    classif = { it, fundo, corpo, rodape, tecla, timer: setInterval(preencherClassificacao, 2000) }
    void preencherClassificacao()
    fechar.focus()
  }

  // Contagem regressiva até o fim da contagem do item, pelo relógio do portal (atualizada a cada 100 ms).
  function atualizarContagem(span) {
    const fim = Number(span.dataset.fim)
    if (!span.dataset.fim || !Number.isFinite(fim)) { span.textContent = '—'; return }
    const resta = fim - (Date.now() + Number(span.dataset.relogio || 0))
    span.textContent = resta <= 0 ? 'encerrada' : resta < 60_000 ? `${(resta / 1000).toFixed(1).replace('.', ',')} s` : `${Math.floor(resta / 60_000)} min ${Math.floor((resta % 60_000) / 1000)} s`
  }
  setInterval(() => { for (const s of document.querySelectorAll('.contagem')) atualizarContagem(s) }, 100)

  function campo(rotulo, input) { const l = novo('label', 'campo-disputa'); l.append(novo('span', null, rotulo), input); return l }

  function criarLinha(it) {
    const raiz = novo('div', 'item-disputa')
    const cab = novo('div', 'cab-item')
    const titulo = novo('strong'); const selo = novo('span', 'selo'); const fase = novo('span', 'mudo')
    const verClassif = novo('button', 'link link-classif', 'Classificação')
    cab.append(titulo, selo, fase, verClassif)

    const valores = novo('div', 'valores')
    const melhor = novo('span'); const meu = novo('span'); const pos = novo('span')
    const proposta = novo('span'); const estimado = novo('span'); const contagem = novo('span', 'contagem')
    valores.append(novo('span', 'mudo', 'Melhor lance'), melhor, novo('span', 'mudo', 'Meu lance'), meu, novo('span', 'mudo', 'Posição'), pos,
      novo('span', 'mudo', 'Minha proposta'), proposta, novo('span', 'mudo', 'Estimado'), estimado, novo('span', 'mudo', 'Fim da contagem'), contagem)

    const minimo = novo('input'); minimo.inputMode = 'decimal'; minimo.placeholder = '0,00'
    const desconto = novo('input'); desconto.inputMode = 'decimal'; desconto.placeholder = '0,01'
    const tipo = novo('select'); tipo.append(new Option('R$', 'valor'), new Option('%', 'percentual'))
    const casas4 = novo('input'); casas4.type = 'checkbox'
    const botao = novo('button', 'play')

    const ctrl = novo('div', 'controles')
    const desc = novo('div', 'desconto'); desc.append(desconto, tipo)
    ctrl.append(campo('Lance mínimo (R$)', minimo), campo('Desconto por lance', desc))

    // Quando dar lances: já, só no encerramento, ou só nos segundos finais da contagem.
    const quando = novo('select')
    for (const [v, t] of Object.entries(QUANDO)) quando.append(new Option(t.rotulo, v))
    const segundos = novo('input'); segundos.inputMode = 'decimal'; segundos.placeholder = '30'; segundos.className = 'campo-segundos'
    const blocoSeg = novo('label', 'segundos-finais'); blocoSeg.append(document.createTextNode('Faltando '), segundos, document.createTextNode(' segundos'))
    const explica = novo('p', 'explica-quando mudo')
    const blocoQuando = novo('div', 'bloco-quando')
    const linhaQuando = novo('div', 'linha-quando'); linhaQuando.append(campo('Quando dar lances', quando), blocoSeg)
    blocoQuando.append(linhaQuando, explica)

    const opcoes = novo('div', 'opcoes')
    const op = (input, texto) => { const l = novo('label'); l.append(input, document.createTextNode(' ' + texto)); return l }
    opcoes.append(op(casas4, 'Lances com 4 casas decimais'))
    // Tempos em milissegundos (vazio ou 0 = desligado).
    const ms = (titulo) => { const i = novo('input'); i.inputMode = 'numeric'; i.placeholder = '0'; i.title = titulo; return i }
    const reacao = ms('Espera depois do lance do concorrente antes de cobrir (0 = na hora)')
    const intervalo = ms('Tempo mínimo entre os seus lances. O portal tem o próprio mínimo, que sempre vale.')
    const tempos = novo('div', 'tempos')
    tempos.append(novo('span', 'titulo-tempos', 'Ajuste fino (ms):'), campo('Reação', reacao), campo('Intervalo entre lances', intervalo))
    const motivo = novo('p', 'motivo mudo')
    const linha = novo('div', 'linha-controles'); linha.append(ctrl, botao)
    raiz.append(cab, valores, linha, blocoQuando, tempos, opcoes, motivo)

    const atual = { it }
    verClassif.addEventListener('click', () => abrirClassificacao(atual.it))
    minimo.addEventListener('change', () => mudar(atual.it, { minimo: minimo.value }))
    desconto.addEventListener('change', () => mudar(atual.it, { desconto: desconto.value }))
    tipo.addEventListener('change', () => mudar(atual.it, { tipoDesconto: tipo.value }))
    casas4.addEventListener('change', () => mudar(atual.it, { casas4: casas4.checked }))
    const aplicarQuando = (modo) => {
      if (modo === 'fim') return mudar(atual.it, { soNoFim: true, faltandoMs: 0 })
      if (modo === 'segundos') return mudar(atual.it, { soNoFim: false, faltandoMs: Math.round(segundosDe(segundos.value) * 1000) })
      return mudar(atual.it, { soNoFim: false, faltandoMs: 0 })
    }
    quando.addEventListener('change', () => { mostrarQuando(quando.value); aplicarQuando(quando.value) })
    segundos.addEventListener('change', () => aplicarQuando('segundos'))
    reacao.addEventListener('change', () => mudar(atual.it, { reacaoMs: reacao.value }))
    intervalo.addEventListener('change', () => mudar(atual.it, { intervaloMs: intervalo.value }))
    function mostrarQuando(modo) {
      blocoSeg.classList.toggle('oculto', modo !== 'segundos')
      explica.textContent = QUANDO[modo].explica
    }
    botao.addEventListener('click', () => {
      const e = atual.it.estrategia
      if (e.ligado) return mudar(atual.it, { ligado: false })
      if (!(e.minimo > 0)) return window.alert('Defina o lance mínimo do item antes de ligar.')
      if (!simulacao && !window.confirm(`Ligar lances AUTOMÁTICOS de verdade no item ${atual.it.item}?\n\nA máquina vai cobrir o melhor lance até ${moeda(e.minimo)}, nunca abaixo disso.`)) return
      mudar(atual.it, { ligado: true })
    })

    const valorSemFoco = (input, v) => { if (document.activeElement !== input) input.value = v }
    atual.atualizar = (it) => {
      atual.it = it
      const e = it.estrategia
      titulo.textContent = `Item ${it.item}${it.descricao ? ' · ' + it.descricao : ''}`
      const ganhando = it.posicao === 1 || (it.meu != null && it.melhor != null && it.meu <= it.melhor)
      selo.textContent = it.melhor == null ? 'aguardando' : ganhando ? 'ganhando' : 'perdendo'
      selo.className = 'selo ' + (it.melhor == null ? '' : ganhando ? 'ok' : 'perigo')
      fase.textContent = it.fase ?? ''
      melhor.textContent = moeda(it.melhor); meu.textContent = moeda(it.meu); pos.textContent = it.posicao ? `${it.posicao}º` : '—'
      proposta.textContent = moeda(it.proposta); estimado.textContent = moeda(it.estimado)
      contagem.dataset.fim = Number.isFinite(it.fimContagem) ? String(it.fimContagem) : ''
      contagem.dataset.relogio = String(Number(it.relogioMs) || 0)
      atualizarContagem(contagem)
      valorSemFoco(minimo, numeroBr(e.minimo)); valorSemFoco(desconto, numeroBr(e.desconto))
      valorSemFoco(reacao, e.reacaoMs ? String(e.reacaoMs) : ''); valorSemFoco(intervalo, e.intervaloMs ? String(e.intervaloMs) : '')
      valorSemFoco(segundos, Number(e.faltandoMs) > 0 ? numeroBr(Number(e.faltandoMs) / 1000) : '30')
      if (document.activeElement !== tipo) tipo.value = e.tipoDesconto
      if (document.activeElement !== quando) { quando.value = modoQuando(e); mostrarQuando(quando.value) }
      casas4.checked = !!e.casas4
      for (const i of [minimo, desconto, tipo, reacao, intervalo]) i.disabled = !!e.ligado
      botao.disabled = it.podeLances === false && !e.ligado
      botao.textContent = e.ligado ? '■ Parar' : '▶ Ligar'
      botao.className = e.ligado ? 'play ligado' : 'play'
      raiz.classList.toggle('executando', !!e.ligado)
      motivo.textContent = e.ligado ? (it.decisao?.motivo ?? 'Ligado') : it.podeLances === false ? 'Neste portal o programa acompanha a sala e a classificação; os lances automáticos chegam em breve.' : 'Parado. Defina o lance mínimo, escolha quando dar lances e clique em ▶ Ligar.'
    }
    atual.raiz = raiz
    return atual
  }

  window.desenharDisputa = function (s) {
    simulacao = s.simulacao !== false
    const chk = document.getElementById('simulacao')
    if (chk && document.activeElement !== chk) chk.checked = simulacao
    const aviso = document.getElementById('avisoDisputa')
    const area = document.getElementById('disputa')
    if (!aviso || !area) return
    aviso.textContent = simulacao
      ? 'Modo simulação ligado: a máquina mostra o lance que daria, sem enviar. Desligue para dar lances de verdade.'
      : 'Lances de verdade: a máquina cobre o melhor lance até o seu mínimo, respeitando o intervalo do portal.'
    aviso.className = simulacao ? 'mudo' : 'alerta-real'
    const vivos = new Set()
    let barra = document.getElementById('barraDemo')
    if (s.demo && !barra) {
      barra = novo('div', 'barra-demo'); barra.id = 'barraDemo'
      const fechar = novo('button', 'secundario', 'Encerrar demonstração'); fechar.addEventListener('click', () => window.pav.demo(false))
      barra.append(novo('span', null, 'Demonstração: um pregão de mentira com concorrentes automáticos. Nada é enviado a nenhum portal. Clique em Ligar nos itens e veja a máquina cobrir os lances.'), fechar)
      area.before(barra)
    } else if (!s.demo && barra) barra.remove()
    if (!s.disputa?.length) {
      if (!area.querySelector('.vazio')) {
        const v = novo('div', 'vazio')
        const b = novo('button', 'secundario', 'Ver demonstração'); b.addEventListener('click', () => window.pav.demo(true))
        v.append(novo('p', null, 'Os itens aparecem aqui quando você entra na sala de disputa de um pregão, na janela do portal, durante a sessão. Para ver como a máquina funciona agora, abra a demonstração.'), b)
        area.replaceChildren(v); linhas.clear(); grupos.clear()
      }
      return
    }
    area.querySelector('.vazio')?.remove()
    for (const p of s.disputa) {
      const gk = `${p.portal}:${p.chave}`
      let g = grupos.get(gk)
      if (!g) {
        g = { raiz: novo('div', 'pregao-disputa'), titulo: novo('h3'), corpo: novo('div') }
        g.raiz.append(g.titulo, g.corpo); area.append(g.raiz); grupos.set(gk, g)
      }
      g.titulo.textContent = p.titulo
      vivos.add(gk)
      for (const it of p.itens) {
        const k = `${gk}:${it.item}`
        const dados = { ...it, portal: p.portal, chave: p.chave, podeLances: p.podeLances !== false, relogioMs: p.relogioMs }
        let l = linhas.get(k)
        if (!l) { l = criarLinha(dados); linhas.set(k, l); g.corpo.append(l.raiz) }
        l.atualizar(dados)
        vivos.add(k)
      }
    }
    for (const [k, l] of linhas) if (!vivos.has(k)) { l.raiz.remove(); linhas.delete(k) }
    for (const [k, g] of grupos) if (!vivos.has(k)) { g.raiz.remove(); grupos.delete(k) }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('simulacao')?.addEventListener('change', async (e) => {
      const ligada = e.target.checked
      if (!ligada && !window.confirm('Desligar o modo simulação?\n\nA partir de agora, os itens ligados recebem lances de verdade no portal.')) { e.target.checked = true; return }
      await window.pav.simulacao(ligada)
    })
    document.getElementById('pararTudo')?.addEventListener('click', () => window.pav.pararTudo())
  })
})()
