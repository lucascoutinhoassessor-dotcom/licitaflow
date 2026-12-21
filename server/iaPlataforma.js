import { cifrar, conversarIA, decifrar, encontrarModelo, lerFila, modelosDaFila, MODELO_VALIDO, PROVEDORES, PROVEDORES_CLIENTE, SERVICOS_FILA, testarChave } from './iaCliente.js'

import { estadoSondaGemini, sondarGeminiDeveloper } from './iaSondaModelos.js'

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })
const json = async (r) => {
  const j = await r.json().catch(() => null)
  if (!r.ok) throw erro(r.status === 401 || r.status === 403 ? 403 : 502, j?.message ?? 'Não foi possível consultar as conexões de IA.')
  return j
}
const publico = (c) => ({ provedor: c.provedor, modelo: c.modelo, modelos: c.modelos, disponiveis: c.disponiveis, final: c.final, ativa: c.ativa, limite_mensal: c.limite_mensal, updated_at: c.updated_at })

/** A autorização master é conferida com o JWT do chamador, antes de acessar qualquer chave. */
export async function atenderIAPlataforma({ req, res, banco, comoUsuario, segredo, fetcher = fetch, usuario, excedeuLimite, sondaAtiva = process.env.IA_SONDA_MODELOS_MASTER === '1' }) {
  if ((await json(await comoUsuario('rpc/is_platform_admin', { metodo: 'POST', corpo: {} }))) !== true) return res.status(403).json({ error: 'Acesso restrito ao master.' })
  const destino = req.query?.destino === 'agentes' ? 'agentes' : 'assistente'
  const tabela = destino === 'agentes' ? 'ia_chaves_agentes' : 'ia_chaves_plataforma'
  if (req.method === 'GET') {
    const lista = await json(await banco(`${tabela}?select=provedor,modelo,modelos,disponiveis,final,ativa,limite_mensal,updated_at`))
    return res.status(200).json({ conexoes: lista.map(publico) })
  }
  if (excedeuLimite?.('ia-plataforma', usuario, 20, 10 * 60_000)) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' })
  const c = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
  const provedor = String(c.provedor ?? '')
  if (c.acao === 'sondar-disponibilidade') {
    if (!sondaAtiva || req.method !== 'POST') return res.status(404).json({ error:'Sonda indisponível.' })
    if (provedor !== 'google' || !['agentes','assistente'].includes(req.query?.destino) ||
      Object.keys(c).some(k => k !== 'acao' && k !== 'provedor'))
      return res.status(400).json({ error:'Selecione uma conexão Gemini existente. Não informe chave ou endereço.' })
    res.setHeader?.('Cache-Control','no-store')
    const [config] = await json(await banco(`${tabela}?provedor=eq.google&ativa=is.true&select=modelo,cifrada&limit=1`))
    if (!config) return res.status(200).json(estadoSondaGemini('sem_conexao_ativa'))
    let chave
    try { chave = decifrar(config.cifrada, segredo) }
    catch { return res.status(200).json(estadoSondaGemini('credencial_indisponivel')) }
    return res.status(200).json(await sondarGeminiDeveloper({ chave, modelo:config.modelo, fetcher }))
  }
  if (provedor === 'fila' && destino === 'agentes') return atenderFila({ c, res, banco, segredo, fetcher })
  if (!PROVEDORES_CLIENTE.includes(provedor)) throw erro(400, 'Escolha Gemini, ChatGPT ou Claude.')
  const [salva] = await json(await banco(`${tabela}?provedor=eq.${provedor}&select=*`))
  if (c.acao === 'desativar') {
    await banco(`${tabela}?provedor=eq.${provedor}`, { metodo: 'PATCH', corpo: { ativa: false, updated_at: new Date().toISOString() } })
    return res.status(200).json({ ok: true })
  }
  const digitada = String(c.chave ?? '').trim()
  if (digitada && !PROVEDORES[provedor].formato.test(digitada)) throw erro(400, 'Confira o formato da chave de API.')
  if (!digitada && !salva) throw erro(400, 'Cadastre uma chave para este provedor.')
  const projeto = provedor === 'google' ? String(c.projeto ?? '').trim() : ''
  const regiao = provedor === 'google' ? String(c.regiao ?? '').trim() : ''
  if (projeto && !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projeto)) throw erro(400, 'ID do projeto inválido.')
  if (regiao && !/^(global|[a-z]+-[a-z]+\d)$/.test(regiao)) throw erro(400, 'Região inválida.')
  const chave = digitada ? (projeto ? `${digitada}|${projeto}|${regiao}` : digitada) : decifrar(salva.cifrada, segredo)
  const disponiveis = await testarChave({ provedor, chave, fetcher })
  if (c.acao === 'modelos') return res.status(200).json({ modelos: disponiveis })
  const modelo = String(c.modelo ?? salva?.modelo ?? '').trim()
  const modelos = [...new Set((Array.isArray(c.modelos) ? c.modelos : salva?.modelos ?? [modelo]).map(String))]
  if (!MODELO_VALIDO.test(modelo) || !modelos.length || !modelos.includes(modelo) || modelos.some((m) => !disponiveis.includes(m))) throw erro(400, 'Escolha o modelo padrão e os modelos liberados na lista desta chave.')
  if (c.acao === 'testar') {
    const teste = await encontrarModelo({ provedor, chave, lista: [modelo], preferido: modelo, fetcher, maximo: 1 })
    return res.status(200).json({ ok: !!teste.modelo, resultados: teste.resultados })
  }
  const limite = Number(c.limite_mensal ?? salva?.limite_mensal ?? 100)
  if (!Number.isInteger(limite) || limite < 1 || limite > 100000) throw erro(400, 'Informe um limite mensal entre 1 e 100.000 solicitações por organização.')
  const ativa = c.ativa === true
  if (ativa) {
    const teste = await encontrarModelo({ provedor, chave, lista: [modelo], preferido: modelo, fetcher, maximo: 1 })
    if (!teste.modelo) return res.status(400).json({ error: 'O modelo padrão não respondeu. Confira o diagnóstico antes de disponibilizar esta IA.', resultados: teste.resultados })
  }
  const dados = { provedor, modelo, modelos, disponiveis, limite_mensal: limite, ativa, cifrada: cifrar(chave, segredo), final: digitada ? digitada.slice(-4) : salva.final, updated_at: new Date().toISOString() }
  if (destino === 'agentes' && ativa) await banco(`ia_chaves_agentes?provedor=neq.${provedor}&ativa=is.true`, { metodo: 'PATCH', corpo: { ativa: false } })
  await banco(`${tabela}?on_conflict=provedor`, { metodo: 'POST', prefer: 'resolution=merge-duplicates', corpo: dados })
  return res.status(200).json({ ok: true, conexao: publico(dados) })
}

/**
 * Fila de IAs dos agentes. acao: 'modelos' (de um item), 'testar' (cada item), 'salvar' (ativa e desliga as outras),
 * 'desativar'. Itens sem chave nova (chave vazia) reaproveitam a chave salva do mesmo serviço/posição.
 */
async function atenderFila({ c, res, banco, segredo, fetcher }) {
  const [salva] = await json(await banco('ia_chaves_agentes?provedor=eq.fila&select=*'))
  if (c.acao === 'desativar') {
    await banco('ia_chaves_agentes?provedor=eq.fila', { metodo: 'PATCH', corpo: { ativa: false, updated_at: new Date().toISOString() } })
    return res.status(200).json({ ok: true })
  }
  let antigas = []
  try { antigas = salva ? lerFila(decifrar(salva.cifrada, segredo)) : [] } catch { antigas = [] }
  const completar = (e, i) => {
    if (String(e?.chave ?? '').trim()) return e
    const igual = antigas.find((a, j) => a.servico === e?.servico && (j === Number(e?.posicao ?? i))) ?? antigas.find((a) => a.servico === e?.servico)
    return { ...e, chave: igual?.chave ?? '' }
  }
  if (c.acao === 'modelos') {
    const [e] = lerFila([completar({ ...c.item, modelo: c.item?.modelo || 'x-modelo' }, Number(c.item?.posicao ?? 0))])
    return res.status(200).json({ modelos: await modelosDaFila(e, fetcher) })
  }
  const fila = lerFila((Array.isArray(c.fila) ? c.fila : []).map(completar))
  if (c.acao === 'testar' || c.ativa === true) {
    const resultados = []
    for (const e of fila) {
      const t0 = Date.now()
      try {
        await conversarIA({ provedor: 'fila', chave: JSON.stringify([e]), sistema: 'Responda apenas: OK', mensagens: [{ papel: 'usuario', texto: 'Teste de conexão' }], fetcher, maxTokens: 64 })
        resultados.push({ servico: e.servico, modelo: e.modelo, ok: true, ms: Date.now() - t0 })
      } catch (err) { resultados.push({ servico: e.servico, modelo: e.modelo, ok: false, erro: String(err.message).replace(/^Nenhuma IA da fila respondeu agora\. /, '').slice(0, 300) }) }
    }
    if (c.acao === 'testar') return res.status(200).json({ ok: resultados.every((r) => r.ok), resultados })
    if (!resultados.some((r) => r.ok)) return res.status(400).json({ error: 'Nenhuma IA da fila respondeu. Confira as chaves e os modelos antes de ativar.', resultados })
  }
  const rotulos = fila.map((e) => `${e.servico}|${e.modelo}`)
  const limite = Number(c.limite_mensal ?? salva?.limite_mensal ?? 100)
  if (!Number.isInteger(limite) || limite < 1 || limite > 100000) throw erro(400, 'Informe um limite mensal entre 1 e 100.000 solicitações por organização.')
  const ativa = c.ativa === true
  const dados = { provedor: 'fila', modelo: rotulos[0], modelos: [...new Set(rotulos)], disponiveis: [...new Set(rotulos)], limite_mensal: limite, ativa, cifrada: cifrar(JSON.stringify(fila), segredo), final: fila.map((e) => e.chave.slice(-4)).join(','), updated_at: new Date().toISOString() }
  if (ativa) await banco('ia_chaves_agentes?provedor=neq.fila&ativa=is.true', { metodo: 'PATCH', corpo: { ativa: false } })
  await banco('ia_chaves_agentes?on_conflict=provedor', { metodo: 'POST', prefer: 'resolution=merge-duplicates', corpo: dados })
  return res.status(200).json({ ok: true, conexao: publico(dados), servicos: Object.keys(SERVICOS_FILA) })
}

// Consulta a autorização de testagem a cada solicitação; falha fechada se a regra não puder ser lida.
export async function geminiPermitido({ banco, org, destino }) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(org ?? '') || !['agentes','assistente'].includes(destino)) return false
  try {
    return await json(await banco('rpc/ia_gemini_liberado', {
      metodo:'POST', corpo:{ p_org:org, p_destino:destino },
    })) === true
  } catch { return false }
}

export async function chaveDaPlataforma({ banco, org, segredo }) {
  const [p] = await json(await banco(`ia_preferencia_org?org_id=eq.${org}&select=provedor,modelo`))
  if (!p) return null
  if (p.provedor === 'google' && !(await geminiPermitido({ banco, org, destino:'assistente' }))) throw erro(403, 'O Gemini da plataforma não está liberado para esta organização.')
  const [c] = await json(await banco(`ia_chaves_plataforma?provedor=eq.${p.provedor}&ativa=is.true&select=*`))
  if (!c) throw erro(409, 'Esta IA do LicitaForce foi desativada. Escolha outra conexão no robô.')
  return { provedor: c.provedor, modelo: c.modelos.includes(p.modelo) ? p.modelo : c.modelo, chave: decifrar(c.cifrada, segredo), origem: 'plataforma', modelosPermitidos: c.modelos }
}

export async function chaveDosAgentes({ banco, org, segredo }) {
  const [c] = await json(await banco('ia_chaves_agentes?ativa=is.true&select=*&limit=1'))
  if (c?.provedor === 'google' && !(await geminiPermitido({ banco, org, destino:'agentes' }))) return null
  if (c?.provedor === 'fila') {
    // O Gemini da fila respeita a mesma liberação por cliente; sem ele, a fila segue com as outras IAs.
    let fila = lerFila(decifrar(c.cifrada, segredo))
    if (fila.some((e) => e.servico === 'google') && !(await geminiPermitido({ banco, org, destino: 'agentes' }))) fila = fila.filter((e) => e.servico !== 'google')
    return fila.length ? { provedor: 'fila', modelo: 'fila', chave: JSON.stringify(fila), origem: 'agentes', modelosPermitidos: null } : null
  }
  return c ? { provedor: c.provedor, modelo: c.modelo, chave: decifrar(c.cifrada, segredo), origem: 'agentes', modelosPermitidos: c.modelos } : null
}

/** Reserva atômica antes de chamar o provedor. Falhas devolvem a vaga, sem permitir corrida de cota. */
export async function comCotaPlataforma({ banco, org, usuario, propria, res }, fazer) {
  if (propria?.origem !== 'plataforma') return fazer(res)
  let id
  try { id = await json(await banco('rpc/ia_plataforma_reservar', { metodo: 'POST', corpo: { p_org: org, p_usuario: usuario, p_provedor: propria.provedor } })) } catch (e) { throw erro(429, e.message) }
  let codigo = 200
  let finalizada = false
  const terminar = async (estado) => {
    if (finalizada) return
    await banco('rpc/ia_assistente_finalizar', { metodo: 'POST', corpo: { p_id: id, p_estado: estado } })
    finalizada = true
  }
  const resposta = Object.create(res)
  resposta.setHeader = (...args) => res.setHeader(...args)
  resposta.status = (n) => { codigo = n; res.status(n); return resposta }
  resposta.json = async (corpo) => { await terminar(codigo >= 400 ? 'falha' : 'concluida'); return res.json(corpo) }
  try { return await fazer(resposta) } catch (e) { await terminar('falha'); throw e }
}
