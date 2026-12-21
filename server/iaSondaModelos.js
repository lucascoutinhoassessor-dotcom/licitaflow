// Sonda de metadados do provedor; não importa o cliente gerador e não consulta Vertex.
const ENDERECO = 'https://generativelanguage.googleapis.com/v1beta/models'
const LIMITE_PAGINAS = 6
const LIMITE_BYTES = 256 * 1024
const ROTULO_MODELO = /^models\/gemini-[A-Za-z0-9._-]{1,91}$/
const PAGINA_VALIDA = /^[A-Za-z0-9._~+\/=-]{1,2048}$/

const resultado = (estado, extra = {}) => ({
  estado, provedor:'google', somenteMetadados:true,
  verticeVerificado:false, geracaoVerificada:false, gratuidadeVerificada:false, modelos:[],
  ...extra,
})
const objeto = (x) => !!x && typeof x === 'object' && !Array.isArray(x)

export function estadoSondaGemini(estado) {
  return resultado(estado)
}

async function lerJsonLimitado(resposta) {
  const tamanho = Number(resposta.headers?.get('content-length'))
  if (Number.isFinite(tamanho) && tamanho > LIMITE_BYTES) {
    await resposta.body?.cancel().catch(() => {})
    throw Error('limite')
  }
  const leitor = resposta.body?.getReader()
  if (!leitor) throw Error('corpo')
  const decoder = new TextDecoder('utf-8', { fatal:true })
  let lidos = 0
  let texto = ''
  try {
    for (;;) {
      const { done, value } = await leitor.read()
      if (done) break
      lidos += value.byteLength
      if (lidos > LIMITE_BYTES) throw Error('limite')
      texto += decoder.decode(value,{stream:true})
    }
    return JSON.parse(texto + decoder.decode())
  } catch (e) {
    await leitor.cancel().catch(() => {})
    throw e
  } finally {
    leitor.releaseLock()
  }
}

export async function sondarGeminiDeveloper({ chave, modelo, fetcher = fetch }) {
  if (typeof chave !== 'string' || !chave.trim()) return resultado('credencial_indisponivel')
  // A configuração legada acrescenta |projeto|região quando indica Vertex. O sufixo não prova
  // qual modo efetivamente responde e a sonda não tenta descobrir via geração nem trocar de API.
  const partes = chave.split('|')
  if (partes.slice(1).some(Boolean)) return resultado('vertex_nao_verificado', { origem:'configuracao_vertex_indicada' })
  const soChave = partes[0]
  if (!/^([A-Za-z0-9_-]{30,60}|AQ\.[A-Za-z0-9_.-]{20,400})$/.test(soChave)) return resultado('credencial_indisponivel')
  const encontrados = new Set()
  const cursores = new Set()
  const signal = AbortSignal.timeout(12_000)
  let cursor
  for (let pagina = 0; pagina < LIMITE_PAGINAS; pagina++) {
    const url = new URL(ENDERECO)
    url.searchParams.set('pageSize','50')
    if (cursor) url.searchParams.set('pageToken',cursor)
    let resposta
    try {
      resposta = await fetcher(url.href, { method:'GET', headers:{'x-goog-api-key':soChave, Accept:'application/json'}, signal, redirect:'error', cache:'no-store' })
    } catch {
      return resultado('transporte_indisponivel', { origem:'gemini_developer' })
    }
    const http = resposta.status
    if (http !== 200) {
      // Não propagar mensagens, conteúdo ou cabeçalhos do erro da plataforma externa.
      await resposta.body?.cancel().catch(() => {})
      return resultado(http === 401 || http === 403 ? 'recusado' :
        http === 429 ? 'limite_provedor' :
        http >= 500 ? 'provedor_indisponivel' : 'http_inesperado', { origem:'gemini_developer', http })
    }
    if (!/^application\/(?:json|[A-Za-z0-9.+-]+\+json)(?:\s*;|$)/i.test(resposta.headers.get('content-type') ?? '')) {
      await resposta.body?.cancel().catch(() => {})
      return resultado('resposta_invalida', { origem:'gemini_developer', http })
    }
    let corpo
    try { corpo = await lerJsonLimitado(resposta) }
    catch { return resultado('resposta_invalida', { origem:'gemini_developer', http }) }
    if (!objeto(corpo) || !Array.isArray(corpo.models) || corpo.models.length > 50 ||
      !corpo.models.every(m => objeto(m) && typeof m.name === 'string' && m.name.length <= 120 &&
        Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.every(x => typeof x === 'string')))
      return resultado('resposta_invalida', { origem:'gemini_developer', http })
    for (const m of corpo.models) {
      if (ROTULO_MODELO.test(m.name) && m.supportedGenerationMethods.includes('generateContent')) encontrados.add(m.name.slice(7))
    }
    const proximo = corpo.nextPageToken
    if (proximo === undefined || proximo === '') {
      const modelos = Array.from(encontrados).sort()
      return resultado(modelos.length ? 'catalogo_confirmado' : 'sem_modelos_de_geracao', {
        origem:'gemini_developer', http, modelos, catalogoCompleto:true, modeloConfiguradoEncontrado:modelos.includes(modelo),
      })
    }
    if (typeof proximo !== 'string' || !PAGINA_VALIDA.test(proximo) || cursores.has(proximo))
      return resultado('catalogo_incompleto', { origem:'gemini_developer', http })
    cursores.add(proximo)
    cursor = proximo
  }
  return resultado('catalogo_incompleto', { origem:'gemini_developer', http:200 })
}
