// Passo a passo do topo da tela: mostra em que ponto o usuário está e o que fazer agora.
/* global window, document */
;(function () {
  const novo = (tag, cls, texto) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texto != null) e.textContent = texto; return e }
  const erroDe = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

  function passos(s) {
    const g = s.guia ?? {}
    const cg = s.portais?.find((p) => p.id === 'comprasgov')
    // Portal em uso: o Compras.gov.br, ou o que estiver aberto no lugar dele.
    const uso = cg?.aberto ? cg : s.portais?.find((p) => p.aberto) ?? cg
    const outro = uso && uso !== cg
    return [
      { feito: g.conta, titulo: 'Conta conectada', texto: `Você entrou como ${s.conta?.org?.nome ?? ''}. O site LicitaForce recebe tudo o que acontecer.` },
      {
        feito: g.portalLogado, titulo: 'Entre no portal',
        texto: outro ? `Faça o login na janela do ${uso.nome} (senha e captcha são sempre seus).` : g.portalAberto ? 'Faça o login na janela do Compras.gov.br e escolha a empresa (senha e captcha são sempre seus). Depois a janela do portal some sozinha e este passo fica verde.' : 'Abra o Compras.gov.br numa janela do programa e faça o login como fornecedor.',
        acoes: g.portalAberto ? [{ rotulo: 'Mostrar a janela do portal', fn: () => window.pav.abrirPortal(uso?.id ?? 'comprasgov', 'producao') }]
          : [{ rotulo: 'Abrir Compras.gov.br', fn: () => window.pav.abrirPortal('comprasgov', 'producao') }, { rotulo: 'Treinamento', secundario: true, fn: () => window.pav.abrirPortal('comprasgov', 'treinamento') }, { rotulo: 'Ver demonstração', secundario: true, fn: () => window.pav.demo(true) }],
      },
      {
        feito: g.salaAberta, titulo: 'Abra a sala de disputa',
        texto: outro ? `Na janela do ${uso.nome}, entre na sala de disputa do seu pregão e deixe a janela aberta: os itens aparecem na máquina de lances.` : s.propostas?.vistoEm ? 'A janela do portal saiu da frente e as suas propostas estão em "Minhas propostas", logo abaixo. No horário da sessão, clique em "Abrir sala" na compra: os itens entram na máquina de lances sem você ver o portal.' : 'Depois do login e da escolha da empresa, a janela do portal sai da frente e as suas propostas aparecem em "Minhas propostas". Se a lista não aparecer, clique em "Ir para as minhas compras". Sem disputa agora? Veja a demonstração.',
        acoes: [...(cg?.aberto ? [{ rotulo: 'Ir para as minhas compras', fn: () => window.pav.irParaDisputas('comprasgov') }] : []), { rotulo: s.demo ? 'Demonstração aberta abaixo' : 'Ver demonstração', secundario: !!cg?.aberto, fn: () => window.pav.demo(true) }],
      },
      {
        feito: g.maquinaLigada, titulo: 'Configure e ligue',
        texto: s.simulacao !== false
          ? 'Em cada item, defina o lance mínimo e o desconto e clique em Ligar. O modo simulação está ligado: a máquina mostra o lance que daria, sem enviar.'
          : 'Em cada item, defina o lance mínimo e o desconto e clique em Ligar. A máquina reage automaticamente às ofertas, no menor intervalo permitido pelo portal, até o seu mínimo.',
      },
    ]
  }

  window.desenharGuia = function (s) {
    const area = document.getElementById('guia')
    if (!area) return
    const lista = passos(s)
    const atual = lista.findIndex((p) => !p.feito)
    area.replaceChildren(...lista.map((p, i) => {
      const c = novo('div', 'passo' + (p.feito ? ' feito' : i === atual ? ' atual' : ''))
      const n = novo('span', 'numero', p.feito ? '✓' : String(i + 1))
      const corpo = novo('div')
      corpo.append(novo('strong', null, p.titulo))
      if (i === atual || (!p.feito && i < atual + 1)) corpo.append(novo('p', 'mudo', p.texto))
      if (i === atual && p.acoes?.length) {
        const acoes = novo('div', 'acoes')
        for (const a of p.acoes) {
          const b = novo('button', a.secundario ? 'secundario' : '', a.rotulo)
          b.addEventListener('click', async () => { try { await a.fn() } catch (e) { window.alert(erroDe(e)) } })
          acoes.append(b)
        }
        corpo.append(acoes)
      }
      c.append(n, corpo)
      return c
    }))
  }
})()
