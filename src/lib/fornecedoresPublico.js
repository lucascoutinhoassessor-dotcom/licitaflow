// Use para respostas novas, cache e leituras legadas. Não copie diagnósticos de fonte.
const nomes = { web: 'Pesquisa na internet', governo: 'Painel de Preços (Compras.gov.br)', receita: 'Receita Federal (BrasilAPI)' }
const indisponivel = 'Não foi possível consultar esta fonte agora. Se houver resultados de outras fontes, eles aparecem abaixo.'
const estados = {
  falhou: indisponivel,
  sem_ia: indisponivel,
  nao_liberada: 'Esta fonte não está disponível para a sua conta.',
  nao_aplicavel: 'Esta fonte não se aplica à pesquisa.',
}
const contagens = {
  web: /^\d{1,6} fornecedor\(es\) em \d{1,6} página\(s\) consultada\(s\)\.$/,
  governo: /^\d{1,6} empresa\(s\) com vendas ao governo\.$/,
  receita: /^(?:\d{1,6} CNPJ\(s\) conferido\(s\)\.|CNPJ (?:ATIVA|BAIXADA|SUSPENSA|INAPTA|NULA))$/i,
}
const fontePublica = (f) => {
  if (!f || !Object.hasOwn(nomes, f.id)) return null
  const status = f.status === 'consultada' || Object.hasOwn(estados, f.status) ? f.status : 'falhou'
  const detalhe = status === 'consultada'
    ? contagens[f.id].test(f.detalhe) ? f.detalhe : 'Consulta concluída.'
    : f.id === 'governo' && status === 'nao_aplicavel' ? 'Sem itens com código do catálogo nesta pesquisa.' : estados[status]
  return { id: f.id, nome: nomes[f.id], status, detalhe }
}
const rotuloRanking = 'Classificação pela nota calculada.'
const avisosPublicos = (avisos) => [...new Set(avisos.filter(a => typeof a === 'string').flatMap(a => {
  if (/^(?:Ranking pela nota calculada|Classificação pela nota calculada|A IA não respondeu agora: o ranking)/.test(a)) return [rotuloRanking]
  if (/^(?:\d{1,6} item\(ns\) não puderam ser consultados agora\.|Foram considerados os \d{1,6} primeiros itens\.)$/.test(a)) return [a]
  if (a.startsWith('Sem vendas ao governo nos últimos 24 meses:') || a === 'Sem vendas ao governo nos últimos 24 meses para parte dos itens.') return ['Sem vendas ao governo nos últimos 24 meses para parte dos itens.']
  return []
}))]
// URLs públicas de fabricantes/fontes são distintas das URLs da infraestrutura de IA.
const infra = /(?:^|\.)(?:googleapis\.com|vertexaisearch\.cloud\.google\.com|api\.anthropic\.com|api\.openai\.com|aistudio\.google\.com|openrouter\.ai|api\.groq\.com|api\.mistral\.ai|api\.deepseek\.com|generativelanguage\.google\.com)$/
const segredoNaUrl = /(?:^|[?&#])(?:access_token|refresh_token|api[_-]?key|x-goog-api-key|key|secret|signature|token)=/i
export function urlFornecedoresPublica(valor) {
  if (typeof valor !== 'string') return null
  try {
    const u = new URL(valor)
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || infra.test(u.hostname.toLowerCase().replace(/\.$/, '')) || segredoNaUrl.test(decodeURIComponent(u.search + u.hash))) return null
    return valor
  } catch { return null }
}
export function resultadoFornecedoresPublico(resultado) {
  if (!resultado || typeof resultado !== 'object') return resultado
  const campos = ['versao', 'modo', 'gerado_em', 'periodo', 'chave_cache', 'itens', 'fornecedores', 'externos', 'links', 'fontes',
    'interpretacao', 'resumo', 'marcas_sugeridas', 'estrategia', 'mensagem_cotacao', 'mensagem_cotacao_en', 'avisos', 'com_ia']
  const r = Object.fromEntries(campos.filter(k => Object.hasOwn(resultado, k)).map(k => [k, resultado[k]]))
  if (Array.isArray(r.fontes)) r.fontes = r.fontes.map(fontePublica).filter(Boolean)
  if (Array.isArray(r.avisos)) r.avisos = avisosPublicos(r.avisos)
  if (Array.isArray(r.externos)) r.externos = r.externos.map(f => {
    const site = urlFornecedoresPublica(f?.site), fonte_url = urlFornecedoresPublica(f?.fonte_url)
    const { modelo: _modelo, provedor: _provedor, diagnostico: _diagnostico, ...publico } = f ?? {}
    return { ...publico, site, fonte_url, fonte_na_busca: !!fonte_url && f.fonte_na_busca,
      ...(!site && !fonte_url ? { link: null, verificacao: { ...f?.verificacao, link: 'nao_verificado' } } : {}) }
  })
  if (Array.isArray(r.links)) r.links = r.links.flatMap(l => {
    const url = urlFornecedoresPublica(l?.url)
    return url ? [{ fonte: l.fonte, nome: l.nome, escopo: l.escopo, idioma: l.idioma, url, motivo: 'Pesquisa aberta no navegador.', traduzido: l.traduzido }] : []
  })
  return r
}
export function buscaFornecedoresPublica(busca) {
  if (!busca || typeof busca !== 'object') return busca
  const { id, titulo, pedido, uf, processo_id, controle, itens, resultado, created_at, modo, org_id, created_by } = busca
  return { id, titulo, pedido, uf, processo_id, controle, itens, resultado: resultadoFornecedoresPublico(resultado),
    created_at, modo, org_id, created_by }
}
