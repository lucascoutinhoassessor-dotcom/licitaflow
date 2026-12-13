// Sino do Pregão ao Vivo: os avisos do vigia dos pregões (Sentinela), os mesmos do sino do site.
// São as linhas de public.notificacoes com tipo 'sentinela' do próprio usuário: mensagens do chat e do quadro
// informativo e as mudanças na tríade de vigia (qual computador vigia, celular assumiu, ninguém vigiando).
// Marcar como lido usa a mesma função do site (central_notificacoes_ler): lido num lugar fica lido no outro.
const LIMITE_LISTA = 30
const LOTE_LEITURA = 100

/** Só rotas do aplicativo do site (/app...), sem barra invertida nem caracteres de controle. */
function destinoNotificacao(link) {
  if (typeof link !== 'string' || !/^\/app(?:\/|\?|#|$)/.test(link) || link.includes('\\') || [...link].some((c) => c.charCodeAt(0) <= 32)) return null
  try {
    const u = new URL(link, 'https://notificacoes.invalid')
    return u.origin === 'https://notificacoes.invalid' ? u.pathname + u.search + u.hash : null
  } catch { return null }
}

function normalizar(linha) {
  return {
    id: String(linha.id),
    titulo: String(linha.titulo ?? '').slice(0, 300),
    texto: String(linha.mensagem ?? '').slice(0, 2000),
    data: linha.created_at ?? null,
    link: destinoNotificacao(linha.link),
    lida: linha.lida_em != null,
  }
}

/**
 * sb: cliente do Supabase com o login do usuário; conta(): { orgId, userId } da conta aberta, ou null.
 * aoMudar(estado): chamado quando a lista ou o número de não lidas muda.
 */
function criarSino({ sb, conta, aoMudar }) {
  let estado = { naoLidas: 0, itens: [], erro: '', atualizadoEm: null }
  let chaveConta = null
  let pendente = null

  const chaveDe = (c) => (c?.orgId && c?.userId ? `${c.orgId}:${c.userId}` : null)

  // A hora da consulta não conta como mudança: a tela só é redesenhada quando a lista ou o número mudam.
  const assinatura = (e) => JSON.stringify([e.naoLidas, e.itens, e.erro, e.atualizadoEm === null])
  function publicar(novo) {
    const antes = assinatura(estado)
    estado = novo
    if (assinatura(estado) !== antes) aoMudar?.(estado)
  }

  function limpar() {
    chaveConta = null
    publicar({ naoLidas: 0, itens: [], erro: '', atualizadoEm: null })
  }

  async function consultar(c) {
    const lista = sb.from('notificacoes').select('id, titulo, mensagem, link, created_at, lida_em')
      .eq('org_id', c.orgId).eq('user_id', c.userId).eq('tipo', 'sentinela')
      .order('created_at', { ascending: false }).limit(LIMITE_LISTA)
    const contagem = sb.from('notificacoes').select('id', { count: 'exact', head: true })
      .eq('org_id', c.orgId).eq('user_id', c.userId).eq('tipo', 'sentinela').is('lida_em', null)
    const [l, n] = await Promise.all([lista, contagem])
    if (l.error) throw l.error
    if (n.error) throw n.error
    return { itens: (l.data ?? []).map(normalizar), naoLidas: n.count ?? 0 }
  }

  /** Relê a lista. Duas chamadas ao mesmo tempo viram uma só. Nunca lança erro. */
  function atualizar() {
    if (pendente) return pendente
    pendente = (async () => {
      const c = conta()
      const chave = chaveDe(c)
      if (!chave) { limpar(); return estado }
      if (chave !== chaveConta) { chaveConta = chave; publicar({ naoLidas: 0, itens: [], erro: '', atualizadoEm: null }) }
      try {
        const r = await consultar(c)
        if (chaveDe(conta()) !== chave) return estado // trocou de conta no meio
        publicar({ ...r, erro: '', atualizadoEm: new Date().toISOString() })
      } catch (e) {
        if (chaveDe(conta()) === chave) publicar({ ...estado, erro: 'Não foi possível consultar as notificações.' })
      }
      return estado
    })().finally(() => { pendente = null })
    return pendente
  }

  /** Marca como lidas (ids) ou todas as não lidas do vigia; depois relê. Lança erro para a tela mostrar. */
  async function marcar(ids, todas = false) {
    const c = conta()
    if (!chaveDe(c)) throw new Error('Entre com a sua conta do LicitaForce.')
    let alvo = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)) : []
    if (todas) {
      // "Marcar todas" do app vale só para os avisos do vigia: os outros avisos continuam no sino do site.
      const { data, error } = await sb.from('notificacoes').select('id')
        .eq('org_id', c.orgId).eq('user_id', c.userId).eq('tipo', 'sentinela').is('lida_em', null).limit(1000)
      if (error) throw error
      alvo = (data ?? []).map((x) => String(x.id))
    }
    alvo = [...new Set(alvo)]
    for (let i = 0; i < alvo.length; i += LOTE_LEITURA) {
      const itens = alvo.slice(i, i + LOTE_LEITURA).map((id) => ({ tipo: 'mensagem', id }))
      const { error } = await sb.rpc('central_notificacoes_ler', { p_org: c.orgId, p_itens: itens, p_todas: false })
      if (error) throw error
    }
    if (alvo.length) {
      // A tela já mostra lido sem esperar a nova consulta.
      const lidas = new Set(alvo)
      publicar({ ...estado, naoLidas: Math.max(0, estado.naoLidas - estado.itens.filter((x) => !x.lida && lidas.has(x.id)).length),
        itens: estado.itens.map((x) => (lidas.has(x.id) ? { ...x, lida: true } : x)) })
    }
    // Uma consulta que já estava em andamento pode ter lido antes da marcação: espera e lê de novo.
    if (pendente) await pendente
    await atualizar()
    return alvo.length
  }

  return { get estado() { return estado }, atualizar, marcar, limpar }
}

module.exports = { criarSino, destinoNotificacao }
