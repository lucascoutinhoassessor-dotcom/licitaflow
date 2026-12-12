// Sino do topo: avisos do vigia dos pregões (mudanças de quem está vigiando, chat e quadro informativo),
// os mesmos do sino do site. "Marcar como lida" grava no LicitaForce: lido aqui, fica lido no site e vice-versa.
;(() => {
  const $ = (id) => document.getElementById(id)
  const el = (tag, cls, texto) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e }
  const quando = (iso) => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
  const limparErro = (m) => String(m?.message ?? m ?? '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  let atual = null
  let ocupado = false

  function abrir(sim) {
    $('painelSino').classList.toggle('oculto', !sim)
    $('botaoSino').setAttribute('aria-expanded', String(sim))
    if (sim) void window.pav.sinoAtualizar?.()
  }
  const aberto = () => !$('painelSino').classList.contains('oculto')

  async function marcar(ids, todas = false) {
    if (ocupado) return
    ocupado = true; $('erroSino').classList.add('oculto')
    desenharLista()
    try { atual = await window.pav.sinoMarcar(ids, todas) ?? atual } catch (e) {
      $('erroSino').textContent = limparErro(e) || 'Não foi possível marcar como lida.'; $('erroSino').classList.remove('oculto')
    } finally { ocupado = false; desenharLista() }
  }

  function desenharLista() {
    const s = atual
    const n = s?.naoLidas ?? 0
    const lista = $('listaSino'); lista.replaceChildren()
    $('resumoSino').textContent = n ? `· ${n} não ${n === 1 ? 'lido' : 'lidos'}` : ''
    $('marcarTodasSino').classList.toggle('oculto', n < 2)
    $('marcarTodasSino').disabled = ocupado
    if (!s) return
    if (s.erro && !s.itens.length) { lista.append(el('li', 'vazio', s.erro)); return }
    if (!s.itens.length) { lista.append(el('li', 'vazio', s.atualizadoEm ? 'Nenhum aviso do vigia por enquanto.' : 'Carregando…')); return }
    for (const x of s.itens) {
      const li = el('li', 'aviso-sino' + (x.lida ? ' lida' : ''))
      li.append(el('p', 'titulo-sino', x.titulo))
      if (x.texto) li.append(el('p', 'texto-sino', x.texto))
      const pe = el('div', 'pe-sino')
      pe.append(el('span', 'mudo', quando(x.data) + (x.lida ? ' · lido' : '')))
      if (x.link) {
        const b = el('button', 'secundario', 'Abrir no site'); b.type = 'button'; b.disabled = ocupado
        b.addEventListener('click', () => { void window.pav.abrirSite(x.link); if (!x.lida) void marcar([x.id]) })
        pe.append(b)
      }
      if (!x.lida) {
        const b = el('button', 'secundario', 'Marcar como lida'); b.type = 'button'; b.disabled = ocupado
        b.addEventListener('click', () => void marcar([x.id]))
        pe.append(b)
      }
      li.append(pe)
      lista.append(li)
    }
  }

  window.desenharSino = (estado) => {
    const logado = !!estado?.conta
    $('sino').classList.toggle('oculto', !logado)
    if (!logado) { atual = null; abrir(false); return }
    atual = estado.sino ?? atual
    const n = atual?.naoLidas ?? 0
    const c = $('contadorSino')
    c.textContent = n > 9 ? '9+' : String(n)
    c.classList.toggle('oculto', n === 0)
    $('botaoSino').setAttribute('aria-label', n ? `Notificações: ${n} não ${n === 1 ? 'lida' : 'lidas'}` : 'Notificações')
    $('botaoSino').classList.toggle('com-aviso', n > 0)
    desenharLista()
  }

  $('botaoSino').addEventListener('click', (e) => { e.stopPropagation(); abrir(!aberto()) })
  $('painelSino').addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => { if (aberto()) abrir(false) })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && aberto()) { abrir(false); $('botaoSino').focus() } })
  $('marcarTodasSino').addEventListener('click', () => void marcar([], true))
  $('verTodasSino').addEventListener('click', () => { abrir(false); void window.pav.abrirSite('/app/avisos') })
})()
