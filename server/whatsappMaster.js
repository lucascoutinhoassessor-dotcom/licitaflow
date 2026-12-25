// Ações do master para o WhatsApp com grupos (ações "wpp_*" de /api/push, só para o master).
// A chave da Evolution é cifrada aqui e nunca volta ao navegador.
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { cifrar, decifrar } from './asaas.js'
import { telefoneWhatsapp } from './notificacoes.js'
import {
  JID_GRUPO, aplicarVisualGrupo, conectarEvolution, desconectarEvolution, enviarTexto, estadoEvolution, montarEvolution, montarGrupoEmpresa,
  participantes, sairDoGrupo,
} from './evolution.js'
import { garantirWebhookDireto } from './whatsappDireto.mjs'
import { conferirConexao, gruposParaProva } from './whatsappVigia.mjs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ok = (json = { ok: true }) => ({ status: 200, json })
const erro = (mensagem, status = 400) => ({ status, json: { error: mensagem } })

/** Endereço da Evolution: só https, sem caminho (ex.: https://150-230-1-2.sslip.io). null se inválido. */
export function urlEvolution(bruto) {
  try {
    const u = new URL(String(bruto ?? '').trim())
    if (u.protocol !== 'https:' || u.username || u.password || !/^[A-Za-z0-9.-]+$/.test(u.hostname)) return null
    if (/^(?:docs?\.)?evolution-api\.com\.?$/.test(u.hostname)) return null
    return `https://${u.hostname}${u.port ? `:${u.port}` : ''}`
  } catch { return null }
}

/** Dados de whatsapp_config a gravar, a partir do formulário do master. Lança erro com mensagem amigável. */
export function dadosConfig(body, linha, env = process.env) {
  const d = {}
  if (body.url !== undefined) {
    if (body.url === '' || body.url === null) d.url = null
    else {
      const u = urlEvolution(body.url)
      if (!u) throw new Error('Use o endereço HTTPS do servidor da Evolution. No Docker, aguarde o túnel e recarregue a página.')
      if (u !== linha?.url) {
        if (linha?.url?.endsWith('.trycloudflare.com') && body.urlAnterior !== linha.url) {
          throw new Error('O Docker atualizou o endereço. Recarregue a página antes de salvar.')
        }
        d.url = u
      }
    }
  }
  const chave = String(body.chave ?? '').trim()
  if (chave) { if (!/^[A-Za-z0-9_+/=-]{16,200}$/.test(chave)) throw new Error('Chave da Evolution inválida'); d.chave_cifrada = cifrar(chave, env) }
  if (body.instancia !== undefined) {
    const i = String(body.instancia).trim()
    if (!/^[A-Za-z0-9_-]{3,60}$/.test(i)) throw new Error('Nome da instância: letras, números, _ ou -')
    if (i !== linha?.instancia) d.instancia = i
  }
  if (body.telefone_master !== undefined) {
    const t = String(body.telefone_master ?? '').trim()
    if (!t) d.telefone_master = null
    else { const n = telefoneWhatsapp(t); if (!n) throw new Error('Seu celular: informe com DDD'); d.telefone_master = n }
  }
  for (const k of ['ativo', 'criar_grupos', 'incluir_teste', 'enviar_engajamento']) if (typeof body[k] === 'boolean') d[k] = body[k]
  if (body.grupos_por_hora !== undefined) { const n = Number(body.grupos_por_hora); if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error('Grupos por hora: de 1 a 20'); d.grupos_por_hora = n }
  if (body.nome_grupo !== undefined) { const n = String(body.nome_grupo).trim(); if (n.length < 3 || n.length > 100 || !n.includes('{empresa}')) throw new Error('Nome do grupo: até 100 caracteres e com {empresa}'); d.nome_grupo = n }
  if (body.boas_vindas !== undefined) { const b = String(body.boas_vindas).trim(); if (!b || b.length > 1000) throw new Error('Boas-vindas: de 1 a 1000 caracteres'); d.boas_vindas = b }
  if (d.ativo) {
    const url = d.url !== undefined ? d.url : linha?.url
    const temChave = d.chave_cifrada || linha?.chave_cifrada
    if (!url || !temChave) throw new Error('Informe o endereço e a chave da Evolution antes de ligar')
  }
  return d
}

/**
 * O próprio servidor da Evolution avisa o endereço novo (túnel do PC muda a cada reinício).
 * Sem login: só vale se a chave enviada for a mesma guardada no master e o endereço novo responder com ela.
 */
export async function atualizarEnderecoEvolution({ url, chave, chamar, fetcher = fetch, env = process.env }) {
  const nova = urlEvolution(url)
  const k = String(chave ?? '').trim()
  if (!nova || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(nova) || !/^[A-Za-z0-9_-]{16,200}$/.test(k)) return erro('Endereço ou chave inválidos')
  const [linha] = (await chamar('/rest/v1/whatsapp_config?select=url,chave_cifrada&id=eq.true')) ?? []
  if (!linha?.chave_cifrada) return erro('Salve a chave da Evolution no master primeiro', 409)
  let guardada = ''
  try { guardada = decifrar(linha.chave_cifrada, env) } catch { return erro('Chave guardada ilegível', 500) }
  const a = Buffer.from(k), b = Buffer.from(String(guardada))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return erro('Não autorizado', 401)
  if (linha.url === nova) return ok({ ok: true, mudou: false })
  const r = await fetcher(`${nova}/instance/fetchInstances`, { headers: { apikey: k }, redirect: 'error', signal: AbortSignal.timeout(20000) }).catch(() => null)
  if (!r?.ok || !Array.isArray(await r.json().catch(() => null))) return erro('O endereço novo não respondeu com essa chave', 502)
  await chamar('/rest/v1/whatsapp_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ url: nova }) })
  return ok({ ok: true, mudou: true })
}

export async function executarWhatsappMaster(body, { chamar, fetcher = fetch, env = process.env, servico = env.SUPABASE_SERVICE_ROLE_KEY }) {
  const [linha] = (await chamar('/rest/v1/whatsapp_config?select=*&id=eq.true')) ?? []
  if (!linha) return erro('Aplique a migração do WhatsApp (20261221120000) no banco', 503)
  const gravar = (dados) => chamar('/rest/v1/whatsapp_config?id=eq.true', { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(dados) })

  if (body.acao === 'wpp_salvar') {
    let dados
    try { dados = dadosConfig(body, linha, env) } catch (e) { return erro(e.message) }
    if (!Object.keys(dados).length) return ok()
    // Trocar servidor, chave ou instância obriga a conferir a conexão de novo.
    if (dados.url !== undefined || dados.chave_cifrada || dados.instancia) Object.assign(dados, { numero_conectado: null, conectado_em: null, verificado_em: null })
    await gravar(dados)
    return ok()
  }

  if (linha.url && !urlEvolution(linha.url)) return erro('Endereço da Evolution inválido. Aguarde a atualização do Docker e recarregue a página.')
  let cfg = null
  try { cfg = montarEvolution(linha, env) } catch { cfg = null }
  if (!cfg) return erro('Salve o endereço e a chave da Evolution primeiro')

  try {
    if (body.acao === 'wpp_status' || body.acao === 'wpp_conectar') {
      const r = body.acao === 'wpp_conectar' ? await conectarEvolution(cfg, fetcher) : await estadoEvolution(cfg, fetcher)
      // "Conferir conexão": prova de verdade e refaz a conexão travada, sem precisar entrar no servidor.
      let situacao = null
      if (body.acao === 'wpp_conectar' && r.conectado && !new URL(cfg.url).hostname.endsWith('.trycloudflare.com')) {
        situacao = (await conferirConexao(cfg, await gruposParaProva(chamar), { fetcher })).situacao
        if (situacao === 'precisa_qr') Object.assign(r, { conectado: false }, await conectarEvolution(cfg, fetcher).catch(() => ({})))
        else if (situacao === 'travado' || situacao === 'fora_do_ar') return erro('A conexão está travada e não voltou sozinha. No Render, abra licitaforce-whatsapp e clique em Manual Deploy → Restart service.', 502)
      }
      const agora = new Date().toISOString()
      const numero = r.numero ?? (r.conectado ? linha.numero_conectado : null)
      await gravar({ verificado_em: agora, numero_conectado: r.conectado ? numero : null, conectado_em: r.conectado ? (linha.conectado_em ?? agora) : null })
      // Conectado num servidor hospedado: a Evolution passa a entregar as mensagens direto ao site.
      const respostas = r.conectado ? await garantirWebhookDireto(cfg, { servico, fetcher }).catch(() => 'falha') : null
      return ok({ respostas, situacao, conectado: !!r.conectado, numero, nome: r.nome ?? null, qr: r.qr ?? null, codigo: r.codigo ?? null, existe: r.existe ?? true })
    }
    if (body.acao === 'wpp_desconectar') {
      await desconectarEvolution(cfg, fetcher).catch((e) => { if (e.status !== 404) throw e })
      await gravar({ numero_conectado: null, conectado_em: null, ativo: false })
      return ok()
    }
    if (body.acao === 'wpp_testar') {
      const para = telefoneWhatsapp(body.telefone)
      if (!para) return erro('Informe o celular com DDD')
      await enviarTexto(cfg, para, '*Teste do LicitaForce*\nSe você recebeu esta mensagem, o WhatsApp dos grupos está conectado.', fetcher)
      return ok()
    }
    if (body.acao === 'wpp_todos') {
      const texto = String(body.texto ?? '').trim()
      if (!texto || texto.length > 4000) return erro('Mensagem de 1 a 4000 caracteres')
      if (!linha.ativo) return erro('Ligue o WhatsApp antes de mandar para os grupos')
      const grupos = (await chamar('/rest/v1/whatsapp_grupos?select=org_id&status=eq.criado')) ?? []
      if (!grupos.length) return erro('Nenhum grupo criado ainda')
      const ref = `master:${randomUUID()}`
      await chamar('/rest/v1/whatsapp_envios', { method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(grupos.map((g) => ({ org_id: g.org_id, origem: 'master', ref, texto }))) })
      return ok({ ok: true, grupos: grupos.length })
    }
    if (body.acao === 'wpp_grupo') return await grupoDaEmpresa(body, { cfg, linha, chamar, fetcher })
  } catch (e) {
    return erro(String(e?.message || 'Falha ao falar com a Evolution'))
  }
  return erro('Ação inválida')
}

async function grupoDaEmpresa(body, { cfg, linha, chamar, fetcher }) {
  const org = String(body.org ?? '')
  if (!UUID.test(org)) return erro('Empresa inválida')
  const [[empresa], [grupo]] = await Promise.all([
    chamar(`/rest/v1/organizations?select=id,nome&id=eq.${org}`),
    chamar(`/rest/v1/whatsapp_grupos?select=*&org_id=eq.${org}`),
  ].map((p) => p.then((x) => x ?? [])))
  if (!empresa) return erro('Empresa não encontrada', 404)
  const atualizar = (dados) => chamar(`/rest/v1/whatsapp_grupos?org_id=eq.${org}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(dados) })
  const jid = JID_GRUPO.test(String(grupo?.grupo_jid ?? '')) ? grupo.grupo_jid : null
  const telefones = async () => (await chamar('/rest/v1/rpc/whatsapp_telefones_empresa', { method: 'POST', body: JSON.stringify({ p_org: org }) })) ?? []

  switch (body.operacao) {
    case 'criar': {
      if (jid && grupo.status !== 'removido') return erro('Esta empresa já tem grupo')
      const estado = await estadoEvolution(cfg, fetcher)
      if (!estado.conectado) return erro('Conecte o WhatsApp pelo QR Code antes de criar o grupo.')
      const r = await montarGrupoEmpresa(cfg, linha, { empresa: empresa.nome, telefones: await telefones() }, fetcher)
      const dados = { org_id: org, status: 'criado', grupo_jid: r.jid, convite: r.convite, nome: r.nome, participantes: r.participantes, erro: null, tentativas: 0, criado_em: new Date().toISOString() }
      await chamar('/rest/v1/whatsapp_grupos?on_conflict=org_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(dados) })
      return ok({ ok: true, grupo: r.jid, convite: r.convite, participantes: r.participantes.length })
    }
    case 'sincronizar': {
      if (!jid || grupo.status !== 'criado') return erro('Crie o grupo desta empresa primeiro')
      const fones = [...new Set([...(await telefones()), linha.telefone_master].filter(Boolean))]
      const novos = fones.filter((f) => !(grupo.participantes ?? []).includes(f))
      if (novos.length) await participantes(cfg, jid, 'add', novos, fetcher)
      await atualizar({ participantes: [...new Set([...(grupo.participantes ?? []), ...novos])].sort() })
      return ok({ ok: true, adicionados: novos.length })
    }
    case 'visual': {
      if (!jid || grupo.status !== 'criado') return erro('Crie o grupo desta empresa primeiro')
      return ok({ ok: true, ...await aplicarVisualGrupo(cfg, jid, empresa.nome, fetcher) })
    }
    case 'testar':
    case 'enviar': {
      if (!jid || grupo.status !== 'criado') return erro('Crie (ou retome) o grupo desta empresa primeiro')
      const texto = body.operacao === 'testar' ? `*Teste do LicitaForce*\nEste é o grupo da ${empresa.nome}. Os avisos da plataforma chegam aqui.` : String(body.texto ?? '').trim()
      if (!texto || texto.length > 4000) return erro('Mensagem de 1 a 4000 caracteres')
      let falha = null
      try { await enviarTexto(cfg, jid, texto, fetcher) } catch (e) { falha = e.message }
      await chamar('/rest/v1/whatsapp_envios', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
        org_id: org, origem: body.operacao === 'testar' ? 'teste' : 'master', ref: randomUUID(), texto, status: falha ? 'erro' : 'enviada',
        tentativas: 1, erro: falha, enviada_em: falha ? null : new Date().toISOString() }) })
      return falha ? erro(falha) : ok()
    }
    case 'pausar':
      if (!grupo) await chamar('/rest/v1/whatsapp_grupos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ org_id: org, status: 'pausado' }) })
      else await atualizar({ status: 'pausado' })
      return ok()
    case 'retomar':
      if (!grupo) return erro('Esta empresa não tem grupo')
      await atualizar(jid ? { status: 'criado' } : { status: 'pendente', tentativas: 0, erro: null, proxima_em: new Date().toISOString() })
      return ok()
    case 'remover':
      if (jid) await sairDoGrupo(cfg, jid, fetcher).catch((e) => { if (e.status !== 404) throw e })
      if (grupo) await atualizar({ status: 'removido', grupo_jid: null, convite: null, participantes: [] })
      else await chamar('/rest/v1/whatsapp_grupos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ org_id: org, status: 'removido' }) })
      return ok()
    default:
      return erro('Operação inválida')
  }
}
