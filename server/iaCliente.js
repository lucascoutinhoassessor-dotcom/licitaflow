import crypto from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
// IA do próprio cliente: Claude (Anthropic), Gemini (Google) ou ChatGPT (OpenAI) com a chave de API da conta dele.
//
// - A chave é cifrada aqui (AES-256-GCM) antes de ir ao banco. A chave de cifra é derivada da chave de serviço
//   do Supabase (HKDF): trocar a chave de serviço invalida as chaves salvas (o cliente cadastra de novo).
// - criarClienteIA devolve um objeto com a mesma forma de `client.beta.messages.parse` do SDK da Anthropic,
//   para que o Leitor e o Jurídico funcionem sem mudar: com Gemini e ChatGPT, o pedido é convertido.

export const PROVEDORES = {
  anthropic: { nome: 'Claude (Anthropic)', modeloPadrao: 'claude-opus-5-5', formato: /^sk-ant-[A-Za-z0-9_-]{20,}$/ },
  // Chave antiga (AIza…) ou a do formato novo do Google AI Studio (AQ.…).
  google: { nome: 'Gemini (Google)', modeloPadrao: 'gemini-2.5-pro', formato: /^([A-Za-z0-9_-]{30,60}|AQ\.[A-Za-z0-9_.-]{20,400})$/ },
  openai: { nome: 'ChatGPT (OpenAI)', modeloPadrao: 'gpt-5', formato: /^sk-[A-Za-z0-9_-]{20,}$/ },
  // Só nos agentes da plataforma: várias IAs em ordem (a "chave" cifrada é a lista em JSON). Ver lerFila.
  fila: { nome: 'Fila de IAs', modeloPadrao: 'fila', formato: /^\[/ },
}
export const PROVEDORES_CLIENTE = ['anthropic', 'google', 'openai']

// ---------- fila de IAs (gratuitas ou não) ----------
// Cada item: { servico, chave, modelo, base? }. O Gemini vai pela API nativa (lê PDF escaneado e pesquisa no
// Google); os demais pelo formato de chat da OpenAI. Se um falhar (limite do dia, fora do ar, resposta fora do
// formato), o próximo assume.
export const SERVICOS_FILA = {
  google: { nome: 'Gemini (Google AI Studio)', base: null, sugestao: 'gemini-2.5-flash' },
  openrouter: { nome: 'OpenRouter', base: 'https://openrouter.ai/api/v1', sugestao: 'deepseek/deepseek-chat-v3.1:free' },
  nvidia: { nome: 'NVIDIA', base: 'https://integrate.api.nvidia.com/v1', sugestao: 'deepseek-ai/deepseek-v3.1' },
  groq: { nome: 'Groq', base: 'https://api.groq.com/openai/v1', sugestao: 'llama-3.3-70b-versatile' },
  zai: { nome: 'Z.ai (GLM)', base: 'https://api.z.ai/api/paas/v4', sugestao: 'glm-4.5-flash' },
  cerebras: { nome: 'Cerebras', base: 'https://api.cerebras.ai/v1', sugestao: 'gpt-oss-120b' },
  mistral: { nome: 'Mistral', base: 'https://api.mistral.ai/v1', sugestao: 'mistral-small-latest' },
  outro: { nome: 'Outro (compatível com OpenAI)', base: null, sugestao: '' },
}
export const MODELO_FILA = /^[A-Za-z0-9._:/@-]{2,120}$/
export const MAX_FILA = 6

/** Endereço de um serviço "outro": só https público (nada de localhost, IP ou rede interna). */
export function baseValida(url) {
  let u
  try { u = new URL(String(url ?? '').trim()) } catch { return null }
  const h = u.hostname.toLowerCase()
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || /(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h)) return null
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
}

/** Lê e valida a fila guardada (JSON). Lança 400 se algo estiver fora do formato. */
export function lerFila(texto) {
  let lista
  try { lista = typeof texto === 'string' ? JSON.parse(texto) : texto } catch { throw erro(400, 'Fila de IAs inválida.') }
  if (!Array.isArray(lista) || !lista.length || lista.length > MAX_FILA) throw erro(400, `Cadastre de 1 a ${MAX_FILA} IAs na fila.`)
  return lista.map((e, i) => {
    const servico = String(e?.servico ?? '')
    const def = SERVICOS_FILA[servico]
    if (!def) throw erro(400, `Serviço desconhecido na posição ${i + 1}.`)
    const chave = String(e?.chave ?? '').trim()
    if (servico === 'google' ? !PROVEDORES.google.formato.test(chave) : !/^[\x21-\x7e]{8,400}$/.test(chave)) throw erro(400, `Confira a chave de ${def.nome} (posição ${i + 1}).`)
    const modelo = String(e?.modelo ?? '').trim()
    if (!MODELO_FILA.test(modelo)) throw erro(400, `Escolha o modelo de ${def.nome} (posição ${i + 1}).`)
    const base = servico === 'outro' ? baseValida(e?.base) : def.base
    if (servico === 'outro' && !base) throw erro(400, `O endereço da posição ${i + 1} precisa ser https público (ex.: https://api.exemplo.com/v1).`)
    return { servico, chave, modelo, ...(base ? { base } : {}) }
  })
}
const nomeFila = (e) => `${SERVICOS_FILA[e.servico]?.nome ?? e.servico} (${e.modelo})`

/** Modelos de chat de um serviço da fila (lista do próprio serviço; não gasta tokens). */
export async function modelosDaFila(e, fetcher = fetch) {
  if (e.servico === 'google') return testarChave({ provedor: 'google', chave: e.chave, fetcher })
  let r
  try { r = await fetcher(`${e.base}/models`, { headers: { Authorization: `Bearer ${e.chave}` }, signal: AbortSignal.timeout(15000) }) } catch { throw erro(502, `Não foi possível falar com ${SERVICOS_FILA[e.servico].nome} agora.`) }
  if (r.status === 401 || r.status === 403) throw erro(400, `${SERVICOS_FILA[e.servico].nome} recusou esta chave.`)
  if (!r.ok) throw erro(502, `${SERVICOS_FILA[e.servico].nome} não listou os modelos (código ${r.status}).`)
  const j = await r.json().catch(() => null)
  const ids = (Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : []).map((m) => String(m?.id ?? '')).filter((id) => MODELO_FILA.test(id))
  return [...new Set(ids.filter((id) => !/embed|whisper|tts|audio|image|vision-only|rerank|guard|moderation/i.test(id)))].sort()
}

/** Chat no formato da OpenAI num serviço da fila. Só texto: arquivos ficam com o Gemini. */
async function chatCompat(e, { sistema, mensagens, maxTokens, json, fetcher, tempoMs = 120_000 }) {
  const j = await chamar(fetcher, `${e.base}/chat/completions`, {
    tempoMs, method: 'POST', headers: { Authorization: `Bearer ${e.chave}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: e.modelo, max_tokens: maxTokens, temperature: json ? 0.2 : 0.5, messages: [{ role: 'system', content: sistema }, ...mensagens] }),
  }, SERVICOS_FILA[e.servico].nome)
  const escolha = j?.choices?.[0]
  const msg = escolha?.message ?? {}
  // Alguns modelos "pensam" em <think>…</think> antes da resposta.
  const texto = String(msg.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  return { texto, fim: escolha?.finish_reason, recusa: msg.refusal, modelo: j?.model ?? e.modelo, entrada: j?.usage?.prompt_tokens ?? 0, saida: j?.usage?.completion_tokens ?? 0 }
}

/** Tenta cada IA da fila, na ordem. Erro de programação sobe; erro do serviço passa para o próximo. */
export async function naFila(entradas, fazer) {
  const falhas = []
  for (const e of entradas) {
    try { return { ...(await fazer(e)), servicoUsado: e.servico } } catch (err) {
      if (!err?.status && !err?.pular) throw err
      falhas.push(`${nomeFila(e)}: ${String(err.detalhe || err.message).slice(0, 160)}`)
    }
  }
  throw Object.assign(erro(503, `Nenhuma IA da fila respondeu agora. ${falhas.join(' | ')}`), { sobrecarga: true })
}
const pular = (mensagem) => Object.assign(erro(502, mensagem), { pular: true })

function clienteFila({ chave, fetcher }) {
  const fila = lerFila(chave)
  return { beta: { messages: { parse: async (p) => {
    const esquema = p.output_config?.format?.schema
    const blocos = p.messages.flatMap((m) => blocosDe(m.content))
    const temArquivo = blocos.some((b) => b.type === 'document' || b.type === 'image')
    const r = await naFila(fila, async (e) => {
      let saida
      if (e.servico === 'google') saida = await clienteGemini({ chave: e.chave, modelo: e.modelo, fetcher }).beta.messages.parse(p)
      else {
        if (temArquivo) throw pular('não lê PDF escaneado nem imagem')
        const c = await chatCompat(e, { sistema: String(p.system ?? '') + (esquema ? instrucaoJson(esquema) : ''), mensagens: [{ role: 'user', content: blocos.map((b) => String(b.text ?? '')).join('\n\n') }], maxTokens: p.max_tokens, json: !!esquema, fetcher })
        saida = { model: `${e.servico}:${c.modelo}`, stop_reason: c.recusa ? 'refusal' : c.fim === 'length' ? 'max_tokens' : 'end_turn', parsed_output: c.recusa ? null : extrairJson(c.texto), usage: { input_tokens: c.entrada, output_tokens: c.saida } }
      }
      // Resposta cortada, recusada ou fora do formato pedido: tenta a próxima IA da fila.
      if (esquema && (!saida.parsed_output || saida.stop_reason !== 'end_turn')) throw pular(saida.stop_reason === 'max_tokens' ? 'resposta cortada (limite de tamanho)' : 'resposta fora do formato pedido')
      return saida
    })
    return r
  } } } }
}

export const MODELO_VALIDO = /^[A-Za-z0-9._:-]{2,80}$/

const chaveDeCifra = (segredo) => Buffer.from(crypto.hkdfSync('sha256', String(segredo), 'licitaforce', 'ia-chaves-cliente-v1', 32))

export function cifrar(texto, segredo) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', chaveDeCifra(segredo), iv)
  const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()])
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64')
}

export function decifrar(cifrada, segredo) {
  if (!String(cifrada).startsWith('v1.')) throw new Error('Formato de chave desconhecido')
  const b = Buffer.from(String(cifrada).slice(3), 'base64')
  const d = crypto.createDecipheriv('aes-256-gcm', chaveDeCifra(segredo), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })

/** Modelos de conversa que a chave pode usar, lidos do próprio provedor (lista vazia se o formato mudar). */
export function modelosDa(provedor, j) {
  if (provedor === 'google') {
    return (j?.models ?? [])
      .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent') && /gemini/i.test(m.name ?? '') && !/embedding|aqa|imagen|tts|image|audio|live|vision|transcribe|computer-use|robotics|nano-banana/i.test(m.name))
      .map((m) => String(m.name).replace(/^models\//, ''))
  }
  if (provedor === 'openai') return (j?.data ?? []).map((m) => m.id).filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/audio|realtime|transcribe|tts|image|search|embedding|instruct/i.test(id))
  if (provedor === 'anthropic') return (j?.data ?? []).map((m) => m.id).filter((id) => /^claude-/.test(id))
  return []
}

/** Melhor modelo da lista: o mais novo, de preferência "pro"/"opus" e estável (sem preview/experimental). */
export function escolherModelo(provedor, lista) {
  if (!lista?.length) return PROVEDORES[provedor]?.modeloPadrao
  const versao = (id) => (String(id).match(/\d+(\.\d+)?/g) ?? ['0']).map(Number).reduce((a, n, i) => a + n / 1000 ** i, 0)
  const nota = (id) => {
    let n = versao(id) * 10
    if (provedor === 'google') n += /pro/.test(id) ? 5 : /flash/.test(id) && !/lite/.test(id) ? 2 : 0
    if (provedor === 'anthropic') n += /opus/.test(id) ? 5 : /sonnet/.test(id) ? 3 : 0
    if (provedor === 'openai') n += /^gpt-\d/.test(id) ? 3 : 0
    if (/preview|exp|latest|mini|nano|lite|\d{4}-\d{2}-\d{2}|-\d{8}$/.test(id)) n -= 4
    return n
  }
  return [...lista].sort((a, b) => nota(b) - nota(a))[0]
}

/**
 * Ordem para testar os modelos de uma chave: estáveis antes de prévias/experimentais e, no Google, "flash" antes de
 * "pro" (os limites gratuitos e por minuto do "flash" costumam ser bem maiores).
 */
export function ordenarParaTeste(provedor, lista) {
  const versao = (id) => (String(id).match(/\d+(\.\d+)?/g) ?? ['0']).map(Number).reduce((a, n, i) => a + n / 1000 ** i, 0)
  const nota = (id) => {
    let n = versao(id) * 10
    if (provedor === 'google') n += /flash/.test(id) && !/lite/.test(id) ? 10 : /pro/.test(id) ? 4 : /lite/.test(id) ? 2 : 0
    // Flash Lite atual tem cotas mais folgadas para chamadas com ferramentas, como no CallBotAI.
    if (provedor === 'google' && /^gemini-(?:[3-9]\d*(?:\.\d+)?-flash-lite|flash-lite-latest)$/.test(id)) n += 50
    if (provedor === 'anthropic') n += /opus/.test(id) ? 5 : /sonnet/.test(id) ? 4 : /haiku/.test(id) ? 2 : 0
    if (provedor === 'openai') n += /^gpt-\d/.test(id) ? 3 : 0
    if (/preview|exp|\d{4}-\d{2}-\d{2}|-\d{8}$|-\d{2}-\d{2}$/.test(id)) n -= 100
    if (/latest/.test(id)) n -= 1
    return n
  }
  return [...lista].sort((a, b) => nota(b) - nota(a))
}

/**
 * Testa de verdade (pedido mínimo, poucas palavras) os modelos da chave e devolve o primeiro que responde.
 * É o que garante que o LicitaForce use um modelo que funciona para aquela chave, como os outros aplicativos.
 */
export async function encontrarModelo({ provedor, chave, lista, preferido, fetcher = fetch, maximo = 6 }) {
  const ordem = [...new Set([...(preferido && (!lista.length || lista.includes(preferido)) ? [preferido] : []), ...ordenarParaTeste(provedor, lista)])].slice(0, maximo)
  const resultados = []
  for (const m of ordem) {
    try {
      await conversarUmaVez({ provedor, chave, modelo: m, sistema: 'Responda apenas: OK', mensagens: [{ papel: 'usuario', texto: 'Teste de conexão' }], fetcher, maxTokens: 64 })
      resultados.push({ modelo: m, ok: true })
      return { modelo: m, resultados }
    } catch (e) {
      const recusada = e.recusada === true
      resultados.push({ modelo: m, ok: false, ...(recusada ? { recusada: true } : {}), erro: recusada ? `chave recusada${e.detalhe ? ': ' + e.detalhe : ''}` : e.cota ? `limite de pedidos${e.detalhe ? ': ' + e.detalhe.slice(0, 160) : ''}` : e.sobrecarga ? 'sobrecarregado ou indisponível' : String(e.message).slice(0, 160) })
      if (recusada) break
    }
  }
  return { modelo: null, resultados }
}

/** Confere a chave listando os modelos (não gasta tokens) e devolve os modelos que ela pode usar. */
export async function testarChave({ provedor, chave, fetcher = fetch }) {
  const pedidos = {
    anthropic: ['https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01' } }],
    google: ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': chave } }],
    openai: ['https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${chave}` } }],
  }
  const [url, opcoes] = pedidos[provedor] ?? []
  if (!url) throw erro(400, 'Provedor inválido')
  if (provedor === 'google') {
    let daApi = []
    const so = partesChaveGoogle(chave).chave
    try {
      let proximo = url
      const vistos = new Set()
      for (let pagina = 0; proximo && pagina < 20; pagina++) {
        const r0 = await fetcher(proximo, { headers: { 'x-goog-api-key': so }, signal: AbortSignal.timeout(15000) })
        if (!r0.ok) { if (pagina) throw erro(502, 'A lista de modelos ficou incompleta. Tente atualizar.'); break }
        const j = await r0.json()
        daApi.push(...modelosDa('google', j))
        const cursor = j?.nextPageToken
        proximo = cursor && !vistos.has(cursor) ? `${url}&pageToken=${encodeURIComponent(cursor)}` : null
        vistos.add(cursor)
      }
    } catch (e) { if (daApi.length) throw e }
    // AQ. também é chave da Gemini API. Priorize os modelos que a própria API anunciou.
    return daApi.length ? [...new Set(daApi)] : [...MODELOS_VERTEX]
  }
  let r
  try { r = await fetcher(url, { ...opcoes, signal: AbortSignal.timeout(15000) }) } catch { throw erro(502, 'Não foi possível falar com o provedor agora. Tente de novo.') }
  if (r.status === 401 || r.status === 403 || r.status === 400) throw erro(400, `A ${PROVEDORES[provedor].nome} recusou esta chave. Confira se copiou a chave inteira e se ela está ativa.`)
  if (!r.ok) throw erro(502, `A ${PROVEDORES[provedor].nome} não respondeu agora (código ${r.status}). Tente de novo.`)
  let j = await r.json().catch(() => null)
  const modelos = modelosDa(provedor, j)
  const vistos = new Set()
  for (let pagina = 1; provedor === 'anthropic' && j?.has_more && j?.last_id && !vistos.has(j.last_id) && pagina < 20; pagina++) {
    vistos.add(j.last_id)
    const proxima = await fetcher(`${url}&after_id=${encodeURIComponent(j.last_id)}`, { ...opcoes, signal: AbortSignal.timeout(15000) })
    if (!proxima.ok) throw erro(502, 'A lista de modelos ficou incompleta. Tente atualizar.')
    j = await proxima.json()
    modelos.push(...modelosDa(provedor, j))
  }
  return [...new Set(modelos)]
}

// ---------- conversão do pedido no formato da Anthropic ----------
const blocosDe = (conteudo) => (typeof conteudo === 'string' ? [{ type: 'text', text: conteudo }] : Array.isArray(conteudo) ? conteudo : [])
const instrucaoJson = (esquema) =>
  `\n\nResponda somente com um objeto JSON válido, sem texto antes ou depois, que siga exatamente este JSON Schema:\n${JSON.stringify(esquema)}`

function extrairJson(texto) {
  const t = String(texto ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try { return JSON.parse(t) } catch { /* tenta o maior objeto */ }
  const i = t.indexOf('{'), f = t.lastIndexOf('}')
  if (i >= 0 && f > i) { try { return JSON.parse(t.slice(i, f + 1)) } catch { /* inválido */ } }
  return null
}

/**
 * Lê do erro 429 qual limite foi atingido. O Google manda em error.details (QuotaFailure com quotaId tipo
 * "GenerateRequestsPerDayPerProjectPerModel-FreeTier" e quotaValue; RetryInfo com retryDelay "37s") e repete
 * parte disso na mensagem ("... limit: 20 ... Please retry in 37.5s").
 */
export function lerCota(j) {
  const msg = String(j?.error?.message ?? '')
  const det = Array.isArray(j?.error?.details) ? j.error.details : []
  const violacoes = det.flatMap((d) => (Array.isArray(d?.violations) ? d.violations : []))
  const ids = [...violacoes.map((v) => `${v?.quotaId ?? ''} ${v?.quotaMetric ?? ''}`), msg].join(' ')
  const periodo = /PerDay|per[_ ]day|daily/i.test(ids) ? 'dia' : /PerMinute|per[_ ]minute/i.test(ids) ? 'minuto' : null
  const gratis = /free[_ ]?tier/i.test(ids)
  const lim = violacoes.find((v) => v?.quotaValue != null)?.quotaValue ?? msg.match(/limit:\s*(\d+)/i)?.[1]
  const limite = lim != null && Number.isFinite(Number(lim)) ? Number(lim) : null
  const atraso = parseFloat(String(det.find((d) => d?.retryDelay)?.retryDelay ?? msg.match(/retry in ([\d.]+)\s*s/i)?.[1] ?? ''))
  return { periodo, gratis, limite, tentarEm: Number.isFinite(atraso) ? Math.ceil(atraso) : null }
}

/** Frase curta do limite atingido ("limite por dia do plano grátis (20 pedidos)"); vazio quando não dá para saber. */
export function textoCota(c) {
  if (!c) return ''
  const partes = []
  if (c.limite === 0) partes.push(c.gratis ? 'o plano grátis não inclui este modelo' : 'a cota deste modelo é zero')
  else if (c.periodo) partes.push(`limite por ${c.periodo}${c.gratis ? ' do plano grátis' : ''}${c.limite ? ` (${c.limite} pedidos)` : ''}`)
  else if (c.gratis) partes.push('limite do plano grátis')
  if (c.tentarEm && c.periodo !== 'dia' && c.limite !== 0) partes.push(`tente de novo em ${c.tentarEm} s`)
  return partes.join('; ')
}

export async function chamar(fetcher, url,{ tempoMs = 250_000, ...opcoes }, nome) {
  let r
  try { r = await fetcher(url, { ...opcoes, signal: AbortSignal.timeout(tempoMs) }) } catch (e) {
    // Demorou demais: trata como sobrecarga para tentar outro modelo.
    if (e?.name === 'TimeoutError') throw Object.assign(erro(504, 'A IA demorou demais para responder. Tente de novo.'), { sobrecarga: true, tempo: true })
    throw erro(502, `Não foi possível falar com a ${nome} agora.`)
  }
  const j = await r.json().catch(() => null)
  const msg = String(j?.error?.message ?? '')
  if (r.status === 401 || r.status === 403 || (r.status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(JSON.stringify(j)))) throw Object.assign(erro(400, `A ${nome} não autorizou o acesso${msg ? ': ' + msg.slice(0, 300) : '. Confira as permissões da chave no provedor.'}`), { recusada: true, detalhe: msg.slice(0, 300) })
  // Provedor ocupado (alta demanda, sobrecarga, fora do ar por instantes): dá para repetir ou trocar de modelo.
  if ([500, 502, 503, 504, 529].includes(r.status) || /high demand|overload|unavailable|try again later/i.test(msg)) {
    throw Object.assign(erro(503, `A ${nome} está sobrecarregada agora (alta demanda). Tente de novo em instantes.`), { sobrecarga: true, detalhe: msg.slice(0, 300) || `código ${r.status}` })
  }
  if (r.status === 429) {
    // Crédito acabou de verdade (OpenAI) ou limite de pedidos por minuto/dia do modelo (o caso comum no Gemini,
    // mesmo com crédito): no segundo caso, outro modelo da mesma chave costuma responder.
    if (j?.error?.code === 'insufficient_quota' || /insufficient[_ ]quota|credit balance|insufficient credits/i.test(msg)) {
      throw erro(429, `A sua conta na ${nome} ficou sem crédito. Confira o faturamento no painel da ${nome}.`)
    }
    const cotaInfo = lerCota(j)
    throw Object.assign(erro(429, `A ${nome} limitou os pedidos deste modelo agora (${textoCota(cotaInfo) || 'limite por minuto ou por dia'}).`), { sobrecarga: true, cota: true, cotaInfo, detalhe: msg.slice(0, 300) })
  }
  if (r.status === 404) throw Object.assign(erro(400, `O modelo escolhido não está disponível na sua conta da ${nome}.`), { sobrecarga: true, indisponivel: true, detalhe: msg.slice(0, 300) || 'não encontrado (404)' })
  if (!r.ok) throw erro(502, `A ${nome} respondeu com erro: ${msg.slice(0, 200) || r.status}`)
  return j
}

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms))

// O prefixo AQ. também é usado pelas chaves de autorização do Google AI Studio.
// Só o projeto explicitamente informado prioriza a Vertex; o prefixo nunca decide o serviço.
// A chave do Google pode vir com o projeto e a região do Google Cloud: "CHAVE|projeto|região" (guardado cifrado).
// Chaves "AQ." ligadas a uma conta de serviço só funcionam na Vertex AI com o projeto no endereço.
export function partesChaveGoogle(c) {
  const [chave, projeto = '', regiao = ''] = String(c ?? '').split('|')
  return { chave, projeto, regiao }
}
const vertexProjeto = (m, p, local) => `https://${local === 'global' ? '' : local + '-'}aiplatform.googleapis.com/v1/projects/${encodeURIComponent(p)}/locations/${local}/publishers/google/models/${encodeURIComponent(m)}:generateContent`
export const ehChaveVertex = (chave) => !!partesChaveGoogle(chave).projeto

/** Endereços a tentar, na ordem, para uma chave do Google. */
export function enderecosGemini(chaveCompleta, modelo) {
  const { chave, projeto, regiao } = partesChaveGoogle(chaveCompleta)
  const k = encodeURIComponent(chave)
  const lista = []
  if (projeto) {
    const locais = [...new Set([regiao || 'global', 'global', 'us-central1'])]
    for (const l of locais) lista.push({ url: `${vertexProjeto(modelo, projeto, l)}?key=${k}`, cabecalho: {} })
  }
  const expressa = { url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(modelo)}:generateContent?key=${k}`, cabecalho: {} }
  const api = { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, cabecalho: { 'x-goog-api-key': chave } }
  // O projeto pode ter sido preenchido pela orientação antiga. Teste a Gemini API primeiro também nesse caso.
  return [api, ...lista, expressa]
}

export async function geminiGerar(fetcher, chave, modelo, corpo, { tempoMs } = {}) {
  let primeiro
  for (const e of enderecosGemini(chave, modelo)) {
    try {
      return await chamar(fetcher, e.url, {
        ...(tempoMs ? { tempoMs } : {}), method: 'POST',
        headers: { ...e.cabecalho, 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
      }, PROVEDORES.google.nome)
    } catch (err) {
      // Limite de pedidos ou demora valem para o modelo, não para o endereço: não adianta trocar de endereço.
      // Sobrecarga do modelo também não muda trocando de endereço; chave recusada ou modelo inexistente, sim.
      if (err.cota || err.tempo || (err.sobrecarga && !err.indisponivel)) throw err
      primeiro ??= err
    }
  }
  throw primeiro
}

/** Modelos estáveis do Gemini que a Vertex AI oferece (a lista da Gemini API nem sempre vale para chave AQ.). */
const MODELOS_VERTEX = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite', 'gemini-2.0-flash']

/**
 * Com o provedor sobrecarregado: repete uma vez e, se continuar, tenta até dois outros modelos da própria
 * lista da chave (o melhor disponível primeiro). Devolve o resultado com `modeloUsado`.
 */
export async function comAlternativa({ provedor, chave, modelo, fetcher = fetch, pausa = 1200, prazoTotal = 170_000, modelosPermitidos }, fazer) {
  const fim = Date.now() + prazoTotal
  const tentados = [modelo]
  const falhas = []
  let ultimo
  for (const m of [modelo, modelo]) {
    try { return { ...(await fazer(m)), modeloUsado: m } } catch (e) { if (!e.sobrecarga) throw e; ultimo = e; falhas.push(`${m}: ${e.detalhe || e.message}`) }
    // Limite de pedidos do modelo: repetir o mesmo não adianta; vai direto para outro modelo.
    // Limite de pedidos ou demora: repetir o mesmo modelo não adianta; vai direto para outro.
    if (ultimo?.cota || ultimo?.tempo || Date.now() > fim) break
    await espera(pausa)
  }
  let lista = []
  try { lista = modelosPermitidos ?? await testarChave({ provedor, chave, fetcher }) } catch { /* sem lista: fica no erro */ }
  for (const alt of ordenarParaTeste(provedor, lista.filter((x) => !tentados.includes(x))).slice(0, 4)) {
    if (Date.now() > fim) break
    tentados.push(alt)
    try { return { ...(await fazer(alt)), modeloUsado: alt } } catch (e) { if (!e.sobrecarga) throw e; ultimo = e; falhas.push(`${alt}: ${e.detalhe || e.message}`) }
  }
  const nome = PROVEDORES[provedor]?.nome ?? 'IA'
  const detalhes = falhas.length ? ` O que cada modelo respondeu: ${[...new Set(falhas)].slice(0, 5).join(' | ')}` : ''
  if (ultimo?.cota && falhas.every((x) => /quota|limit|exhaust|rate/i.test(x))) {
    throw Object.assign(erro(429, `A ${nome} retornou limite de pedidos ou de cota nos modelos ${tentados.join(', ')}. Aguarde a renovação do limite ou confira as cotas do projeto no painel do provedor.${detalhes}`), { cota: true })
  }
  throw Object.assign(erro(503, `A ${nome} não respondeu com nenhum modelo da sua chave.${detalhes}`), { sobrecarga: true, causa: ultimo })
}

/** Junta mensagens seguidas do mesmo lado (alguns provedores exigem usuário e IA alternados). */
export function alternar(mensagens) {
  const saida = []
  for (const m of mensagens) {
    const papel = m.papel === 'ia' ? 'ia' : 'usuario'
    const texto = String(m.texto ?? '')
    if (saida.length && saida[saida.length - 1].papel === papel) saida[saida.length - 1].texto += '\n\n' + texto
    else saida.push({ papel, texto })
  }
  while (saida.length && saida[0].papel === 'ia') saida.shift()
  return saida
}

function clienteOpenAI({ chave, modelo, fetcher }) {
  return { beta: { messages: { parse: async (p) => {
    const esquema = p.output_config?.format?.schema
    const partes = p.messages.flatMap((m) => blocosDe(m.content)).map((b) => b.type === 'document' && b.source?.type === 'base64'
      ? { type: 'file', file: { filename: `${String(b.title ?? 'documento').slice(0, 60)}.pdf`, file_data: `data:${b.source.media_type};base64,${b.source.data}` } }
      : { type: 'text', text: String(b.text ?? '') })
    const j = await chamar(fetcher, 'https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelo, max_completion_tokens: p.max_tokens,
        messages: [{ role: 'system', content: String(p.system ?? '') + (esquema ? instrucaoJson(esquema) : '') }, { role: 'user', content: partes }],
        ...(esquema ? { response_format: { type: 'json_object' } } : {}),
      }),
    }, PROVEDORES.openai.nome)
    const escolha = j?.choices?.[0]
    const msg = escolha?.message ?? {}
    return {
      model: j?.model ?? modelo,
      stop_reason: msg.refusal ? 'refusal' : escolha?.finish_reason === 'length' ? 'max_tokens' : 'end_turn',
      parsed_output: msg.refusal ? null : extrairJson(msg.content),
      usage: { input_tokens: j?.usage?.prompt_tokens ?? 0, output_tokens: j?.usage?.completion_tokens ?? 0 },
    }
  } } } }
}

function clienteGemini({ chave, modelo, fetcher }) {
  return { beta: { messages: { parse: async (p) => {
    const esquema = p.output_config?.format?.schema
    const partes = p.messages.flatMap((m) => blocosDe(m.content)).map((b) => b.type === 'document' && b.source?.type === 'base64'
      ? { inlineData: { mimeType: b.source.media_type, data: b.source.data } }
      : { text: String(b.text ?? '') })
    const j = await geminiGerar(fetcher, chave, modelo, {
      systemInstruction: { parts: [{ text: String(p.system ?? '') + (esquema ? instrucaoJson(esquema) : '') }] },
      contents: [{ role: 'user', parts: partes }],
      generationConfig: { maxOutputTokens: p.max_tokens, ...(esquema ? { responseMimeType: 'application/json' } : {}) },
    })
    const c = j?.candidates?.[0]
    const texto = (c?.content?.parts ?? []).map((x) => x.text ?? '').join('')
    const bloqueado = !c || c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT' || j?.promptFeedback?.blockReason
    return {
      model: j?.modelVersion ?? modelo,
      stop_reason: bloqueado ? 'refusal' : c.finishReason === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn',
      parsed_output: bloqueado ? null : extrairJson(texto),
      usage: { input_tokens: j?.usageMetadata?.promptTokenCount ?? 0, output_tokens: j?.usageMetadata?.candidatesTokenCount ?? 0 },
    }
  } } } }
}

/** Cliente com a interface `beta.messages.parse` para o provedor do cliente. O modelo do cliente substitui o nosso. */
export function criarClienteIA({ provedor, chave, modelo, fetcher = fetch, pausa, modelosPermitidos }) {
  const m = MODELO_VALIDO.test(modelo ?? '') ? modelo : PROVEDORES[provedor]?.modeloPadrao
  if (provedor === 'openai' || provedor === 'google') {
    const criar = (mm) => (provedor === 'openai' ? clienteOpenAI : clienteGemini)({ chave, modelo: mm, fetcher })
    return { beta: { messages: { parse: (p) => comAlternativa({ provedor, chave, modelo: m, fetcher, pausa, modelosPermitidos }, (mm) => criar(mm).beta.messages.parse(p)) } } }
  }
  if (provedor === 'fila') return clienteFila({ chave, fetcher })
  if (provedor === 'anthropic') {
    const sdk = new Anthropic({ apiKey: chave, timeout: 270_000, maxRetries: 1 })
    return { beta: { messages: { parse: (p) => sdk.beta.messages.parse({ ...p, ...(modelosPermitidos ? { fallbacks: undefined } : {}), model: m }) } } }
  }
  throw erro(400, 'Provedor inválido')
}

/** Chave ativa da organização (já decifrada), ou null. `banco` usa a chave de serviço. */
export async function chaveAtiva({ banco, org, segredo }) {
  const r = await banco(`ia_chaves_cliente?org_id=eq.${org}&ativa=is.true&select=provedor,modelo,cifrada`)
  const linha = (await r.json().catch(() => []))?.[0]
  if (!linha) return null
  try { return { provedor: linha.provedor, modelo: linha.modelo, chave: decifrar(linha.cifrada, segredo) } } catch {
    throw erro(400, 'A chave de IA da organização precisa ser cadastrada de novo no botão "Minha IA".')
  }
}

/**
 * POST /api/agentes?agente=chave&org=…  { provedor, chave, modelo? } — cadastra (ou troca) e ativa a chave.
 * Só dono ou administrador. A chave é testada no provedor antes de salvar.
 */
export async function atenderChave({ req, res, org, usuario, banco, segredo, fetcher = fetch, excedeuLimite }) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' })
  const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {})
  const acao = String(corpo.acao ?? 'salvar')
  const provedor = String(corpo.provedor ?? '')
  if (!PROVEDORES_CLIENTE.includes(provedor)) return res.status(400).json({ error: 'Escolha Claude, Gemini ou ChatGPT.' })
  if (excedeuLimite?.('ia-chave', usuario, 20, 10 * 60_000)) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' })

  const papel = (await (await banco(`memberships?org_id=eq.${org}&user_id=eq.${usuario}&select=papel`)).json())?.[0]?.papel
  if (papel !== 'owner' && papel !== 'admin') return res.status(403).json({ error: 'Só o dono ou um administrador muda a IA da organização.' })

  // Modelos disponíveis para a chave já salva (para trocar o modelo sem colar a chave de novo).
  if (acao === 'modelos' || acao === 'modelo' || acao === 'diagnosticar') {
    const linha = (await (await banco(`ia_chaves_cliente?org_id=eq.${org}&provedor=eq.${provedor}&select=cifrada,modelo`)).json())?.[0]
    if (!linha) return res.status(404).json({ error: 'Chave não cadastrada para este provedor.' })
    let chaveSalva
    try { chaveSalva = decifrar(linha.cifrada, segredo) } catch { return res.status(400).json({ error: 'Cadastre a chave de novo.' }) }
    const modelos = await testarChave({ provedor, chave: chaveSalva, fetcher })
    if (acao === 'diagnosticar') {
      const achado = await encontrarModelo({ provedor, chave: chaveSalva, lista: modelos, preferido: linha.modelo, fetcher })
      if (achado.modelo && achado.modelo !== linha.modelo) {
        await banco(`ia_chaves_cliente?org_id=eq.${org}&provedor=eq.${provedor}`, { metodo: 'PATCH', corpo: { modelo: achado.modelo, updated_at: new Date().toISOString() }, prefer: 'return=minimal' })
      }
      return res.status(200).json({ ok: !!achado.modelo, modelo: achado.modelo ?? linha.modelo, trocou: !!achado.modelo && achado.modelo !== linha.modelo, resultados: achado.resultados })
    }
    if (acao === 'modelos') return res.status(200).json({ modelos, atual: linha.modelo, sugerido: escolherModelo(provedor, modelos) })
    const novo = String(corpo.modelo ?? '').trim()
    if (!MODELO_VALIDO.test(novo) || (modelos.length && !modelos.includes(novo))) return res.status(400).json({ error: 'Escolha um modelo da lista.' })
    await banco(`ia_chaves_cliente?org_id=eq.${org}&provedor=eq.${provedor}`, { metodo: 'PATCH', corpo: { modelo: novo, updated_at: new Date().toISOString() }, prefer: 'return=minimal' })
    return res.status(200).json({ ok: true, modelo: novo })
  }

  const chaveDigitada = String(corpo.chave ?? '').trim()
  if (!PROVEDORES[provedor].formato.test(chaveDigitada)) return res.status(400).json({ error: `Isto não parece uma chave de API da ${PROVEDORES[provedor].nome}. Copie a chave inteira do painel do provedor.` })
  // Google Cloud: ID do projeto (ex.: meu-projeto-123) e região (ex.: us-central1), para chaves de conta de serviço.
  const projeto = provedor === 'google' ? String(corpo.projeto ?? '').trim().toLowerCase() : ''
  const regiao = provedor === 'google' ? String(corpo.regiao ?? '').trim().toLowerCase() : ''
  if (projeto && !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projeto)) return res.status(400).json({ error: 'ID do projeto inválido. Use o ID do Google Cloud (letras minúsculas, números e hífen), não o nome nem o número.' })
  if (regiao && !/^(global|[a-z]+-[a-z]+\d)$/.test(regiao)) return res.status(400).json({ error: 'Região inválida. Exemplos: global, us-central1, southamerica-east1.' })
  const chave = projeto ? `${chaveDigitada}|${projeto}|${regiao}` : chaveDigitada
  const pedido = String(corpo.modelo ?? '').trim()
  if (pedido && !MODELO_VALIDO.test(pedido)) return res.status(400).json({ error: 'Nome de modelo inválido.' })

  const modelos = await testarChave({ provedor, chave, fetcher })
  // Modelo: o primeiro que responde de verdade a um pedido mínimo (estáveis e "flash" primeiro).
  const achado = await encontrarModelo({ provedor, chave, lista: modelos.length ? modelos : [pedido || PROVEDORES[provedor].modeloPadrao], preferido: pedido, fetcher })
  if (!achado.modelo) {
    const detalhes = achado.resultados.map((r) => `${r.modelo}: ${r.erro}`).join(' | ')
    return res.status(400).json({ error: `Não foi possível confirmar a conexão com ${PROVEDORES[provedor].nome}. ${detalhes}`, teste: achado.resultados })
  }
  const modelo = achado.modelo ?? (pedido && (!modelos.length || modelos.includes(pedido)) ? pedido : escolherModelo(provedor, modelos))
  await banco(`ia_chaves_cliente?org_id=eq.${org}&ativa=is.true`, { metodo: 'PATCH', corpo: { ativa: false, updated_at: new Date().toISOString() }, prefer: 'return=minimal' })
  await banco('ia_chaves_cliente?on_conflict=org_id,provedor', { metodo: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', corpo: {
    org_id: org, provedor, modelo, cifrada: cifrar(chave, segredo), final: chaveDigitada.slice(-4), ativa: true, created_by: usuario, updated_at: new Date().toISOString(),
  } })
  return res.status(200).json({ ok: true, provedor, modelo, final: chaveDigitada.slice(-4), modelos, funcionou: !!achado.modelo, teste: achado.resultados, projeto: projeto || null })
}

// ---------- anexos do chat (PDF, imagem ou texto) ----------
const TIPOS_ANEXO = /^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/(plain|csv|markdown))$/
/** Valida e normaliza os anexos vindos do navegador: até 4 arquivos, 3 MB no total. */
export function lerAnexos(lista) {
  const anexos = (Array.isArray(lista) ? lista : []).slice(0, 4).map((a) => ({ nome: String(a?.nome ?? 'arquivo').slice(0, 120), tipo: String(a?.tipo ?? ''), dados: String(a?.dados ?? '') }))
  for (const a of anexos) {
    if (!TIPOS_ANEXO.test(a.tipo)) throw erro(400, `Tipo de arquivo não aceito: ${a.nome}. Envie PDF, imagem (PNG, JPG, WEBP) ou texto.`)
    if (!/^[A-Za-z0-9+/=]+$/.test(a.dados)) throw erro(400, `Arquivo inválido: ${a.nome}.`)
  }
  if (anexos.reduce((t, a) => t + a.dados.length * 0.75, 0) > 3 * 1024 * 1024) throw erro(400, 'Os anexos passam de 3 MB. Envie arquivos menores.')
  return anexos
}
const textoDoAnexo = (a) => `Arquivo anexado "${a.nome}":\n${Buffer.from(a.dados, 'base64').toString('utf8').slice(0, 60000)}`

export function partesAnthropic(texto, anexos) {
  return [
    ...anexos.map((a) => a.tipo === 'application/pdf' ? { type: 'document', title: a.nome, source: { type: 'base64', media_type: a.tipo, data: a.dados } }
      : a.tipo.startsWith('image/') ? { type: 'image', source: { type: 'base64', media_type: a.tipo, data: a.dados } } : { type: 'text', text: textoDoAnexo(a) }),
    { type: 'text', text: texto },
  ]
}
export function partesOpenAI(texto, anexos) {
  return [
    ...anexos.map((a) => a.tipo === 'application/pdf' ? { type: 'file', file: { filename: a.nome, file_data: `data:${a.tipo};base64,${a.dados}` } }
      : a.tipo.startsWith('image/') ? { type: 'image_url', image_url: { url: `data:${a.tipo};base64,${a.dados}` } } : { type: 'text', text: textoDoAnexo(a) }),
    { type: 'text', text: texto },
  ]
}
export function partesGemini(texto, anexos) {
  return [...anexos.map((a) => a.tipo.startsWith('text/') ? { text: textoDoAnexo(a) } : { inlineData: { mimeType: a.tipo, data: a.dados } }), { text: texto }]
}

/**
 * Conversa (texto livre) com a IA do cliente, para o chat "Minha IA".
 * mensagens: [{ papel: 'usuario' | 'ia', texto }]. Devolve { texto, modelo, entrada, saida }.
 */
export async function conversarIA({ provedor, chave, modelo, sistema, mensagens, anexos = [], fetcher = fetch, maxTokens = 4000, pausa, modelosPermitidos, respostaRapida = false }) {
  if (provedor === 'fila') {
    const fila = lerFila(chave)
    const lista = alternar(mensagens)
    const r = await naFila(fila, async (e) => {
      if (e.servico === 'google') return conversarUmaVez({ provedor: 'google', chave: e.chave, modelo: e.modelo, sistema, mensagens: lista, anexos, fetcher, maxTokens, respostaRapida })
      if (anexos.some((a) => !a.tipo.startsWith('text/'))) throw pular('não lê PDF nem imagem')
      const ultima = lista.length - 1
      const c = await chatCompat(e, { sistema, maxTokens, fetcher, mensagens: lista.map((x, i) => ({ role: x.papel === 'ia' ? 'assistant' : 'user', content: i === ultima && anexos.length ? [...anexos.map(textoDoAnexo), x.texto].join('\n\n') : x.texto })) })
      if (!c.texto) throw pular('resposta vazia')
      return { texto: c.texto, modelo: `${e.servico}:${c.modelo}`, entrada: c.entrada, saida: c.saida }
    })
    return { ...r, trocouModelo: null }
  }
  const m0 = MODELO_VALIDO.test(modelo ?? '') ? modelo : PROVEDORES[provedor]?.modeloPadrao
  const r = await comAlternativa({ provedor, chave, modelo: m0, fetcher, pausa, modelosPermitidos }, (mm) => conversarUmaVez({ provedor, chave, modelo: mm, sistema, mensagens: alternar(mensagens), anexos, fetcher, maxTokens, respostaRapida }))
  return { ...r, modelo: r.modelo ?? r.modeloUsado, trocouModelo: r.modeloUsado !== m0 ? r.modeloUsado : null }
}

async function conversarUmaVez({ provedor, chave, modelo, sistema, mensagens, anexos = [], fetcher = fetch, maxTokens = 4000, respostaRapida }) {
  // Os anexos vão junto da última mensagem do usuário.
  const ultima = mensagens.length - 1
  const m = MODELO_VALIDO.test(modelo ?? '') ? modelo : PROVEDORES[provedor]?.modeloPadrao
  const lista = mensagens.map((x) => ({ papel: x.papel === 'ia' ? 'ia' : 'usuario', texto: String(x.texto ?? '') }))
  if (provedor === 'anthropic') {
    const j = await chamar(fetcher, 'https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m, max_tokens: maxTokens, system: sistema, messages: lista.map((x, i) => ({ role: x.papel === 'ia' ? 'assistant' : 'user', content: i === ultima && anexos.length ? partesAnthropic(x.texto, anexos) : x.texto })) }),
    }, PROVEDORES.anthropic.nome)
    return { texto: (j?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(), modelo: j?.model ?? m, entrada: j?.usage?.input_tokens ?? 0, saida: j?.usage?.output_tokens ?? 0 }
  }
  if (provedor === 'openai') {
    const j = await chamar(fetcher, 'https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m, max_completion_tokens: maxTokens, messages: [{ role: 'system', content: sistema }, ...lista.map((x, i) => ({ role: x.papel === 'ia' ? 'assistant' : 'user', content: i === ultima && anexos.length ? partesOpenAI(x.texto, anexos) : x.texto }))] }),
    }, PROVEDORES.openai.nome)
    const msg = j?.choices?.[0]?.message ?? {}
    return { texto: String(msg.refusal ?? msg.content ?? '').trim(), modelo: j?.model ?? m, entrada: j?.usage?.prompt_tokens ?? 0, saida: j?.usage?.completion_tokens ?? 0 }
  }
  if (provedor === 'google') {
    const j = await geminiGerar(fetcher, chave, m, {
      systemInstruction: { parts: [{ text: sistema }] },
      contents: lista.map((x, i) => ({ role: x.papel === 'ia' ? 'model' : 'user', parts: i === ultima && anexos.length ? partesGemini(x.texto, anexos) : [{ text: x.texto }] })),
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(respostaRapida && m === 'gemini-3.6-flash' ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } } : {}),
      },
    }, { tempoMs: maxTokens <= 64 ? 20_000 : undefined })
    const c = j?.candidates?.[0]
    return { texto: (c?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim(), modelo: j?.modelVersion ?? m, entrada: j?.usageMetadata?.promptTokenCount ?? 0, saida: j?.usageMetadata?.candidatesTokenCount ?? 0 }
  }
  throw erro(400, 'Provedor inválido')
}

/**
 * Transcreve o áudio gravado no navegador com a IA do cliente (Gemini ou ChatGPT). O Claude não recebe áudio:
 * nesse caso a tela usa o reconhecimento de voz do próprio navegador.
 */
export async function transcreverAudio({ provedor, chave, modelo, audio, tipo, fetcher = fetch, pausa, modelosPermitidos }) {
  if (!/^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac)(;.*)?$/.test(String(tipo))) throw erro(400, 'Formato de áudio não aceito.')
  if (!/^[A-Za-z0-9+/=]+$/.test(String(audio)) || audio.length * 0.75 > 3 * 1024 * 1024) throw erro(400, 'Áudio inválido ou longo demais (até cerca de 2 minutos).')
  const mime = String(tipo).split(';')[0]
  if (provedor === 'fila') {
    const g = lerFila(chave).find((e) => e.servico === 'google')
    if (!g) throw Object.assign(erro(400, 'A sua IA não transcreve áudio. Usando o microfone do navegador.'), { semAudio: true })
    return transcreverAudio({ provedor: 'google', chave: g.chave, modelo: g.modelo, audio, tipo, fetcher, pausa })
  }
  if (provedor === 'google') {
    // Voz precisa ser rápida: começa num "flash" estável (não no modelo da conversa) e desiste em ~45 s.
    const m0 = modelosPermitidos || (/flash/i.test(modelo ?? '') && !/preview|exp/i.test(modelo)) ? modelo : 'gemini-2.5-flash'
    const r = await comAlternativa({ provedor, chave, modelo: m0, fetcher, pausa: pausa ?? 0, prazoTotal: 40_000, modelosPermitidos }, async (mm) => {
      const j = await geminiGerar(fetcher, chave, mm, {
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data: audio } }, { text: 'Transcreva fielmente o que foi falado neste áudio, em português do Brasil. Responda somente com o texto falado, sem comentários, sem aspas e sem descrever sons. Se não houver fala, responda vazio.' }] }],
        generationConfig: { maxOutputTokens: 2000, temperature: 0 },
      }, { tempoMs: 20_000 })
      return { texto: (j?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim() }
    })
    return r.texto
  }
  if (provedor === 'openai') {
    for (const m of ['gpt-4o-mini-transcribe', 'whisper-1']) {
      if (modelosPermitidos && !modelosPermitidos.includes(m)) continue
      const form = new FormData()
      form.append('file', new Blob([Buffer.from(audio, 'base64')], { type: mime }), `fala.${mime.split('/')[1] === 'mp4' ? 'm4a' : mime.split('/')[1]}`)
      form.append('model', m)
      form.append('language', 'pt')
      try {
        const j = await chamar(fetcher, 'https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${chave}` }, body: form }, PROVEDORES.openai.nome)
        return String(j?.text ?? '').trim()
      } catch (e) { if (!e.sobrecarga || m === 'whisper-1') throw e }
    }
  }
  throw Object.assign(erro(400, 'A sua IA não transcreve áudio. Usando o microfone do navegador.'), { semAudio: true })
}
