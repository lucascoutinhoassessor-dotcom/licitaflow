// Saúde do sistema (somente servidor): descobre o que falta no banco de produção e nas configurações, e corrige
// sozinho o que for seguro, com a chave de acesso do Supabase que o master informa no painel.
//
// Banco: compara as migrações do repositório com o banco. Com a chave de acesso (API de gestão do Supabase) a
// conferência é completa (tabelas, colunas, funções, índices, gatilhos, políticas e restrições) e a correção aplica
// as migrações pendentes em ordem, cada uma numa transação. Sem a chave, a OpenAPI do PostgREST mostra só tabelas e
// colunas do esquema public, e nada é aplicado.
import { cifrar, decifrar } from './asaas.js'
import { analisarMigracoes, avaliarMigracoes, lerMigracoes, planoDeCorrecao, presentesPelaOpenApi, sqlDaMigracao, sqlEmTransacao, sqlObjetosPresentes } from './migracoes.js'

export const MIGRACAO_SAUDE = '20261208090000_saude_plataforma.sql'
const API_GESTAO = 'https://api.supabase.com/v1'
const FORMATO_CHAVE = /^sbp_[A-Za-z0-9_-]{20,120}$/
/** Verificação guardada vale por este tempo antes de o painel pedir outra. */
export const VALIDADE_VERIFICACAO_MS = 30 * 60_000
/** Intervalo mínimo entre correções disparadas por usuários (falta encontrada no app). */
export const INTERVALO_CORRECAO_MS = 5 * 60_000

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })

let manifestoCache = null
export function manifesto() {
  manifestoCache ??= analisarMigracoes(lerMigracoes())
  return manifestoCache
}

/** Referência do projeto: SUPABASE_PROJECT_REF ou o subdomínio de <ref>.supabase.co. */
export function refDoProjeto(env) {
  if (/^[a-z0-9]{20}$/.test(env.SUPABASE_PROJECT_REF ?? '')) return env.SUPABASE_PROJECT_REF
  const m = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)
  return m?.[1] ?? null
}

/** Cliente da API de gestão do Supabase (roda SQL como dono do banco). */
export function criarGestao({ token, ref, fetcher = fetch }) {
  async function chamar(caminho, init = {}) {
    const r = await fetcher(`${API_GESTAO}/projects/${ref}${caminho}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(init.prazo ?? 25_000),
    })
    const corpo = await r.json().catch(() => null)
    if (!r.ok) {
      const msg = corpo?.message || corpo?.error || corpo?.msg || `HTTP ${r.status}`
      throw erro(r.status === 401 || r.status === 403 ? 403 : 502, r.status === 401 || r.status === 403 ? 'A chave de acesso do Supabase foi recusada (confira se é do dono do projeto e se não expirou).' : String(msg).slice(0, 600))
    }
    return corpo
  }
  return {
    projeto: () => chamar(''),
    sql: (query, prazo) => chamar('/database/query', { method: 'POST', body: JSON.stringify({ query }), prazo }),
  }
}

/** Linha de configuração (null se a migração de saúde ainda não foi aplicada). */
export async function lerConfig(rest) {
  try {
    const [linha] = await rest('/rest/v1/plataforma_saude?id=eq.true&select=*')
    return linha ?? { id: true, autocorrecao: false, faltas: [] }
  } catch (e) {
    if (e.status === 404 || /plataforma_saude|PGRST205|42P01/.test(`${e.message} ${e.codigo ?? ''}`)) return null
    throw e
  }
}

/** Chave efetiva: a salva no painel (cifrada) ou SUPABASE_ACCESS_TOKEN na Vercel. */
export function chaveEfetiva(config, env) {
  if (config?.token_cifrado) {
    try { return { token: decifrar(config.token_cifrado, env), origem: 'painel', final: config.token_final } } catch { /* chave de cifra trocada: cai para a variável */ }
  }
  if (FORMATO_CHAVE.test(env.SUPABASE_ACCESS_TOKEN ?? '')) return { token: env.SUPABASE_ACCESS_TOKEN, origem: 'vercel', final: env.SUPABASE_ACCESS_TOKEN.slice(-4) }
  return null
}

export function configPublica(config, env) {
  const c = chaveEfetiva(config, env)
  return {
    tabela: !!config,
    chave: c ? { origem: c.origem, final: c.final } : null,
    autocorrecao: !!config?.autocorrecao,
    ref: refDoProjeto(env),
    verificado_em: config?.verificado_em ?? null,
    corrigido_em: config?.corrigido_em ?? null,
    correcao: config?.correcao ?? null,
    faltas: Array.isArray(config?.faltas) ? config.faltas : [],
  }
}

const item = (id, area, titulo, estado, detalhe, correcao, link) => ({ id, area, titulo, estado, detalhe, correcao, link })

/** Configurações que fazem funções do app pararem quando faltam. Cada consulta falha sozinha, sem derrubar as outras. */
export async function verificarConfiguracoes({ env, rest, temChave }) {
  const ler = (caminho) => rest(caminho).catch((e) => ({ erro: e }))
  const [smtp, asaas, agentes, assistente, vapid] = await Promise.all([
    ler('/rest/v1/plataforma_email?id=eq.smtp&select=ativo,host,testado_em'),
    ler('/rest/v1/plataforma_gateways?id=eq.asaas&select=ativo,ambiente,api_key_cifrada'),
    ler('/rest/v1/ia_chaves_agentes?ativa=is.true&select=provedor'),
    ler('/rest/v1/ia_chaves_plataforma?ativa=is.true&select=provedor'),
    ler('/rest/v1/push_vapid?select=id'),
  ])
  const linha = (r) => (Array.isArray(r) ? r[0] : null)
  const tabelaFalta = (r, nome) => item(`tabela-${nome}`, 'Banco', `Tabela ${nome}`, 'falha', `Não foi possível ler ${nome}: ${r.erro.message}`, 'Veja "Banco de dados" abaixo: a migração que cria esta tabela aparece como pendente.', '/master/saude')
  const lista = []

  if (smtp?.erro) lista.push(tabelaFalta(smtp, 'plataforma_email'))
  else {
    const s = linha(smtp)
    lista.push(s?.ativo && s.host
      ? item('smtp', 'E-mail', 'Envio de e-mails (SMTP)', 'ok', `Ativo em ${s.host}${s.testado_em ? '' : ' (ainda não testado)'}.`, null, '/master/notificacoes')
      : item('smtp', 'E-mail', 'Envio de e-mails (SMTP)', 'falha', 'Sem SMTP ativo: e-mails do Radar, lembretes, liberação de conta e redefinição de senha não saem.', 'Cadastre e ative o SMTP em Notificações e lembretes.', '/master/notificacoes'))
  }

  if (asaas?.erro) lista.push(tabelaFalta(asaas, 'plataforma_gateways'))
  else {
    const a = linha(asaas)
    lista.push(!a?.api_key_cifrada
      ? item('asaas', 'Cobrança', 'Asaas (assinaturas)', 'atencao', 'Sem chave do Asaas: clientes não conseguem assinar pelo app.', 'Cadastre a chave em Asaas e integrações.', '/master/integracoes')
      : !a.ativo
        ? item('asaas', 'Cobrança', 'Asaas (assinaturas)', 'atencao', 'Chave cadastrada, mas as cobranças estão desativadas.', 'Teste a conexão e clique em "Ativar cobranças".', '/master/integracoes')
        : item('asaas', 'Cobrança', 'Asaas (assinaturas)', a.ambiente === 'production' ? 'ok' : 'atencao', a.ambiente === 'production' ? 'Ativo em produção.' : 'Ativo no sandbox: pagamentos reais não liberam acesso.', a.ambiente === 'production' ? null : 'Troque para produção quando terminar os testes.', '/master/integracoes'))
  }

  if (agentes?.erro) lista.push(tabelaFalta(agentes, 'ia_chaves_agentes'))
  else lista.push(agentes.length || env.ANTHROPIC_API_KEY
    ? item('ia-agentes', 'IA', 'IA dos agentes', 'ok', agentes.length ? `Conexão ativa: ${agentes.map((x) => x.provedor).join(', ')}.` : 'Usando ANTHROPIC_API_KEY da Vercel.', null, '/master/ias-agentes')
    : item('ia-agentes', 'IA', 'IA dos agentes', 'falha', 'Nenhuma IA ativa para os agentes: Leitor de edital, Jurídico, Cotador e Fornecedores respondem "IA não ativada" (exceto para quem usa a própria chave).', 'Cadastre e ative uma conexão em IA dos agentes.', '/master/ias-agentes'))

  if (assistente?.erro) lista.push(tabelaFalta(assistente, 'ia_chaves_plataforma'))
  else lista.push(assistente.length
    ? item('ia-assistente', 'IA', 'IA do assistente (robô)', 'ok', `Conexão ativa: ${assistente.map((x) => x.provedor).join(', ')}.`, null, '/master/ias')
    : item('ia-assistente', 'IA', 'IA do assistente (robô)', 'atencao', 'Sem conexão da plataforma: o robô só funciona para quem cadastrou a própria chave em Minha IA.', 'Ative uma conexão em Assistente e créditos.', '/master/ias'))

  if (!vapid?.erro) lista.push(vapid.length
    ? item('push', 'Notificações', 'Notificações push', 'ok', 'Chaves de envio criadas.', null, '/master/notificacoes')
    : item('push', 'Notificações', 'Notificações push', 'ok', 'As chaves de envio são criadas sozinhas no primeiro aparelho que ativar as notificações.', null, '/master/notificacoes'))

  lista.push(env.TURSO_DATABASE_URL && env.TURSO_AUTH_TOKEN
    ? item('turso', 'Busca', 'Base de editais (Turso)', 'ok', 'Configurada.', null, null)
    : item('turso', 'Busca', 'Base de editais (Turso)', 'falha', 'Sem TURSO_DATABASE_URL/TURSO_AUTH_TOKEN: a busca usa só a reserva do Postgres e o histórico de encerrados não funciona.', 'Cadastre as duas variáveis na Vercel e publique de novo.', null))

  lista.push(env.CREDENCIAIS_CHAVE
    ? item('cifra', 'Segurança', 'Chave de cifra das credenciais', 'ok', 'CREDENCIAIS_CHAVE configurada.', null, null)
    : item('cifra', 'Segurança', 'Chave de cifra das credenciais', 'atencao', 'As credenciais guardadas (Asaas, SMTP, IA) são cifradas com a service role. Se ela for trocada, será preciso recadastrá-las.', 'Crie CREDENCIAIS_CHAVE na Vercel (texto aleatório longo) e recadastre as credenciais.', null))

  lista.push(env.PORTAL_TRANSPARENCIA_CHAVE
    ? item('transparencia', 'Análises', 'Portal da Transparência', 'ok', 'Sanções (CEIS/CNEP) aparecem na análise de empresas.', null, null)
    : item('transparencia', 'Análises', 'Portal da Transparência', 'atencao', 'Sem PORTAL_TRANSPARENCIA_CHAVE: a análise de empresas não mostra sanções.', 'Peça a chave gratuita no Portal da Transparência e cadastre na Vercel.', null))

  lista.push(temChave
    ? item('autocorrecao', 'Saúde', 'Correção do banco pelo painel', 'ok', 'Chave de acesso do Supabase disponível: a conferência é completa e as migrações pendentes podem ser aplicadas.', null, '/master/saude')
    : item('autocorrecao', 'Saúde', 'Correção do banco pelo painel', 'atencao', 'Sem chave de acesso do Supabase: a conferência do banco é parcial (só tabelas e colunas) e nada é corrigido sozinho.', 'Cole uma chave de acesso do Supabase nesta página.', '/master/saude'))
  return lista
}

/** Diagnóstico completo (banco + configurações). */
export async function diagnosticar({ env, rest, gestao, fetcher = fetch }) {
  const man = manifesto()
  const todos = man.flatMap((m) => m.objetos)
  let modo, presentes, verificavel
  if (gestao) {
    const linhas = await gestao.sql(sqlObjetosPresentes(todos))
    presentes = new Set((Array.isArray(linhas) ? linhas : []).map((l) => l.k))
    modo = 'completo'
  } else {
    const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL
    const r = await fetcher(`${base}/rest/v1/`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, Accept: 'application/openapi+json' }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw erro(502, 'Não foi possível ler a estrutura do banco (OpenAPI do Supabase).')
    ;({ presentes, verificavel } = presentesPelaOpenApi(await r.json()))
    modo = 'parcial'
  }
  const avaliacao = avaliarMigracoes(man, presentes, verificavel)
  const plano = planoDeCorrecao(avaliacao)
  const configuracoes = await verificarConfiguracoes({ env, rest, temChave: !!gestao })
  const problemas = avaliacao.filter((m) => m.estado === 'pendente' || m.estado === 'parcial')
  return {
    modo,
    verificado_em: new Date().toISOString(),
    migracoes: {
      total: avaliacao.length,
      aplicadas: avaliacao.filter((m) => m.estado === 'aplicada').length,
      sem_verificacao: avaliacao.filter((m) => m.estado === 'sem_verificacao').length,
      problemas: problemas.map((m) => ({ ...m, faltando: m.faltando.slice(0, 12), mais: Math.max(0, m.faltando.length - 12) })),
    },
    plano,
    configuracoes,
    resumo: {
      falhas: problemas.length + configuracoes.filter((c) => c.estado === 'falha').length,
      atencao: configuracoes.filter((c) => c.estado === 'atencao').length,
    },
  }
}

/** Aplica as migrações do plano em ordem; para no primeiro erro ou quando o tempo da função acabar. */
export async function aplicarPlano({ gestao, arquivos, prazoMs = 40_000, ler = sqlDaMigracao }) {
  const inicio = Date.now()
  const resultados = []
  for (const arquivo of arquivos) {
    if (Date.now() - inicio > prazoMs) break
    const t = Date.now()
    try {
      await gestao.sql(sqlEmTransacao(ler(arquivo)), 55_000)
      resultados.push({ arquivo, ok: true, ms: Date.now() - t })
    } catch (e) {
      resultados.push({ arquivo, ok: false, erro: String(e.message).slice(0, 600), ms: Date.now() - t })
      break
    }
  }
  return { resultados, restantes: arquivos.length - resultados.filter((r) => r.ok).length }
}

/** Ordem de chamada do servidor: verifica, corrige (se pedido) e verifica de novo. */
export async function verificarECorrigir({ env, rest, gestao, corrigir, fetcher }) {
  let diagnostico = await diagnosticar({ env, rest, gestao, fetcher })
  let correcao = null
  if (corrigir && gestao && diagnostico.plano.aplicar.length) {
    correcao = { em: new Date().toISOString(), ...(await aplicarPlano({ gestao, arquivos: diagnostico.plano.aplicar })), bloqueio: diagnostico.plano.bloqueio }
    diagnostico = await diagnosticar({ env, rest, gestao, fetcher })
  }
  return { diagnostico, correcao }
}

/** Registra uma falta encontrada por um usuário (mantém as 30 últimas, uma por objeto a cada hora). */
export function registrarFalta(faltas, objeto, agora = Date.now()) {
  const lista = Array.isArray(faltas) ? faltas : []
  const recente = lista.find((f) => f.objeto === objeto && agora - Date.parse(f.em) < 3600_000)
  if (recente) return { faltas: lista.map((f) => (f === recente ? { ...f, vezes: (f.vezes ?? 1) + 1 } : f)), nova: false }
  return { faltas: [{ objeto, em: new Date(agora).toISOString(), vezes: 1 }, ...lista].slice(0, 30), nova: true }
}

/** Nome do objeto ausente tirado da mensagem de erro do Supabase (só letras, números e _ e .). */
export function objetoDaFalta(texto) {
  const m = String(texto ?? '').match(/(?:relation|table|function|column)\s+"?([a-z0-9_.]+)"?|'([a-z0-9_.]+)'/i)
  return (m?.[1] ?? m?.[2] ?? '').toLowerCase().slice(0, 120) || 'desconhecido'
}

/** Última verificação disparada por falta nesta instância (freio quando a tabela de saúde ainda não existe). */
let ultimaPorFalta = 0
export function _zerarFreio() { ultimaPorFalta = 0 }

const ACOES_MASTER = ['saude_verificar', 'saude_resumo', 'saude_corrigir', 'saude_salvar_chave', 'saude_remover_chave', 'saude_autocorrecao', 'saude_sql']
export const ACOES_SAUDE = [...ACOES_MASTER, 'saude_falta']

/**
 * Ações da saúde do sistema. ehMaster já vem conferido com o JWT de quem chamou.
 * rest(path, init) usa a chave de serviço e lança erro com .status e .codigo.
 */
export async function atenderSaude({ body, env, rest, eu, ehMaster, fetcher = fetch, auditar = async () => {} }) {
  const acao = String(body.acao ?? '')
  if (!ACOES_SAUDE.includes(acao)) throw erro(400, 'Ação inválida')
  if (acao !== 'saude_falta' && !ehMaster) throw erro(403, 'Acesso restrito ao master')
  const ref = refDoProjeto(env)
  let config = await lerConfig(rest)
  const salvar = async (dados) => {
    if (!config) return
    await rest('/rest/v1/plataforma_saude?id=eq.true', { method: 'PATCH', body: JSON.stringify({ ...dados, updated_at: new Date().toISOString() }) })
    config = { ...config, ...dados }
  }
  const gestaoAtual = () => {
    const c = chaveEfetiva(config, env)
    return c && ref ? criarGestao({ token: c.token, ref, fetcher }) : null
  }
  const registrarCorrecao = async (correcao, origem) => {
    if (!correcao) return
    const ok = correcao.resultados.filter((r) => r.ok).map((r) => r.arquivo)
    const falha = correcao.resultados.find((r) => !r.ok)
    await salvar({ correcao: { ...correcao, origem }, corrigido_em: correcao.em })
    if (ok.length || falha) {
      const texto = [ok.length ? `Aplicadas: ${ok.join(', ')}.` : '', falha ? `Falhou: ${falha.arquivo} — ${falha.erro}` : '', `Origem: ${origem}.`].filter(Boolean).join('\n')
      await rest('/rest/v1/plataforma_logs', { method: 'POST', body: JSON.stringify({ tipo: falha ? 'incidente' : 'correcao', titulo: falha ? 'Correção automática do banco falhou' : `Banco corrigido: ${ok.length} migração(ões) aplicada(s)`, texto, publico: false }) }).catch(() => {})
      await auditar('saude.corrigir', { origem, aplicadas: ok, falha: falha?.arquivo ?? null })
    }
  }
  const guardarDiagnostico = (d) => salvar({ verificacao: d, verificado_em: d.verificado_em })

  if (acao === 'saude_falta') {
    const objeto = objetoDaFalta(body.objeto)
    if (config) await salvar({ faltas: registrarFalta(config.faltas, objeto).faltas })
    // Sem a tabela de saúde, a correção automática só vale com SAUDE_AUTOCORRECAO=1 na Vercel.
    const ligada = config ? !!config.autocorrecao : env.SAUDE_AUTOCORRECAO === '1'
    const ultima = Math.max(Date.parse(config?.corrigido_em ?? '') || 0, Date.parse(config?.verificado_em ?? '') || 0, ultimaPorFalta)
    if (!ligada || Date.now() - ultima < INTERVALO_CORRECAO_MS) return { corrigido: false }
    const gestao = gestaoAtual()
    if (!gestao) return { corrigido: false }
    ultimaPorFalta = Date.now()
    const { diagnostico, correcao } = await verificarECorrigir({ env, rest, gestao, corrigir: true, fetcher })
    await guardarDiagnostico(diagnostico)
    await registrarCorrecao(correcao, `falta encontrada por um usuário (${objeto})`)
    return { corrigido: !!correcao?.resultados.some((r) => r.ok) }
  }

  if (acao === 'saude_sql') {
    const arquivo = String(body.arquivo ?? '')
    if (!manifesto().some((m) => m.arquivo === arquivo)) throw erro(404, 'Migração não encontrada')
    return { arquivo, sql: sqlDaMigracao(arquivo) }
  }

  if (acao === 'saude_salvar_chave') {
    const token = String(body.token ?? '').trim()
    if (!FORMATO_CHAVE.test(token)) throw erro(400, 'A chave de acesso do Supabase começa com "sbp_". Gere uma em supabase.com → Account → Access Tokens.')
    if (!ref) throw erro(400, 'Não foi possível identificar o projeto Supabase pelo SUPABASE_URL. Cadastre SUPABASE_PROJECT_REF na Vercel.')
    const gestao = criarGestao({ token, ref, fetcher })
    await gestao.projeto() // recusa chave sem acesso a este projeto
    if (!config) {
      // A tabela onde a chave fica ainda não existe: a própria chave aplica a migração de saúde primeiro.
      await gestao.sql(sqlEmTransacao(sqlDaMigracao(MIGRACAO_SAUDE)))
      config = await lerConfig(rest)
      if (!config) throw erro(502, 'A tabela de saúde foi criada, mas ainda não aparece na API. Tente de novo em um minuto.')
    }
    await salvar({ token_cifrado: cifrar(token, env), token_final: token.slice(-4), atualizado_por: eu.id })
    await auditar('saude.chave', { final: token.slice(-4) })
    return { ok: true, config: configPublica(config, env) }
  }

  if (acao === 'saude_remover_chave') {
    if (!config) throw erro(409, 'Nada salvo no painel.')
    await salvar({ token_cifrado: null, token_final: null, autocorrecao: false, atualizado_por: eu.id })
    await auditar('saude.chave_removida', {})
    return { ok: true, config: configPublica(config, env) }
  }

  if (acao === 'saude_autocorrecao') {
    if (!config) throw erro(409, 'Salve a chave de acesso primeiro: ela cria a configuração de saúde no banco.')
    const ligar = body.ligar === true
    if (ligar && !chaveEfetiva(config, env)) throw erro(400, 'Sem chave de acesso do Supabase não há como corrigir sozinho.')
    await salvar({ autocorrecao: ligar, atualizado_por: eu.id })
    await auditar('saude.autocorrecao', { ligar })
    return { ok: true, config: configPublica(config, env) }
  }

  if (acao === 'saude_resumo' && config?.verificacao && config.verificado_em && Date.now() - Date.parse(config.verificado_em) < VALIDADE_VERIFICACAO_MS) {
    return { config: configPublica(config, env), diagnostico: config.verificacao, correcao: null }
  }

  // saude_verificar, saude_corrigir ou resumo vencido.
  const gestao = gestaoAtual()
  const corrigir = acao === 'saude_corrigir' || !!config?.autocorrecao
  if (acao === 'saude_corrigir' && !gestao) throw erro(400, 'Cole a chave de acesso do Supabase para o painel poder aplicar as correções.')
  const { diagnostico, correcao } = await verificarECorrigir({ env, rest, gestao, corrigir, fetcher })
  await guardarDiagnostico(diagnostico)
  await registrarCorrecao(correcao, acao === 'saude_corrigir' ? 'botão "Corrigir agora"' : 'correção automática (painel master)')
  return { config: configPublica(config, env), diagnostico, correcao }
}
