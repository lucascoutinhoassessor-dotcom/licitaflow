// Conversa com o LicitaForce (Supabase) com o login do próprio usuário: as regras de acesso (RLS) são as
// mesmas do site. A sessão do LicitaForce fica guardada com a criptografia do Windows (safeStorage).
// Nada do portal (senha, cookies, token) passa por aqui.
const fs = require('node:fs')
const path = require('node:path')
const { createClient } = require('@supabase/supabase-js')
const { criarFilaRegistros } = require('./registros.cjs')
const { criarConfirmacoesVigia } = require('./confirmacoesVigia.cjs')
const { criarLiberacaoPortais, CONFIRMACAO_PORTAIS } = require('./liberacaoPortais.cjs')

function armazenamento(arquivo, safeStorage) {
  let cache = {}
  try {
    const bruto = fs.readFileSync(arquivo)
    cache = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(bruto) : bruto.toString('utf8'))
  } catch { cache = {} }
  const salvar = () => {
    const texto = JSON.stringify(cache)
    fs.mkdirSync(path.dirname(arquivo), { recursive: true })
    fs.writeFileSync(arquivo, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(texto) : texto)
  }
  return {
    getItem: (k) => cache[k] ?? null,
    setItem: (k, v) => { cache[k] = v; salvar() },
    removeItem: (k) => { delete cache[k]; salvar() },
  }
}

function criarNuvem({ config, arquivoSessao, safeStorage, nomeComputador, versao }) {
  const sb = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { storage: armazenamento(arquivoSessao, safeStorage), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  })
  let org = null
  let titularPortais = null
  const liberacaoPortais = criarLiberacaoPortais({
    conta: () => titularPortais,
    ler: async (orgId) => {
      const { data, error } = await sb.rpc('modulos_da_org', { p_org: orgId }).abortSignal(AbortSignal.timeout(10_000))
      if (error) throw error
      return data
    },
  })
  async function atualizarPortais(forcar = false) {
    try { return await liberacaoPortais.atualizar({ forcar }) } catch { return false }
  }
  function checarPortal(portal) {
    const estado = liberacaoPortais.estado(portal)
    if (estado !== 'liberado') throw new Error(estado === 'indisponivel' ? CONFIRMACAO_PORTAIS : 'Este portal não está liberado para a sua conta.')
  }
  let computadorId = null
  let usuarioId = null
  let empresas = []
  const sessoes = new Map() // `${portal}:${chave}` → linha de pav_sessoes
  let fila = []
  let enviando = false
  const lidasVigia = criarConfirmacoesVigia()
  // Registro da conta (pav_registros): fica no disco até subir, para não perder nada num travamento ou sem internet.
  const arqRegistros = path.join(path.dirname(arquivoSessao), 'registros-pendentes.json')
  const registros = criarFilaRegistros(arqRegistros)
  const identidade = () => ({ org_id: org?.id, user_id: usuarioId, computador_id: computadorId })
  let enviandoRegistros = false
  let erroRegistros = null
  let seqRegistro = 0

  const erroAmigavel = (e) => {
    const m = e?.message ?? String(e)
    if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.'
    if (/Email not confirmed/i.test(m)) return 'Confirme seu e-mail antes de entrar.'
    if (/fetch failed|network|ENOTFOUND|ECONN/i.test(m)) return 'Sem conexão com a internet.'
    return m
  }

  async function usuario() {
    const { data } = await sb.auth.getSession()
    return data.session?.user ?? null
  }

  async function entrar(email, senha) {
    const { error } = await sb.auth.signInWithPassword({ email, password: senha })
    if (error) throw new Error(erroAmigavel(error))
    return prepararConta()
  }

  async function sair() {
    lidasVigia.limpar()
    await sb.auth.signOut().catch(() => {})
    titularPortais = null; liberacaoPortais.limpar()
    org = null; usuarioId = null; computadorId = null; sessoes.clear(); fila = []; empresas = []
  }

  /** Organizações do usuário; usa a escolhida antes ou a primeira. */
  async function prepararConta(orgEscolhida) {
    const u = await usuario()
    if (!u) return null
    const { data, error } = await sb.from('memberships').select('org_id, papel, organizations(nome)').eq('user_id', u.id)
    if (error) throw new Error(erroAmigavel(error))
    const orgs = (data ?? []).map((m) => ({ id: m.org_id, nome: m.organizations?.nome ?? 'Organização', papel: m.papel }))
    if (!orgs.length) throw new Error('Sua conta ainda não tem organização. Termine o cadastro no site.')
    const proxima = orgs.find((o) => o.id === orgEscolhida) ?? orgs[0]
    if (org?.id !== proxima.id || usuarioId !== u.id) {
      computadorId = null; sessoes.clear(); fila = []; lidasVigia.limpar()
      titularPortais = { orgId: proxima.id, userId: u.id }; liberacaoPortais.limpar()
    }
    org = proxima; usuarioId = u.id
    const emp = await sb.from('empresas').select('cnpj, razao_social, nome_fantasia').eq('org_id', org.id)
    empresas = emp.data ?? []
    await atualizarPortais()
    await sinalDeVida()
    await carregarSessoes()
    return { email: u.email, org, orgs }
  }

  /** Registra o computador e renova o sinal de vida (o site mostra "computador conectado"). */
  async function sinalDeVida(estado) {
    const conta = contaVigia()
    const orgId = org?.id
    if (!conta || !orgId) return
    const vigente = () => conta === contaVigia()
    const u = await usuario()
    if (!u || u.id !== usuarioId || !vigente()) return
    const { data, error } = await sb.from('pav_computadores')
      .upsert({ org_id: orgId, user_id: u.id, nome: nomeComputador, versao, sinal_em: new Date().toISOString(), ...(estado ? { estado } : {}) }, { onConflict: 'org_id,user_id,nome' })
      .select('id').single()
    if (error) throw new Error(erroAmigavel(error))
    if (!vigente()) return
    computadorId = data.id
    const liberadas = [...sessoes.values()].filter((s) => liberacaoPortais.estado(s.portal) === 'liberado')
    const salas = liberadas.filter((s) => s.situacao === 'acompanhando').map((s) => s.id)
    if (salas.length) {
      // Não renova uma sessão que deixou de ser sala depois de montar a lista.
      await sb.from('pav_sessoes').update({ sinal_em: new Date().toISOString() })
        .eq('org_id', orgId).eq('situacao', 'acompanhando').in('id', salas).abortSignal(AbortSignal.timeout(10_000))
    }
    if (!vigente()) return
    const candidatos = new Map(liberadas.filter((s) => s.situacao === 'vigia').map((s) => [s.id, s.portal]))
    await lidasVigia.enviar({
      vigente,
      permitido: (id) => candidatos.has(id) && liberacaoPortais.estado(candidatos.get(id)) === 'liberado',
      gravar: async (id, instante) => {
        const { data: linhas, error: falha } = await sb.from('pav_sessoes').update({ sinal_em: instante })
          .eq('org_id', orgId).eq('id', id).eq('situacao', 'vigia').lt('sinal_em', instante)
          .select('id').abortSignal(AbortSignal.timeout(10_000))
        if (falha) throw new Error(erroAmigavel(falha))
        if (!Array.isArray(linhas) || linhas.length > 1 || (linhas[0] && linhas[0].id !== id)) {
          throw new Error('O LicitaForce não confirmou o sinal de leitura do Vigia.')
        }
        // Zero linhas: não alterou nada (sala assumiu, pausou, ou já existe sinal igual/mais novo).
        return linhas.length === 1
      },
    })
  }

  /**
   * Itens que o cliente marcou no LicitaForce, por compra do Compras.gov.br ({ chave: [números] }).
   * Renovado a cada 2 minutos: a escolha feita no site chega ao vigia sem reiniciar o programa.
   */
  let itensCache = { em: 0, org: null, mapa: {} }
  async function itensMonitorados() {
    if (!org) return {}
    if (itensCache.org === org.id && Date.now() - itensCache.em < 120_000) return itensCache.mapa
    const orgId = org.id
    const { data, error } = await sb.from('pav_sessoes').select('chave, itens_monitorados')
      .eq('org_id', orgId).eq('portal', 'comprasgov').in('situacao', ['acompanhando', 'vigia']).not('itens_monitorados', 'is', null)
    if (error) return itensCache.org === orgId ? itensCache.mapa : {}
    const mapa = {}
    for (const s of data ?? []) if (Array.isArray(s.itens_monitorados) && s.itens_monitorados.length) mapa[s.chave] = s.itens_monitorados
    itensCache = { em: Date.now(), org: orgId, mapa }
    return mapa
  }

  async function carregarSessoes() {
    if (!org) return []
    const { data } = await sb.from('pav_sessoes').select('*, processos(objeto, numero)').eq('org_id', org.id)
      .neq('situacao', 'encerrada').order('created_at', { ascending: false }).limit(50)
    sessoes.clear()
    for (const s of data ?? []) sessoes.set(`${s.portal}:${s.chave}`, s)
    return [...sessoes.values()]
  }

  /** Começa (ou retoma) o acompanhamento de um pregão. Respeita o módulo e o limite do plano no banco. */
  async function garantirSessao(portal, chave, titulo) {
    checarPortal(portal)
    const k = `${portal}:${chave}`
    const atual = sessoes.get(k)
    // Sessão só do vigia do chat vira acompanhamento de sala quando o usuário abre a sala.
    if (atual && atual.situacao !== 'encerrada' && atual.situacao !== 'vigia') return atual
    const { data, error } = await sb.from('pav_sessoes')
      .upsert({ org_id: org.id, portal, chave, titulo, computador_id: computadorId, situacao: 'acompanhando', sinal_em: new Date().toISOString() }, { onConflict: 'org_id,portal,chave' })
      .select('*, processos(objeto, numero)').single()
    if (error) throw new Error(erroAmigavel(error))
    sessoes.set(k, data)
    return data
  }

  /**
   * Sessão do vigia do chat (não conta no limite de salas do plano e não liga a máquina de lances).
   * Respeita a decisão do usuário: sessão pausada ou encerrada no site não volta a ser lida.
   */
  const contaVigia = () => org?.id && usuarioId ? `${org.id}:${usuarioId}` : null

  async function garantirVigia(portal, chave, titulo, conta) {
    checarPortal(portal)
    if (!conta || conta !== contaVigia()) throw new Error('Conta alterada durante a leitura.')
    const orgId = org.id
    const k = `${portal}:${chave}`
    const atual = sessoes.get(k)
    if (atual) return atual.situacao === 'acompanhando' || atual.situacao === 'vigia' ? atual : null
    const { error } = await sb.from('pav_sessoes')
      .upsert({ org_id: orgId, portal, chave, titulo, computador_id: computadorId, situacao: 'vigia', sinal_em: new Date().toISOString() }, { onConflict: 'org_id,portal,chave', ignoreDuplicates: true })
    if (error) throw new Error(erroAmigavel(error))
    if (conta !== contaVigia()) throw new Error('Conta alterada durante a leitura.')
    const { data, error: e2 } = await sb.from('pav_sessoes').select('*, processos(objeto, numero)').eq('org_id', orgId).eq('portal', portal).eq('chave', chave).maybeSingle()
    if (conta !== contaVigia()) throw new Error('Conta alterada durante a leitura.')
    if (e2) throw new Error(erroAmigavel(e2))
    if (!data) return null
    sessoes.set(k, data)
    return data.situacao === 'acompanhando' || data.situacao === 'vigia' ? data : null
  }

  /** Vigia só confirma a leitura depois do Supabase. Repetir o mesmo fingerprint não duplica avisos. */
  async function confirmarEventosVigia(conta, sessao, eventos) {
    if (!conta || conta !== contaVigia() || sessao.org_id !== org.id) throw new Error('Conta alterada durante a leitura.')
    checarPortal(sessao.portal)
    const orgId = org.id
    if (eventos.length) {
      const u = await usuario()
      if (!u || conta !== `${orgId}:${u.id}` || conta !== contaVigia()) throw new Error('Conta alterada durante a leitura.')
    }
    for (let i = 0; i < eventos.length; i += 100) {
      if (conta !== contaVigia()) throw new Error('Conta alterada durante a leitura.')
      checarPortal(sessao.portal)
      const lote = eventos.slice(i, i + 100).map(e => ({ ...e, sessao_id: sessao.id, org_id: orgId }))
      const { error } = await sb.from('pav_eventos').upsert(lote, { onConflict: 'sessao_id,impressao', ignoreDuplicates: true })
      if (error) throw new Error(erroAmigavel(error))
    }
    if (conta !== contaVigia()) throw new Error('Conta alterada durante a leitura.')
  }

  async function mudarSituacao(sessaoId, situacao) {
    if (situacao === 'acompanhando') checarPortal([...sessoes.values()].find(s => s.id === sessaoId)?.portal)
    const { data, error } = await sb.from('pav_sessoes').update({ situacao }).eq('id', sessaoId).select('*, processos(objeto, numero)').single()
    if (error) throw new Error(erroAmigavel(error))
    sessoes.set(`${data.portal}:${data.chave}`, data)
    return data
  }

  /** Eventos vão numa fila e saem em lotes; o banco ignora os repetidos pela impressão. */
  function enfileirar(sessaoId, eventos) {
    for (const e of eventos) fila.push({ sessao_id: sessaoId, org_id: org.id, ...e })
    if (fila.length > 2000) fila = fila.slice(-2000)
  }

  async function enviarFila() {
    if (enviando || !fila.length || !org) return 0
    const permitidas = new Set([...sessoes.values()].filter(s => liberacaoPortais.estado(s.portal) === 'liberado').map(s => s.id))
    const lote = fila.filter(e => permitidas.has(e.sessao_id)).slice(0, 100)
    if (!lote.length) return 0
    enviando = true
    try {
      const { error } = await sb.from('pav_eventos').upsert(lote, { onConflict: 'sessao_id,impressao', ignoreDuplicates: true })
      if (error) throw error
      const confirmados = new Set(lote)
      fila = fila.filter(e => !confirmados.has(e))
      return lote.length
    } finally { enviando = false }
  }

  /**
   * Guarda um registro para o master: { tipo, nivel: 'info'|'lento'|'erro', texto, portal?, chave?, item?, duracaoMs?, dados? }.
   * Nunca lança erro: o registro não pode atrapalhar a disputa.
   */
  function registrarConta(r) {
    try {
      const quando = new Date().toISOString()
      const linha = {
        nivel: ['info', 'lento', 'erro'].includes(r.nivel) ? r.nivel : 'info',
        tipo: String(r.tipo || 'aviso').toLowerCase().replace(/[^a-z_]/g, '_').slice(0, 30).padEnd(2, '_'),
        texto: String(r.texto ?? '').slice(0, 1000) || '-',
        portal: r.portal ? String(r.portal).slice(0, 20) : null,
        chave: r.chave ? String(r.chave).slice(0, 60) : null,
        item: r.item != null ? String(r.item).slice(0, 10) : null,
        duracao_ms: Number.isFinite(r.duracaoMs) ? Math.max(0, Math.min(Math.round(r.duracaoMs), 86_400_000)) : null,
        dados: r.dados && typeof r.dados === 'object' ? r.dados : {},
        versao: String(versao ?? '').slice(0, 20) || null,
        quando,
        impressao: require('node:crypto').createHash('sha1').update(`${nomeComputador}|${quando}|${++seqRegistro}|${Math.random()}`).digest('hex'),
      }
      if (Buffer.byteLength(JSON.stringify(linha.dados), 'utf8') > 3000) linha.dados = { resumo: JSON.stringify(linha.dados).slice(0, 600) }
      registros.adicionar(linha, identidade())
    } catch (e) { erroRegistros = String(e?.message ?? e).slice(0, 300) }
  }

  /** Sobe os registros em lotes; o banco ignora os repetidos pela impressão. */
  async function enviarRegistros() {
    if (enviandoRegistros || !org) return 0
    enviandoRegistros = true
    try {
      const conta = identidade(), u = await usuario()
      if (!u || u.id !== conta.user_id || org?.id !== conta.org_id) return 0
      const lote = registros.lote(conta)
      if (!lote.length) return 0
      const { error } = await sb.rpc('pav_registrar', { p_org: conta.org_id, p_registros: lote })
      if (error) throw error
      registros.confirmar(lote)
      erroRegistros = null
      return lote.length
    } catch (e) { erroRegistros = erroAmigavel(e).slice(0, 300); throw e } finally { enviandoRegistros = false }
  }

  /** Ajuste fino (reação e intervalo entre lances) definido pelo master para esta conta. */
  async function ajustes() {
    if (!org) return null
    const { data, error } = await sb.rpc('pav_meus_ajustes', { p_org: org.id })
    if (error) throw new Error(erroAmigavel(error))
    return data
  }

  /**
   * Próximo pedido de concorrentes da empresa (propostas_pedidos). Também retoma pedidos presos em
   * "coletando" há mais de 10 minutos (programa fechado no meio da coleta).
   */
  async function proximoPedidoPropostas() {
    if (!org) return null
    const preso = new Date(Date.now() - 10 * 60_000).toISOString()
    const { data, error } = await sb.from('propostas_pedidos').select('id, id_compra, itens, situacao, atualizado_em')
      .eq('org_id', org.id).or(`situacao.eq.pendente,and(situacao.eq.coletando,atualizado_em.lt.${preso})`)
      .order('atualizado_em', { ascending: true }).limit(1)
    if (error) throw new Error(erroAmigavel(error))
    const pedido = data?.[0]
    if (!pedido) return null
    // Reserva o pedido: só segue se ninguém mudou a linha desde a leitura (outro computador da empresa).
    const { data: reservado, error: e2 } = await sb.from('propostas_pedidos')
      .update({ situacao: 'coletando', computador_id: computadorId, erro: null, atualizado_em: new Date().toISOString() })
      .eq('id', pedido.id).eq('atualizado_em', pedido.atualizado_em).select('id').maybeSingle()
    if (e2) throw new Error(erroAmigavel(e2))
    return reservado ? pedido : null
  }

  async function concluirPedidoPropostas(id, { itensColetados = null, erro = null }) {
    const { error } = await sb.from('propostas_pedidos')
      .update({ situacao: erro ? 'erro' : 'concluido', itens_coletados: itensColetados, erro: erro ? String(erro).slice(0, 400) : null, atualizado_em: new Date().toISOString() })
      .eq('id', id)
    if (error) throw new Error(erroAmigavel(error))
  }

  /** Token do LicitaForce para as rotas do site (/api), renovado pelo próprio cliente do Supabase. */
  async function tokenAcesso() {
    const { data } = await sb.auth.getSession()
    return data.session?.access_token ?? null
  }

  return {
    proximoPedidoPropostas, concluirPedidoPropostas, tokenAcesso,
    // Sino do app (sino.cjs): o mesmo cliente e a conta aberta agora.
    cliente: sb, contaAberta: () => (org?.id && usuarioId ? { orgId: org.id, userId: usuarioId } : null),
    registrarConta, enviarRegistros, ajustes, registrosPendentes: () => registros.tamanho(identidade()),
    saudeRegistros: () => ({ pendentes: registros.tamanho(identidade()), erro: erroRegistros }),
    atualizarPortais, checarPortal, estadoPortal: liberacaoPortais.estado,
    entrar, sair, prepararConta, sinalDeVida, carregarSessoes, itensMonitorados, garantirSessao, garantirVigia, mudarSituacao, enfileirar, enviarFila, contaVigia, confirmarEventosVigia,
    marcarLidaVigia: (id, lidaEm) => lidasVigia.marcar(id, lidaEm),
    usuario, get org() { return org }, get empresas() { return empresas }, get sessoes() { return [...sessoes.values()] },
    sessaoPorChave: (portal, chave) => sessoes.get(`${portal}:${chave}`), pendentes: () => fila.length, erroAmigavel,
  }
}

module.exports = { criarNuvem }
