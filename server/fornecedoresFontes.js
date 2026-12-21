import { urlFornecedoresPublica } from '../src/lib/fornecedoresPublico.js'
// Fontes da IA de Fornecedores, além das vendas ao governo (fornecedoresIA.js).
// Cada fonte declara se está INTEGRADA (o servidor consulta e traz dados) ou se é só LINK (o servidor monta a
// pesquisa no site, sem trazer dados: não há API pública ou autorizada). Nada aqui simula resultado.
//
// Integradas:
//   - web: pesquisa na internet feita pela IA dos agentes com a busca do provedor (Gemini + Google Search, ou
//     Claude + web search). Liberação própria no master ("recurso-fornecedores-web"), porque o provedor cobra.
//   - receita: dados públicos do CNPJ (BrasilAPI) para conferir CNPJs achados na internet.
//   - cambio: PTAX do Banco Central (dados abertos, sem chave).
//   - links: cada link encontrado é aberto pelo servidor para saber se responde (data da conferência).
// Só link: Mercado Livre (a API de busca exige credencial desde 2025: responde 403), Alibaba, Made-in-China,
//   Global Sources, DHgate, IndiaMART, 1688, AliExpress, Europages e Google.
// Nova fonte: acrescente em FONTES (e, se integrada, a consulta e o teste).
import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'
import { createHash } from 'node:crypto'
import { emCache } from './protecao.js'
import { geminiGerar, ordenarParaTeste, testarChave, textoCota } from './iaCliente.js'

const DIA = 86_400_000
const limpar = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })

/** Modos de pesquisa (a tela usa os mesmos ids). */
export const MODOS = {
  inteligente: { nome: 'Pesquisa inteligente', governo: true, web: 'ambos', links: 'ambos' },
  nacionais: { nome: 'Fornecedores nacionais', governo: true, web: 'nacional', links: 'nacional' },
  internacionais: { nome: 'Fornecedores internacionais', governo: false, web: 'internacional', links: 'internacional' },
  fabricantes: { nome: 'Fabricantes diretos', governo: true, web: 'ambos', links: 'ambos', tipos: ['fabricante', 'industria', 'oem_odm'] },
  distribuidores: { nome: 'Distribuidores e atacadistas', governo: true, web: 'nacional', links: 'nacional', tipos: ['distribuidor', 'atacadista', 'importador', 'representante'] },
  com_historico: { nome: 'Com histórico licitatório', governo: true, web: null, links: null },
  sem_historico: { nome: 'Sem histórico licitatório identificado', governo: true, web: 'nacional', links: 'nacional', semHistorico: true },
  importacao: { nome: 'Pesquisa para importação', governo: false, web: 'internacional', links: 'internacional', importacao: true },
  produto: { nome: 'Por produto', governo: true, web: 'ambos', links: 'ambos' },
  especificacao: { nome: 'Por especificação técnica', governo: true, web: 'ambos', links: 'ambos', foco: 'Respeite cada especificação técnica obrigatória; descarte quem não atende.' },
  marca_modelo: { nome: 'Por marca e modelo', governo: true, web: 'ambos', links: 'ambos', foco: 'Procure o fabricante da marca/modelo, distribuidores autorizados e equivalentes técnicos.' },
  oportunidade: { nome: 'Por oportunidade de licitação', governo: true, web: 'nacional', links: 'nacional' },
  cnpj: { nome: 'Por CNPJ ou razão social', governo: false, web: 'nacional', links: null, cnpj: true },
}
export const modoValido = (m) => (Object.hasOwn(MODOS, m) ? m : 'inteligente')

export const TIPOS = ['fabricante', 'industria', 'distribuidor', 'atacadista', 'importador', 'exportador', 'representante', 'revenda', 'regional', 'materia_prima', 'sob_demanda', 'oem_odm', 'marketplace_b2b', 'indefinido']

const enc = encodeURIComponent
const mais = (s) => enc(s).replace(/%20/g, '+')
/** Catálogo de fontes. tipo 'integrada' = o servidor consulta; 'link' = só abre a pesquisa no site. */
export const FONTES = [
  { id: 'governo', nome: 'Painel de Preços (Compras.gov.br)', escopo: 'nacional', tipo: 'integrada', descricao: 'Quem vendeu o item ao governo nos últimos 24 meses, pelo código do catálogo.' },
  { id: 'receita', nome: 'Receita Federal (BrasilAPI)', escopo: 'nacional', tipo: 'integrada', descricao: 'Situação, porte, sede, atividade e contatos públicos do CNPJ.' },
  { id: 'web', nome: 'Internet (IA com busca do provedor)', escopo: 'ambos', tipo: 'integrada', descricao: 'Sites de fabricantes, distribuidores, catálogos, diretórios e marketplaces B2B encontrados pela busca do provedor de IA.' },
  { id: 'mercadolivre', nome: 'Mercado Livre', escopo: 'nacional', tipo: 'link', idioma: 'pt', motivo: 'A API de busca exige credencial do Mercado Livre.', url: (t) => `https://lista.mercadolivre.com.br/${enc(t.pt.replace(/\s+/g, '-'))}` },
  { id: 'google_br', nome: 'Google (fabricantes no Brasil)', escopo: 'nacional', tipo: 'link', idioma: 'pt', motivo: 'Pesquisa aberta no navegador.', url: (t) => `https://www.google.com/search?q=${mais(`${t.pt} fabricante OR distribuidor CNPJ`)}` },
  { id: 'alibaba', nome: 'Alibaba', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Sem API pública de busca.', url: (t) => `https://www.alibaba.com/trade/search?SearchText=${mais(t.en)}` },
  { id: 'made_in_china', nome: 'Made-in-China', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Sem API pública de busca.', url: (t) => `https://www.made-in-china.com/multi-search/${mais(t.en)}/F1/` },
  { id: 'global_sources', nome: 'Global Sources', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Sem API pública de busca.', url: (t) => `https://www.globalsources.com/searchList/products?keyWord=${mais(t.en)}` },
  { id: 'dhgate', nome: 'DHgate', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Sem API pública de busca.', url: (t) => `https://www.dhgate.com/wholesale/search.do?searchkey=${mais(t.en)}` },
  { id: 'indiamart', nome: 'IndiaMART', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Sem API pública de busca.', url: (t) => `https://dir.indiamart.com/search.mp?ss=${mais(t.en)}` },
  { id: '1688', nome: '1688 (atacado na China)', escopo: 'internacional', tipo: 'link', idioma: 'zh', motivo: 'Sem API pública; site em chinês.', url: (t) => `https://s.1688.com/selloffer/offer_search.htm?charset=utf8&keywords=${enc(t.zh || t.en)}` },
  { id: 'aliexpress', nome: 'AliExpress', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Varejo internacional; útil para amostras e preço de referência.', url: (t) => `https://www.aliexpress.com/wholesale?SearchText=${mais(t.en)}` },
  { id: 'europages', nome: 'Europages (fabricantes europeus)', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Diretório sem API pública.', url: (t) => `https://www.europages.co.uk/en/search?q=${mais(t.en)}` },
  { id: 'google_global', nome: 'Google (manufacturers)', escopo: 'internacional', tipo: 'link', idioma: 'en', motivo: 'Pesquisa aberta no navegador.', url: (t) => `https://www.google.com/search?q=${mais(`${t.en} manufacturer supplier export`)}` },
]

/** Links de pesquisa externa para o escopo (nacional, internacional ou ambos). */
export function linksExternos(termos, escopo) {
  if (!escopo) return []
  const t = { pt: limpar(termos?.pt, 120), en: limpar(termos?.en || termos?.pt, 120), zh: limpar(termos?.zh, 60) }
  if (!t.pt && !t.en) return []
  return FONTES.filter((f) => f.tipo === 'link' && (escopo === 'ambos' || f.escopo === escopo))
    .map((f) => ({ fonte: f.id, nome: f.nome, escopo: f.escopo, idioma: f.idioma, url: f.url(t), motivo: f.motivo, traduzido: f.idioma === 'pt' || (f.idioma === 'en' ? !!termos?.en : !!termos?.zh) }))
}

// --- Interpretação do pedido em linguagem natural ---------------------------------------------------------
const OBJ = (props) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props })
const TEXTOS = { type: 'array', items: { type: 'string' } }
const NULO = (t) => ({ anyOf: [t, { type: 'null' }] })
export const ESQUEMA_INTERPRETACAO = OBJ({
  produto: { type: 'string', description: 'Nome curto do produto ou serviço, em português.' },
  termos_pt: { ...TEXTOS, description: 'Até 4 termos de busca em português, incluindo sinônimos comerciais.' },
  termos_en: { ...TEXTOS, description: 'Até 4 termos de busca em inglês, como fornecedores estrangeiros anunciam.' },
  termos_zh: { ...TEXTOS, description: 'Até 2 termos em chinês simplificado (para o 1688).' },
  especificacoes: { ...TEXTOS, description: 'Características técnicas obrigatórias citadas (tensão, medidas, material, norma).' },
  quantidade: NULO({ type: 'number' }),
  unidade: NULO({ type: 'string' }),
  marca_modelo: NULO({ type: 'string' }),
  tipos: { type: 'array', items: { type: 'string', enum: TIPOS }, description: 'Tipos de fornecedor que o usuário quer.' },
  escopo: { type: 'string', enum: ['nacional', 'internacional', 'ambos'] },
  sem_historico: { type: 'boolean', description: 'true se o usuário quer fornecedores que nunca participaram de licitações.' },
  mais_barato: { type: 'boolean', description: 'true se pede alternativas mais econômicas mantendo a especificação.' },
})

/** Interpretação sem IA: o texto como termo, quantidade pelo número que aparece. */
export function interpretarSemIA(consulta, itens = []) {
  const base = limpar(consulta || itens.map((i) => i.descricao).join('; '), 300)
  const q = /(\d[\d.]*)\s*(unidades?|un\b|unid|pe[çc]as?|p[çc]s?|caixas?|kits?|pares?|metros?|m\b|kg|litros?)/i.exec(base)
  // Sem unidade explícita: o primeiro número seguido de palavra que não é medida ("500 ventiladores", mas não "60 cm").
  const q2 = q ? null : /\b(\d{1,3}(?:\.\d{3})+|\d+)\s+(?!(?:cm|mm|m|v|w|kw|kg|g|l|ml|pol|polegadas?|volts?|watts?|hz|graus?)\b)[a-zà-ú]{3,}/i.exec(base)
  const quantidade = q ? Number(q[1].replace(/\./g, '')) : q2 ? Number(q2[1].replace(/\./g, '')) : itens.find((i) => i.quantidade)?.quantidade ?? null
  const internacional = /\b(china|chin[eê]s|importa|internacional|exterior|estrangeir|índia|india|alibaba)/i.test(base)
  return {
    produto: limpar(base, 120), termos_pt: [limpar(base, 120)], termos_en: [], termos_zh: [], especificacoes: [],
    quantidade: Number.isFinite(quantidade) && quantidade > 0 ? quantidade : null, unidade: q ? q[2].toLowerCase() : null, marca_modelo: null, tipos: [],
    escopo: internacional ? 'internacional' : 'ambos', sem_historico: /nunca participaram|sem hist[óo]rico|n[ãa]o participa/i.test(base), mais_barato: /econ[ôo]mic|mais barat/i.test(base), com_ia: false,
  }
}

export async function interpretarPedido({ consulta, itens = [], cliente, modelo }) {
  const semIA = interpretarSemIA(consulta, itens)
  if (!cliente) return semIA
  try {
    const r = await cliente.beta.messages.parse({
      model: modelo?.modelo ?? 'claude-haiku-5-5', max_tokens: 1200,
      output_config: { format: jsonSchemaOutputFormat(ESQUEMA_INTERPRETACAO) },
      system: 'Você interpreta pedidos de compra de empresas brasileiras que fornecem ao governo. Extraia o produto, sinônimos, traduções comerciais (inglês e chinês simplificado), especificações obrigatórias, quantidade, marca/modelo, tipos de fornecedor e escopo. Não invente especificações que o texto não cita.',
      messages: [{ role: 'user', content: `Pedido: ${limpar(consulta, 1000) || '(sem texto)'}\nItens: ${itens.slice(0, 8).map((i) => `${i.descricao}${i.quantidade ? ` — ${i.quantidade} ${i.unidade ?? ''}` : ''}`).join('; ') || '(nenhum)'}` }],
    })
    const o = r?.parsed_output
    if (!o) return semIA
    const lista = (v, n, max) => (Array.isArray(v) ? v : []).map((x) => limpar(x, max)).filter(Boolean).slice(0, n)
    return {
      produto: limpar(o.produto, 120) || semIA.produto, termos_pt: lista(o.termos_pt, 4, 120).length ? lista(o.termos_pt, 4, 120) : semIA.termos_pt,
      termos_en: lista(o.termos_en, 4, 120), termos_zh: lista(o.termos_zh, 2, 60), especificacoes: lista(o.especificacoes, 10, 160),
      quantidade: Number(o.quantidade) > 0 ? Number(o.quantidade) : semIA.quantidade, unidade: limpar(o.unidade, 30) || semIA.unidade,
      marca_modelo: limpar(o.marca_modelo, 120) || null, tipos: (o.tipos ?? []).filter((t) => TIPOS.includes(t)).slice(0, 6),
      escopo: ['nacional', 'internacional', 'ambos'].includes(o.escopo) ? o.escopo : semIA.escopo, sem_historico: !!o.sem_historico || semIA.sem_historico,
      mais_barato: !!o.mais_barato, com_ia: true,
    }
  } catch { return semIA }
}

// --- Pesquisa na internet pela IA dos agentes ------------------------------------------------------------
const CAMPOS_WEB = ['nome', 'razao_social', 'cnpj', 'id_estrangeiro', 'pais', 'uf', 'cidade', 'site', 'telefone', 'whatsapp', 'email', 'tipo', 'produtos', 'marca_modelo', 'preco', 'moeda', 'moq', 'capacidade', 'prazo', 'exporta_brasil', 'certificacoes', 'fonte_url', 'compatibilidade', 'justificativa']

export function promptWeb({ interpretacao: i, escopo, modo, uf, pedido }) {
  const m = MODOS[modo] ?? MODOS.inteligente
  const onde = escopo === 'nacional' ? 'no Brasil' : escopo === 'internacional' ? 'fora do Brasil (China, Índia, Europa, EUA etc.) que vendam para empresas brasileiras' : 'no Brasil e no exterior'
  return [
    `Pesquise na internet fornecedores ${onde} para: ${i.produto}.`,
    i.especificacoes.length ? `Especificações obrigatórias: ${i.especificacoes.join('; ')}.` : '',
    i.quantidade ? `Quantidade desejada: ${i.quantidade} ${i.unidade ?? ''}.` : '',
    i.marca_modelo ? `Marca/modelo de referência: ${i.marca_modelo}.` : '',
    (m.tipos ?? i.tipos).length ? `Tipos de fornecedor preferidos: ${(m.tipos ?? i.tipos).join(', ')}.` : 'Inclua fabricantes, indústrias, distribuidores, atacadistas, importadores e representantes.',
    uf ? `Local de entrega: ${uf} (Brasil).` : '',
    m.foco ?? '', i.mais_barato ? 'Priorize alternativas mais econômicas que mantenham as especificações.' : '',
    pedido ? `Pedido original do usuário: ${limpar(pedido, 600)}` : '',
    `Termos úteis: ${[...i.termos_pt, ...i.termos_en, ...i.termos_zh].join(' | ')}.`,
    'Use sites oficiais, catálogos, diretórios empresariais, associações e marketplaces B2B (Alibaba, Made-in-China, Global Sources, IndiaMART e similares).',
    'Execute a ferramenta de busca antes de responder. Para cada empresa, use uma página que mostre o produto ou serviço pedido; não use páginas genéricas de pesquisa nem um produto parecido que não atenda às especificações.',
    'Regras: só traga empresas que você encontrou nas páginas da pesquisa. Não invente preço, contato, CNPJ, certificação, MOQ nem capacidade: use null quando a página não informar. Participação em licitações não é requisito.',
    `Responda SOMENTE com um JSON: {"fornecedores":[{${CAMPOS_WEB.map((c) => `"${c}"`).join(',')}}],"mensagem_cotacao_en":"..."} com até 10 fornecedores.`,
    'Campos: tipo ∈ fabricante, industria, distribuidor, atacadista, importador, exportador, representante, revenda, regional, materia_prima, sob_demanda, oem_odm, marketplace_b2b, indefinido; preco = número (preço unitário anunciado) ou null; moeda = código ISO (BRL, USD, CNY, EUR); moq = número ou null; exporta_brasil = true/false/null; certificacoes = lista; compatibilidade = 0 a 100 (o quanto atende às especificações, sua estimativa); justificativa = 1 frase com o porquê; fonte_url = página onde viu as informações; mensagem_cotacao_en = pedido de cotação curto em inglês com produto, especificações e quantidade.',
  ].filter(Boolean).join('\n')
}

/** Tira o JSON da resposta (às vezes vem entre ```json ... ```). */
export function extrairJson(texto) {
  const t = String(texto ?? '')
  const bloco = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)?.[1] ?? t
  const ini = bloco.indexOf('{'), fim = bloco.lastIndexOf('}')
  if (ini < 0 || fim <= ini) return null
  try { return JSON.parse(bloco.slice(ini, fim + 1)) } catch { return null }
}

const URL_OK = (u) => { try { const x = new URL(urlFornecedoresPublica(u) ?? ''); return /^https?:$/.test(x.protocol) && !/^(localhost|127\.|10\.|192\.168\.|0\.)/.test(x.hostname) ? x.toString().slice(0, 500) : null } catch { return null } }
const num = (v) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null }
export const dominio = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase() } catch { return null } }
const dominiosCompartilhados = ['alibaba.com', '1688.com', 'aliexpress.com', 'made-in-china.com', 'globalsources.com', 'indiamart.com', 'dhgate.com', 'europages.com', 'mercadolivre.com.br', 'mercadolibre.com', 'amazon.com', 'amazon.com.br', 'shopee.com.br']
const enderecoComparavel = (u) => {
  try {
    const x = new URL(u)
    x.hostname = dominio(u)
    x.hash = ''
    return x.href
  } catch { return null }
}
function origemWebConfirmada(f, r) {
  const endereco = enderecoComparavel(f?.fonte_url)
  if (!endereco) return false
  if (r.fontes.some((url) => enderecoComparavel(url) === endereco)) return true
  const host = dominio(endereco)
  if (dominiosCompartilhados.some((compartilhado) => host === compartilhado || host.endsWith('.' + compartilhado))) return false
  // Se o Google ocultou a URL final, o domínio atribuído só corrobora um site próprio.
  return host === dominio(f.site) && (r.dominiosAtribuidos ?? []).includes(host)
}

/** Normaliza um fornecedor vindo da internet. Tudo que veio da página é "declarado"; compatibilidade é "estimada". */
export function normalizarWeb(f, { fontesGrounding = [] } = {}) {
  const site = URL_OK(f?.site), fonte = URL_OK(f?.fonte_url) ?? site
  const cnpj = String(f?.cnpj ?? '').replace(/\D/g, '')
  const pais = limpar(f?.pais, 60) || (cnpj.length === 14 ? 'Brasil' : null)
  const nome = limpar(f?.nome || f?.razao_social, 200)
  if (!nome) return null
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(f?.email ?? '').trim()) ? String(f.email).trim().toLowerCase().slice(0, 120) : null
  const tel = limpar(f?.telefone, 30), zap = limpar(f?.whatsapp, 30)
  return {
    origem: 'web', nome, razao_social: limpar(f?.razao_social, 200) || null, cnpj: cnpj.length === 14 ? cnpj : null, id_estrangeiro: limpar(f?.id_estrangeiro, 60) || null,
    pais, nacional: !pais || /^bra[sz]il$/i.test(pais), uf: limpar(f?.uf, 2).toUpperCase() || null, cidade: limpar(f?.cidade, 80) || null,
    site, telefone: tel || null, whatsapp: zap || null, email,
    tipo: TIPOS.includes(f?.tipo) ? f.tipo : 'indefinido', produtos: limpar(Array.isArray(f?.produtos) ? f.produtos.join(', ') : f?.produtos, 300) || null,
    marca_modelo: limpar(f?.marca_modelo, 120) || null, preco: num(f?.preco), moeda: /^[A-Z]{3}$/.test(String(f?.moeda ?? '').toUpperCase()) ? String(f.moeda).toUpperCase() : null,
    moq: num(f?.moq), capacidade: limpar(f?.capacidade, 160) || null, prazo: limpar(f?.prazo, 120) || null,
    exporta_brasil: typeof f?.exporta_brasil === 'boolean' ? f.exporta_brasil : null,
    certificacoes: (Array.isArray(f?.certificacoes) ? f.certificacoes : []).map((c) => limpar(c, 60)).filter(Boolean).slice(0, 8),
    fonte_url: fonte, fonte_na_busca: !!fonte && fontesGrounding.some((g) => dominio(g) && dominio(g) === dominio(fonte)),
    compatibilidade: Number.isFinite(Number(f?.compatibilidade)) ? Math.max(0, Math.min(100, Math.round(Number(f.compatibilidade)))) : null,
    justificativa: limpar(f?.justificativa, 300) || null,
    // Origem de cada informação: declarado = está na página do fornecedor/anúncio; verificado = conferido por nós.
    verificacao: { cadastro: 'declarado', contatos: 'declarado', preco: 'declarado', certificacoes: 'declarado', compatibilidade: 'estimado', link: 'nao_verificado' },
  }
}

/** Gemini com a ferramenta de busca do Google. Devolve { texto, fontes }. */
// Pesquisa no Google pelo Gemini 2.5 Flash primeiro: é o que tem pesquisa grátis na chave gratuita do AI Studio
// (500/dia) e 1.500/dia na paga; o Gemini 3 não pesquisa no plano gratuito e cobra por pesquisa no pago.
export const MODELOS_PESQUISA_GEMINI = ['gemini-2.5-flash', 'gemini-2.5-flash-lite']
// Apelidos que o Google mantém apontando para o Flash atual (seguem valendo quando um modelo fixo é retirado).
const APELIDOS_PESQUISA = ['gemini-flash-latest', 'gemini-flash-lite-latest']
/**
 * Ordem de tentativa da pesquisa. Com a lista de modelos da chave (`disponiveis`), só entra o que a chave tem:
 * o 2.5 foi retirado de chaves novas (404 em cada tentativa, 19/12/2026) e insistir nele só gastava tempo.
 * Ordem: 2.5 (pesquisa grátis), apelidos do Flash, o modelo da fila e mais dois Flash da chave.
 */
export function modelosParaPesquisa(modelo, disponiveis = null) {
  const lista = Array.isArray(disponiveis) && disponiveis.length ? disponiveis : null
  if (!lista) return [...new Set([...MODELOS_PESQUISA_GEMINI, modelo].filter(Boolean))]
  const tem = (m) => lista.includes(m)
  const outros = ordenarParaTeste('google', lista.filter((m) => /flash/.test(m) && !/preview|exp|thinking/.test(m)))
  const antes = [...MODELOS_PESQUISA_GEMINI.filter(tem), ...APELIDOS_PESQUISA.filter(tem), modelo].filter(Boolean)
  const extras = outros.filter((m) => !antes.includes(m)).slice(0, 2)
  return [...new Set([...antes, ...extras])].slice(0, 6)
}

/** Modelos que a chave do Gemini lista (sem gastar tokens), guardados por 1 h. Falha: null (vale a ordem fixa). */
async function modelosDaChaveGemini(chave, fetcher) {
  const id = createHash('sha256').update(String(chave)).digest('hex').slice(0, 16)
  try { return await emCache('gemini-modelos-pesquisa', id, 60 * 60_000, () => testarChave({ provedor: 'google', chave, fetcher }), 50, (v) => Array.isArray(v) && v.length > 0) } catch { return null }
}
/**
 * Todos os modelos falharam: diz o que o Google respondeu em cada um (qual limite, quando tentar de novo),
 * em vez de só o último erro genérico. Sem cota envolvida, devolve null e vale o último erro.
 */
export function resumirFalhasGemini(falhas) {
  if (!falhas.length || !falhas.some((f) => f.erro?.cota)) return null
  const partes = falhas.map(({ modelo, erro: e }) => `${modelo}: ${e?.cota ? textoCota(e.cotaInfo) || `limite de pedidos atingido${e.detalhe ? ` — Google: "${limpar(e.detalhe, 160)}"` : ''}` : e?.indisponivel ? 'modelo indisponível nesta chave' : e?.tempo ? 'demorou demais' : 'sobrecarregado'}`)
  const cotas = falhas.filter((f) => f.erro?.cota).map((f) => f.erro.cotaInfo ?? {})
  const espera = Math.max(0, ...cotas.filter((c) => c.periodo !== 'dia').map((c) => c.tentarEm ?? 0))
  const dica = cotas.some((c) => c.periodo === 'dia' || c.gratis || c.limite === 0)
    ? 'Os limites do plano grátis do Google AI Studio são baixos; com o faturamento ativo no projeto da chave eles sobem. A cota por dia renova à meia-noite do Pacífico (cerca de 5h em Brasília).'
    : espera ? `Tente de novo em ${espera} s.` : 'Tente de novo em alguns minutos.'
  return Object.assign(erro(429, `O Google recusou a pesquisa por limite de uso da chave (${partes.join(' · ')}). ${dica}`), { cota: true })
}

async function webGemini({ propria, prompt, fetcher }) {
  let j, ultimo
  const falhas = []
  for (const m of modelosParaPesquisa(propria.modelo, await modelosDaChaveGemini(propria.chave, fetcher))) {
    try {
      j = await geminiGerar(fetcher, propria.chave, m, {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 8192 },
      }, { tempoMs: 75_000 })
      break
    } catch (e) {
      // Chave recusada vale para todos os modelos; limite, modelo indisponível ou sobrecarga: tenta o próximo.
      if (e?.recusada || !e?.status) throw e
      ultimo = e
      falhas.push({ modelo: m, erro: e })
    }
  }
  if (!j) throw resumirFalhasGemini(falhas) ?? ultimo
  const c = j?.candidates?.[0]
  const texto = (c?.content?.parts ?? []).map((p) => p.text ?? '').join('')
  const fontes = [], dominiosAtribuidos = []
  for (const g of c?.groundingMetadata?.groundingChunks ?? []) {
    let uri
    try { uri = new URL(g?.web?.uri) } catch { continue }
    if (uri.protocol === 'https:' && uri.hostname === 'vertexaisearch.cloud.google.com' && !uri.username && !uri.password) {
      const titulo = String(g?.web?.title ?? '').trim().toLowerCase()
      // Nos redirecionamentos opacos o título só pode representar domínio se tiver esse formato.
      if (/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(titulo) && URL_OK(`https://${titulo}`)) dominiosAtribuidos.push(dominio(`https://${titulo}`))
    } else {
      const publica = URL_OK(g?.web?.uri)
      if (publica) fontes.push(publica)
    }
  }
  const consultas = (c?.groundingMetadata?.webSearchQueries ?? []).filter((q) => typeof q === 'string' && q.trim()).length
  const u = j?.usageMetadata ?? {}
  return { texto, fontes, dominiosAtribuidos, pesquisou: consultas > 0 || fontes.length > 0 || dominiosAtribuidos.length > 0, tokens_entrada: u.promptTokenCount ?? 0, tokens_saida: u.candidatesTokenCount ?? 0, consultas }
}

/** Claude com a ferramenta de pesquisa na web. */
async function webClaude({ chave, modelo, prompt, sdk }) {
  const claude = sdk ?? new Anthropic({ ...(chave ? { apiKey: chave } : {}), timeout: 90_000, maxRetries: 1 })
  const r = await claude.messages.create({
    model: modelo, max_tokens: 8000,
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }],
    messages: [{ role: 'user', content: prompt }],
  })
  const blocos = r?.content ?? []
  const texto = blocos.filter((b) => b.type === 'text').map((b) => b.text).join('')
  const resultados = blocos.filter((b) => b.type === 'web_search_tool_result')
  const ok = resultados.filter((b) => Array.isArray(b.content))
  if (!ok.length && resultados.length) {
    const limitado = resultados.some((b) => ['too_many_requests', 'max_uses_exceeded'].includes(b.content?.error_code))
    throw erro(limitado ? 429 : 502, 'A ferramenta de pesquisa não concluiu a consulta.')
  }
  const fontes = ok.flatMap((b) => b.content.filter((x) => x?.type === 'web_search_result').map((x) => URL_OK(x.url))).filter(Boolean)
  const u = r?.usage ?? {}
  return { texto, fontes, pesquisou: ok.length > 0, tokens_entrada: u.input_tokens ?? 0, tokens_saida: u.output_tokens ?? 0, consultas: u.server_tool_use?.web_search_requests ?? 0 }
}

/**
 * Pesquisa na internet. `ia` = { provedor, chave, modelo } da IA dos agentes (ou null para Claude do servidor).
 * Devolve { fornecedores, fontes, mensagem_cotacao_en, uso } ou lança erro com status (a fonte vira "falhou").
 */
export async function pesquisarWeb({ ia, interpretacao, escopo, modo, uf, pedido, fetcher = fetch, sdk, modeloPadrao = 'claude-haiku-5-5' }) {
  const prompt = promptWeb({ interpretacao, escopo, modo, uf, pedido })
  const chaveCache = JSON.stringify([ia?.provedor ?? 'servidor', modo, escopo, uf, interpretacao.produto, interpretacao.especificacoes, interpretacao.marca_modelo, limpar(pedido, 300)])
  return emCache('fornecedores-web-com-evidencia', chaveCache, 6 * 60 * 60_000, async () => {
    let r
    if (ia?.provedor === 'google') r = await webGemini({ propria: ia, prompt, fetcher })
    else if (ia?.provedor === 'anthropic' || (!ia && sdk !== false)) r = await webClaude({ chave: ia?.chave, modelo: ia?.modelo ?? modeloPadrao, prompt, sdk })
    else throw erro(501, 'A IA configurada não oferece pesquisa na internet (use Gemini ou Claude nos agentes).')
    if (!r.pesquisou) throw erro(502, 'Não houve confirmação da pesquisa na internet.')
    const j = extrairJson(r.texto)
    if (!j || !Array.isArray(j.fornecedores)) throw erro(502, 'A pesquisa na internet não devolveu uma lista legível.')
    const comFonte = j.fornecedores.map((f) => normalizarWeb(f)).filter((f) => origemWebConfirmada(f, r)).map((f) => ({ ...f, fonte_na_busca: true }))
    if (j.fornecedores.length && !comFonte.length) throw erro(502, 'Os fornecedores retornados não têm fonte confirmada na pesquisa.')
    const vistos = new Set()
    const fornecedores = comFonte.filter((f) => escopo === 'ambos' || (!!f.pais && f.nacional === (escopo === 'nacional'))).filter((f) => {
      const k = f.cnpj ? `c${f.cnpj}` : dominio(f.site) ? `d${dominio(f.site)}` : `n${f.nome.toLowerCase()}`
      if (vistos.has(k)) return false
      vistos.add(k); return true
    }).slice(0, 10)
    return { fornecedores, fontes: [...new Set([...r.fontes, ...(r.dominiosAtribuidos ?? []).map((h) => `https://${h}`)])].slice(0, 30), mensagem_cotacao_en: String(j.mensagem_cotacao_en ?? '').replace(/\u0000/g, '').trim().slice(0, 2500), uso: { tokens_entrada: r.tokens_entrada, tokens_saida: r.tokens_saida, consultas: r.consultas } }
  }, 100)
}

/** Abre o link para saber se responde (HEAD, e GET se o site recusar HEAD). Guardado por 1 dia. */
export async function conferirLink(url, fetcher = fetch) {
  if (!URL_OK(url)) return { status: 'invalido' }
  return emCache('fornecedores-link', url, DIA, async () => {
    const tentar = async (method) => {
      const r = await fetcher(url, { method, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (licitaforce-fornecedores)', Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(7000) })
      try { await r.body?.cancel?.() } catch { /* corpo já fechado */ }
      return r.status
    }
    try {
      let s = await tentar('HEAD')
      if (s === 405 || s === 403 || s === 501) s = await tentar('GET')
      // 403/429 costumam ser proteção contra robôs: o site existe, mas não deu para conferir.
      return { status: s < 400 ? 'ok' : s === 403 || s === 429 ? 'protegido' : 'falhou', codigo: s, em: new Date().toISOString() }
    } catch { return { status: 'falhou', em: new Date().toISOString() } }
  }, 2000)
}

/** Confere vários links com no máximo 5 ao mesmo tempo. */
export async function conferirLinks(lista, fetcher = fetch) {
  const saida = new Array(lista.length)
  for (let i = 0; i < lista.length; i += 5) {
    const parte = await Promise.all(lista.slice(i, i + 5).map((u) => (u ? conferirLink(u, fetcher) : { status: 'sem_link' })))
    parte.forEach((v, k) => { saida[i + k] = v })
  }
  return saida
}

// --- Classificação transparente ---------------------------------------------------------------------------
/**
 * Nota de 0 a 100 com o motivo de cada critério. A falta de histórico em licitações não tira pontos:
 * o histórico é só um bônus informativo. Critérios sem dado ficam no meio (não premiam nem punem).
 */
export function classificar(f, { quantidade = null, uf = null, precoReferencia = null } = {}) {
  const c = []
  const add = (criterio, pontos, max, motivo) => c.push({ criterio, pontos: Math.round(pontos), max, motivo })
  add('Compatibilidade técnica', f.compatibilidade == null ? 15 : f.compatibilidade * 0.3, 30,
    f.compatibilidade == null ? 'Não avaliada' : `${f.compatibilidade}% das especificações (estimativa da IA)`)
  const conf = (f.cnpj_verificado ? 8 : 0) + (f.link?.status === 'ok' ? 6 : f.link?.status === 'protegido' ? 3 : 0) + (f.fonte_na_busca ? 3 : 0) + (f.email || f.telefone || f.whatsapp ? 3 : 0)
  add('Confiabilidade das informações', conf, 20, [f.cnpj_verificado ? 'CNPJ ativo na Receita' : null, f.link?.status === 'ok' ? 'site respondeu' : null, f.fonte_na_busca ? 'fonte citada na pesquisa' : null, f.email || f.telefone || f.whatsapp ? 'contato publicado' : null].filter(Boolean).join(', ') || 'Nada conferido')
  const preco = f.preco_brl ?? (f.moeda === 'BRL' ? f.preco : null)
  add('Preço', preco == null ? 5 : precoReferencia ? (preco <= precoReferencia ? 10 : preco <= precoReferencia * 1.15 ? 6 : 2) : 7, 10,
    preco == null ? 'Preço não anunciado' : precoReferencia ? `${preco <= precoReferencia ? 'Abaixo' : 'Acima'} da referência da pesquisa` : 'Preço anunciado')
  add('Quantidade mínima (MOQ)', f.moq == null || !quantidade ? 5 : f.moq <= quantidade ? 10 : 2, 10,
    f.moq == null ? 'MOQ não informado' : !quantidade ? `MOQ ${f.moq}` : f.moq <= quantidade ? `MOQ ${f.moq} cabe na quantidade` : `MOQ ${f.moq} acima da quantidade`)
  add('Localização e logística', f.nacional ? (uf && f.uf === uf ? 10 : 8) : f.exporta_brasil ? 6 : f.exporta_brasil === false ? 1 : 4, 10,
    f.nacional ? (uf && f.uf === uf ? `Mesmo estado da entrega (${uf})` : 'Fornecedor nacional') : f.exporta_brasil ? 'Exporta para o Brasil' : f.exporta_brasil === false ? 'Não exporta para o Brasil' : 'Exportação não informada')
  add('Certificações', f.certificacoes?.length ? 5 : 2, 5, f.certificacoes?.length ? f.certificacoes.join(', ') : 'Nenhuma informada')
  add('Prazo', f.prazo ? 5 : 2, 5, f.prazo || 'Prazo não informado')
  add('Histórico com o governo (bônus)', f.historico_governo ? 10 : 0, 10, f.historico_governo ? 'Já vendeu ao governo' : 'Sem histórico identificado (não penaliza)')
  const pontos = c.reduce((s, x) => s + x.pontos, 0)
  const max = c.reduce((s, x) => s + x.max, 0) - (f.historico_governo ? 0 : 10)
  return { nota: Math.max(0, Math.min(100, Math.round((pontos / max) * 100))), criterios: c }
}

// --- Câmbio (PTAX do Banco Central) -----------------------------------------------------------------------
const MOEDAS = ['USD', 'EUR', 'CNY', 'GBP', 'JPY', 'CHF']
const mmddaaaa = (d) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}-${d.getUTCFullYear()}`
/** Última PTAX de venda (fechamento) de cada moeda. Guardada por 1 hora. */
export async function cambioPtax(fetcher = fetch, hoje = new Date()) {
  return emCache('fornecedores-ptax', mmddaaaa(hoje), 60 * 60_000, async () => {
    const ini = mmddaaaa(new Date(hoje.getTime() - 10 * DIA)), fim = mmddaaaa(hoje)
    const cotacoes = {}
    await Promise.all(MOEDAS.map(async (m) => {
      try {
        const url = `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@moeda='${m}'&@dataInicial='${ini}'&@dataFinalCotacao='${fim}'&$format=json&$top=100`
        const r = await fetcher(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
        if (!r.ok) return
        const v = ((await r.json())?.value ?? []).filter((x) => x.tipoBoletim === 'Fechamento')
        const u = v[v.length - 1]
        if (u?.cotacaoVenda > 0) cotacoes[m] = { venda: u.cotacaoVenda, data: String(u.dataHoraCotacao).slice(0, 10) }
      } catch { /* moeda fica sem cotação */ }
    }))
    if (!Object.keys(cotacoes).length) throw erro(502, 'O Banco Central não respondeu a cotação agora. Informe o câmbio manualmente.')
    return { fonte: 'PTAX de venda (fechamento) — Banco Central do Brasil', cotacoes }
  }, 5, (v) => Object.keys(v?.cotacoes ?? {}).length > 0)
}
