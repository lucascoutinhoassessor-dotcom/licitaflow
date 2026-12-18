// Conector do Compras.gov.br. Não faz nenhuma chamada própria ao portal: recebe as respostas e as
// mensagens do WebSocket que a própria página da sala (logada pelo usuário) já recebeu e as transforma
// em eventos padronizados. Ver docs/maquina-de-lances-fase0.md.
//
// O formato exato das respostas da disputa ao vivo ainda não foi visto (fase 0 sem disputa aberta),
// por isso a leitura procura os campos pelos nomes prováveis e o programa guarda amostras locais
// (modo descoberta) para ajustar este arquivo depois da primeira sessão real.
const { limpar, impressao, lerData, extrairPrazo, citaCliente } = require('./comum.cjs')
const { registrarLance, registrarRanking } = require('../classificacao.cjs')

const id = 'comprasgov'
const nome = 'Compras.gov.br'
const entradas = {
  producao: 'https://www.comprasnet.gov.br/seguro/loginPortal.asp',
  treinamento: 'https://treinamento.comprasnet.gov.br/seguro/loginPortal.asp',
}
// Lista de compras do fornecedor no Compras.gov.br novo (de onde se abre a sala de disputa), depois do login.
const disputas = {
  producao: 'https://cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/seguro/fornecedor/compras',
  treinamento: 'https://tre-cnetmobile.estaleiro.serpro.gov.br/comprasnet-web/seguro/fornecedor/compras',
}

const HOSTS = /(^|\.)(estaleiro\.serpro\.gov\.br|comprasnet\.gov\.br|compras\.gov\.br)$/
const SERVICOS = /\/(comprasnet-disputa|comprasnet-mensagem|comprasnet-fase-externa|comprasnet-julgamento|comprasnet-habilitacao)\//

function host(url) { try { return new URL(url).hostname } catch { return '' } }

/** Chave de 17 dígitos da compra (UASG 6 + modalidade 2 + número 5 + ano 4) citada no endereço. */
function chaveDaUrl(url) {
  const m = String(url).match(/(?:compras|chat|compra|fornec)\/(\d{17})(?:\/|$|\?)/) || String(url).match(/[?&](?:compra|compraId|idCompra)=(\d{17})/)
  return m ? m[1] : null
}

/** Respostas que interessam (só serviços da sala, nunca páginas de login). */
const interessa = (url) => HOSTS.test(host(url)) && SERVICOS.test(url)
const interessaWs = (url) => HOSTS.test(host(url)) && /websocket/.test(url)

/** A página está logada: chamadas aos serviços com o token do usuário (o token não é lido nem guardado). */
const indicaLogin = (url, cabecalhos) => HOSTS.test(host(url)) && /comprasnet[-/]/.test(url) &&
  Object.keys(cabecalhos ?? {}).some((k) => k.toLowerCase() === 'authorization')

const paginaDoPortal = (url) => /^https:\/\//.test(url) && HOSTS.test(host(url))

/** Modalidades do Compras.gov.br (ModalidadeCompraEnum do portal); a chave traz o código nos dígitos 7 e 8. */
const MODALIDADES = { 1: 'Convite', 2: 'Tomada de preço', 3: 'Concorrência', 4: 'Concorrência internacional', 5: 'Pregão', 6: 'Dispensa', 7: 'Inexigibilidade', 8: 'Cotação', 12: 'Credenciamento', 20: 'Concurso', 25: 'Diálogo competitivo', 26: 'Diálogo competitivo', 99: 'RDC' }
const nomeModalidade = (codigo) => MODALIDADES[Number(codigo)] ?? 'Compra'

/** Título amigável da compra a partir da chave. */
function tituloDaChave(chave) {
  if (!/^\d{17}$/.test(chave)) return chave
  return `UASG ${chave.slice(0, 6)} · ${nomeModalidade(chave.slice(6, 8))} ${Number(chave.slice(8, 13))}/${chave.slice(13)}`
}

/** Título de uma participação ("Unidade · Dispensa 13/2022"). */
const tituloParticipacao = (p) => `${p.unidade || 'UASG ' + p.uasg} · ${nomeModalidade(p.modalidade)} ${p.numero}`

/**
 * Títulos gravados por versões antigas chamavam toda compra de "Pregão" (UASG 393024 · Pregão 13/2022).
 * Só corrige esse formato automático; um título escolhido no LicitaForce fica como está.
 */
function corrigirTitulo(titulo, chave) {
  if (typeof titulo !== 'string' || !/^\d{17}$/.test(String(chave)) || chave.slice(6, 8) === '05') return titulo
  return titulo === `UASG ${chave.slice(0, 6)} · Pregão ${Number(chave.slice(8, 13))}/${chave.slice(13)}` ? tituloDaChave(chave) : titulo
}

// ---------- leitura tolerante de JSON ----------
const pegar = (o, nomes) => { for (const n of nomes) if (o[n] != null && o[n] !== '') return o[n]; return undefined }
const textoDe = (v) => v == null ? undefined : typeof v === 'object' ? (v.descricao ?? v.nome ?? v.texto ?? v.valor ?? undefined) : String(v)
const numeroDe = (v) => {
  if (v == null || v === '') return undefined
  if (typeof v === 'object') return numeroDe(v.valor ?? v.valorCalculado ?? v.valorInformado)
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  const t = String(v).trim()
  if (!t || !/^-?(?:\d+(?:\.\d+)?|(?:\d+|\d{1,3}(?:\.\d{3})+),\d+)$/.test(t)) return undefined
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : undefined
}

const K_TEXTO = ['mensagem', 'texto', 'textoMensagem', 'conteudo', 'descricaoMensagem']
const K_DATA = ['dataHora', 'dataHoraEnvio', 'dataEnvio', 'dataHoraMensagem', 'dataCriacao', 'dataHoraInclusao', 'data']
const K_AUTOR = ['remetente', 'nomeRemetente', 'tipoRemetente', 'autor', 'perfil', 'origem', 'tipoUsuario', 'usuario']
const K_ITEM = ['numeroItem', 'numero', 'item', 'numeroItemCompra', 'nrItem']
const K_FASE = ['situacaoItem', 'descricaoSituacao', 'situacao', 'faseItem', 'fase', 'statusItem', 'status', 'etapa']
const K_MELHOR = ['melhorValor', 'valorMelhorLance', 'melhorLance', 'menorValor', 'valorMelhor', 'melhorValorGeral']
const K_POSICAO = ['posicao', 'posicaoFornecedor', 'classificacao', 'colocacao', 'posicaoParticipante']
const K_MEU = ['melhorValorFornecedor', 'valorMeuLance', 'meuLance', 'valorUltimoLanceFornecedor', 'meuMelhorLance', 'valorLanceFornecedor']

function* objetos(v, prof = 0) {
  if (prof > 6 || v == null || typeof v !== 'object') return
  if (Array.isArray(v)) { for (const x of v.slice(0, 500)) yield* objetos(x, prof + 1); return }
  yield v
  for (const x of Object.values(v)) if (x && typeof x === 'object') yield* objetos(x, prof + 1)
}

const PREGOEIRO = /pregoeir|agente de contrata|comiss[aã]o|governo|[oó]rg[aã]o|administra|presidente/i
const SISTEMA = /sistema|autom[aá]tic/i
const CONVOCACAO = /convoc|anex(ar|o)|envi(e|ar|o)\s+(a\s+|o\s+|os\s+|as\s+)?(nova\s+)?(proposta|documenta|planilha|amostra|catalogo|cat[aá]logo|declara)|proposta\s+(ajustada|atualizada|readequada|adequada)|prazo\s+(de|para)\s+envio/i
const SUSPENSAO = /suspens|reabert|retomad|reinici/i

function autorDe(o) {
  const a = textoDe(pegar(o, K_AUTOR))
  if (a && PREGOEIRO.test(a)) return 'Pregoeiro'
  if (a && SISTEMA.test(a)) return 'Sistema'
  if (a && /fornecedor|licitante|participante/i.test(a)) return 'Fornecedor'
  return a ? limpar(a, 80) : 'Portal'
}

function lerMensagem(o, ctx, url) {
  const bruto = pegar(o, K_TEXTO)
  if (typeof bruto !== 'string' || bruto.trim().length < 2) return null
  const texto = limpar(bruto)
  const quando = lerData(pegar(o, K_DATA)) ?? ctx.agora ?? new Date()
  const itemUrl = String(url).match(/itens\/(\d{1,5})(?:\/|$|\?)/)
  const item = textoDe(pegar(o, ['numeroItem', 'item', 'nrItem'])) ?? (itemUrl ? itemUrl[1] : undefined)
  const autor = autorDe(o)
  if (autor === 'Fornecedor' && !citaCliente(texto, ctx.empresas)) return null // conversa entre licitantes não interessa
  const convocacao = autor !== 'Fornecedor' && CONVOCACAO.test(texto)
  const tipo = convocacao ? 'convocacao' : SUSPENSAO.test(texto) && autor !== 'Fornecedor' ? 'situacao' : 'mensagem'
  const prazo = convocacao ? extrairPrazo(texto, quando) : null
  return {
    tipo, item: item ? String(item).slice(0, 20) : null, autor, texto,
    prazo: prazo ? prazo.toISOString() : null, quando: quando.toISOString(),
    cita_cliente: citaCliente(texto, ctx.empresas),
    impressao: impressao('msg', item, texto, quando.toISOString()),
  }
}

const K_DESCRICAO = ['descricao', 'descricaoItem', 'nomeItem', 'objeto', 'descricaoResumida']
const K_FASE_BRUTA = ['faseItem', 'fase', 'codigoFase']
const K_VARIACAO = ['variacaoMinimaEntreLances', 'valorVariacaoMinima', 'variacaoMinima']
const K_TIPO_VARIACAO = ['tipoVariacaoMinimaEntreLances', 'tipoVariacao']

/** Fase em que o item recebe lances (aberta, aleatório, prorrogação, 2 minutos finais). */
const faseAberta = (fase) => !!fase && /abert|disputa|aleat|prorrog|lance|final|andamento/i.test(fase) && !/encerrad|fechad|suspens|aguard|cancel|desert|fracass|julg|aceit|habilit|homolog|adjudic/i.test(fase)
/** Encerramento aleatório ou minutos finais: hora de usar o modo "só no fim". */
const faseFinal = (fase) => faseAberta(fase) && /aleat|prorrog|final|encerramento/i.test(fase)

/**
 * Data e hora de Brasília sem fuso ("2026-09-16T16:22:00.345583", como o portal manda) em milissegundos.
 * O relógio do portal e o fim da contagem vêm no mesmo formato, então a diferença entre eles é exata.
 */
function horaBrasilia(v) {
  const m = String(v ?? '').replace(/^"|"$/g, '').match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,3})?\d*(Z|[+-]\d{2}:?\d{2})?$/)
  if (!m) return undefined
  const t = Date.parse(m[1] + (m[2] ?? '') + (m[3] ?? '-03:00'))
  return Number.isFinite(t) ? t : undefined
}

// A lista de itens de cada situação tem endereço próprio; o campo "fase" vem só como código ("E", "AS"…).
const FASE_DA_URL = [
  [/itens\/em-disputa/, 'Em disputa'],
  [/itens\/disputa-encerrada/, 'Disputa encerrada'],
  [/itens\/aguardando-disputa/, 'Aguardando disputa'],
  [/itens\/aguardando-abertura/, 'Aguardando abertura da sessão'],
  [/itens\/em-selecao-fornecedores/, 'Em seleção de fornecedores'],
]
const FASE_CODIGO = { AS: 'Aguardando abertura da sessão', E: 'Disputa encerrada' }

/** Fase em texto: campo descritivo quando existe; senão, pela lista de onde veio; senão, pelo código conhecido. */
function faseDe(o, url) {
  for (const k of K_FASE) {
    const t = textoDe(o[k])
    if (t && /[a-zà-ú]{3,}/i.test(t) && !/^[A-Z]{1,3}$/.test(t)) return t
  }
  const caminho = String(url ?? '').replace(/\?.*/, '')
  for (const [re, nome] of FASE_DA_URL) if (re.test(caminho)) return nome
  const codigo = textoDe(o.fase)
  return codigo && FASE_CODIGO[codigo] ? FASE_CODIGO[codigo] : undefined
}

/** Itens da disputa: compara com o último estado visto (por pregão e item) e gera fase, melhor lance e posição. */
function lerItem(o, ctx, chave, apiBase, url) {
  const item = textoDe(pegar(o, K_ITEM))
  const fase = faseDe(o, url)
  const melhor = numeroDe(pegar(o, K_MELHOR))
  const posicao = numeroDe(pegar(o, K_POSICAO))
  const meu = numeroDe(pegar(o, K_MEU))
  if (!item || !/^\d{1,5}$/.test(String(item)) || (fase == null && melhor == null && posicao == null)) return []
  const k = `${chave ?? '?'}|${item}`
  const ant = ctx.estado.get(k) ?? {}
  const agora = (ctx.agora ?? new Date()).toISOString()
  const saida = []
  const moeda = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 4 })
  if (fase != null && fase !== ant.fase) {
    saida.push({ tipo: 'fase', item, autor: 'Sistema', texto: `Item ${item}: ${limpar(fase, 200)}`, quando: agora, prazo: null, cita_cliente: false, impressao: impressao('fase', item, fase) })
  }
  if (melhor != null && melhor !== ant.melhor) {
    saida.push({ tipo: 'lance', item, autor: 'Sistema', texto: `Item ${item}: melhor lance ${moeda(melhor)}${meu != null ? ` · seu lance ${moeda(meu)}` : ''}`, quando: agora, prazo: null, cita_cliente: false, impressao: impressao('lance', item, melhor, meu) })
  }
  // Classificação: cada novo melhor lance (seu, se você estiver em 1º ou se for igual ao seu) e cada lance seu.
  if (melhor != null && melhor !== ant.melhor) {
    const meuAgora = meu ?? ant.meu
    const eMeu = (meuAgora != null && Math.abs(meuAgora - melhor) < 1e-9) || (posicao ?? ant.posicao) === 1
    registrarLance(ctx, chave, item, { valor: melhor, quando: agora, origem: eMeu ? 'voce' : 'concorrente' })
  }
  if (meu != null && meu !== ant.meu) registrarLance(ctx, chave, item, { valor: meu, quando: agora, origem: 'voce' })
  if (posicao != null && posicao !== ant.posicao) {
    saida.push({ tipo: 'posicao', item, autor: 'Sistema', texto: `Item ${item}: você está em ${posicao}º lugar`, quando: agora, prazo: null, cita_cliente: posicao === 1, impressao: impressao('posicao', item, posicao, melhor) })
  }
  const faseBruta = pegar(o, K_FASE_BRUTA)
  const variacao = numeroDe(pegar(o, K_VARIACAO))
  const tipoVar = textoDe(pegar(o, K_TIPO_VARIACAO))
  // A sua proposta no item (lista de participação) e o valor estimado, para mostrar ao lado dos lances.
  const proposta = numeroDe(o.propostaItem?.valores?.valorPropostaInicial?.valorInformado ?? o.propostaItem?.valores?.valorPropostaInicial)
  const fim = horaBrasilia(pegar(o, ['dataHoraFimContagem', 'dataHoraFimDisputa', 'dataHoraEncerramento']))
  const melhorMudou = melhor != null && melhor !== ant.melhor
  ctx.estado.set(k, {
    chave, item,
    descricao: limpar(textoDe(pegar(o, K_DESCRICAO)) ?? ant.descricao ?? '', 200),
    fase: fase ?? ant.fase, melhor: melhor ?? ant.melhor, posicao: posicao ?? ant.posicao, meu: meu ?? ant.meu,
    // Quando a sala mostrou este melhor lance (para o tempo de reação em milissegundos).
    melhorDesde: melhorMudou ? (ctx.agora ?? new Date()).getTime() : ant.melhorDesde,
    fimContagem: fim ?? ant.fimContagem,
    // Veio da sala de disputa (serviço comprasnet-disputa), não só da consulta da proposta.
    sala: url ? /\/comprasnet-disputa\//.test(String(url)) || !!ant.sala : true,
    proposta: proposta ?? ant.proposta,
    estimado: numeroDe(pegar(o, ['valorEstimadoUnitario', 'valorEstimado'])) ?? ant.estimado,
    quantidade: numeroDe(pegar(o, ['quantidadeSolicitada'])) ?? ant.quantidade,
    faseBruta: typeof faseBruta === 'string' || typeof faseBruta === 'number' ? faseBruta : (faseBruta?.codigo ?? faseBruta?.id ?? ant.faseBruta),
    variacao: variacao ?? ant.variacao, variacaoPercentual: tipoVar ? /percent|%/i.test(tipoVar) : ant.variacaoPercentual,
    intervaloMinimoSeg: numeroDe(pegar(o, ['intervaloMinimoEntreLances', 'intervaloMinimoLancesSegundos'])) ?? ant.intervaloMinimoSeg,
    apiBase: apiBase ?? ant.apiBase, atualizadoEm: agora,
  })
  return saida
}

const K_VALOR_LANCE = ['valorLance', 'valorInformado', 'valorOfertado', 'valor', 'valorProposta', 'valorUnitario']
const K_PARTICIPANTE = ['identificacaoParticipante', 'identificacaoFornecedor', 'apelido', 'participante', 'fornecedor', 'nomeFornecedor', 'razaoSocial', 'cnpjCpf', 'cnpj']
const K_PROPRIO = ['proprio', 'lanceProprio', 'ehMeuLance', 'meuLance', 'fornecedorLogado', 'participanteLogado', 'ehProprio']
const URL_RANKING = /lance|classifica|ranking/i

function* listas(v, prof = 0) {
  if (prof > 6 || v == null || typeof v !== 'object') return
  if (Array.isArray(v)) { yield v; for (const x of v.slice(0, 200)) yield* listas(x, prof + 1); return }
  for (const x of Object.values(v)) if (x && typeof x === 'object') yield* listas(x, prof + 1)
}

/**
 * Classificação mandada pelo portal (lista de lances com participante, posição ou marca de "seu lance").
 * Uma lista só de valores, sem nada disso, é ambígua (pode ser o histórico dos seus lances) e fica de fora.
 */
function lerRanking(json, url, ctx, chave) {
  const usados = new Set()
  if (!URL_RANKING.test(url) || /comprasnet-mensagem|\/chat/i.test(url)) return usados
  const itemUrl = (String(url).match(/itens\/(\d{1,5})(?:\/|$|\?)/) ?? [])[1]
  for (const lista of listas(json)) {
    const objs = lista.filter((x) => x && typeof x === 'object' && !Array.isArray(x))
    if (!objs.length) continue
    const linhas = []
    for (const o of objs) {
      const valor = numeroDe(pegar(o, K_VALOR_LANCE))
      if (!(valor > 0)) continue
      const part = pegar(o, K_PARTICIPANTE), proprio = pegar(o, K_PROPRIO), posicao = numeroDe(pegar(o, K_POSICAO))
      if (part == null && proprio == null && posicao == null) continue
      const quando = lerData(pegar(o, K_DATA))
      linhas.push({ o, valor, posicao: posicao > 0 ? posicao : undefined, origem: part != null ? limpar(textoDe(part) ?? '', 80) || 'Concorrente' : 'concorrente', meu: proprio === true || proprio === 'S' || proprio === 1, quando: quando ? quando.toISOString() : null })
    }
    if (linhas.length < Math.max(1, Math.ceil(objs.length / 2))) continue
    const itens = new Set(linhas.map((l) => textoDe(pegar(l.o, ['numeroItem', 'nrItem', 'item'])) ?? itemUrl).filter(Boolean))
    if (itens.size !== 1) continue
    const item = String([...itens][0])
    if (!/^\d{1,5}$/.test(item)) continue
    registrarRanking(ctx, chave, item, linhas.map(({ o, ...l }) => (usados.add(o), l)))
  }
  return usados
}

/** Endereço base da API da disputa a partir de uma chamada vista (produção ou treinamento). */
function apiBaseDe(url) {
  const m = String(url).match(/^(https:\/\/[^/]+\/comprasnet-disputa\/api)\//)
  return m ? m[1] : null
}

/**
 * Lê uma resposta JSON de um serviço da sala. ctx = { estado: Map, apis?: Map, empresas, agora }.
 * Devolve { chave, eventos }.
 */
/** Chave de 17 dígitos a partir dos campos da compra (UASG, modalidade, número e ano). */
function chaveDaCompra(c) {
  const uasg = Number(c?.numeroUasg), mod = Number(c?.modalidade), num = Number(c?.numero), ano = Number(c?.ano)
  if (!(uasg > 0 && uasg < 1e6 && mod >= 0 && mod < 100 && num > 0 && num < 1e5 && ano > 1999 && ano < 10000)) return null
  return String(uasg).padStart(6, '0') + String(mod).padStart(2, '0') + String(num).padStart(5, '0') + String(ano)
}

const SITUACAO_COMPRA = { PD: 'Publicada', SU: 'Suspensa', EN: 'Encerrada', HO: 'Homologada', RE: 'Revogada', AN: 'Anulada' }

/**
 * "Minhas participações" do fornecedor (a lista que a própria página pede, com o captcha do usuário).
 * Fica em ctx.participacoes (Map por chave): é o espelho das propostas mostrado no programa.
 */
function lerParticipacoes(json, ctx, url) {
  if (!Array.isArray(json)) return
  if (!ctx.participacoes) ctx.participacoes = new Map()
  const origem = (String(url).match(/^https:\/\/[^/]+/) ?? [])[0] ?? null
  for (const x of json.slice(0, 200)) {
    const c = x?.compra ?? x
    const chave = chaveDaCompra(c)
    if (!chave) continue
    const ant = ctx.participacoes.get(chave) ?? {}
    ctx.participacoes.set(chave, {
      ...ant, chave, origem,
      uasg: String(c.numeroUasg), orgao: limpar(c.nomeOrgao ?? c.nomeUasg ?? '', 120), unidade: limpar(c.nomeUasg ?? '', 120),
      numero: `${c.numero}/${c.ano}`, modalidade: Number(c.modalidade),
      objeto: limpar(c.objetoCompra ?? c.objeto ?? '', 300),
      situacao: SITUACAO_COMPRA[c.situacaoCompraFaseExterna] ?? (c.situacaoCompraFaseExterna ? String(c.situacaoCompraFaseExterna) : ''),
      abertura: c.dataHoraAbertura ?? c.dataHoraPrevisaoAbertura ?? null,
      fimDisputa: c.dataHoraFimDisputa ?? null,
      fimPropostas: c.dataHoraFimPropostas ?? null,
      julgamentoIniciado: !!c.julgamentoIniciado,
      homologada: !!c.homologada,
      diligencia: !!x?.possuiDiligenciaEmAndamento,
      linkPncp: /^https:\/\//.test(String(c.linkPncp ?? '')) ? c.linkPncp : null,
      vistoEm: (ctx.agora ?? new Date()).toISOString(),
    })
  }
}

function lerResposta(url, corpo, ctx) {
  const chave = chaveDaUrl(url)
  let json
  try { json = typeof corpo === 'string' ? JSON.parse(corpo) : corpo } catch { return { chave, eventos: [] } }
  const caminho = String(url).replace(/\?.*/, '')
  // Relógio do portal (também chega pelo WebSocket a cada segundo): diferença para o relógio do computador.
  if (/datahorabrasilia\/?$/i.test(caminho)) {
    const t = horaBrasilia(json)
    if (t != null) ctx.relogioMs = t - (ctx.agora ?? new Date()).getTime()
    return { chave: null, eventos: [] }
  }
  if (/\/compras\/participacoes$/.test(caminho)) { lerParticipacoes(json, ctx, url); ctx.participacoesEm = Date.now(); return { chave: null, eventos: [] } }
  // Dados da compra para o fornecedor logado: guarda a empresa escolhida no login.
  if (/\/compras\/\d{17}\/participacao$/.test(caminho)) {
    const p = json?.participante
    if (p?.nome) ctx.empresaPortal = { nome: limpar(p.nome, 120), cnpj: String(p.identificacao ?? '').replace(/\D/g, '').slice(0, 14) }
    return { chave, eventos: [] }
  }
  // Quadro informativo (avisos, esclarecimentos, impugnações) tem leitura própria (vigiaQuadro.cjs): o campo
  // "mensagem" dele não é mensagem do chat.
  if (/\/quadro-informativo(?:\/|$)/.test(caminho)) return { chave, eventos: [] }
  const chat = /comprasnet-mensagem|\/chat|mensage/i.test(url)
  if (!ctx.apis) ctx.apis = new Map()
  const apiBase = apiBaseDe(url) ?? (chave ? ctx.apis.get(chave) : null) ?? null
  if (chave && apiBase) ctx.apis.set(chave, apiBase)
  const eventos = []
  const vistos = new Set()
  const doRanking = chat ? new Set() : lerRanking(json, url, ctx, chave)
  for (const o of objetos(json)) {
    if (doRanking.has(o)) continue
    const ev = chat || pegar(o, K_TEXTO) ? lerMensagem(o, ctx, url) : null
    const lista = ev ? [ev] : chat ? [] : lerItem(o, ctx, chave, apiBase, url)
    for (const e of lista) if (!vistos.has(e.impressao)) { vistos.add(e.impressao); eventos.push(e) }
  }
  return { chave, eventos }
}

/** Quadro STOMP ("MESSAGE\ndestination:/topic/...\n\n{json}\0") recebido pelo WebSocket da página. */
function lerQuadroWs(dados, ctx) {
  const s = String(dados ?? '')
  if (!s.startsWith('MESSAGE')) return { chave: null, eventos: [] }
  const fimCab = s.indexOf('\n\n')
  if (fimCab < 0) return { chave: null, eventos: [] }
  const cab = s.slice(0, fimCab)
  const destino = (cab.match(/^destination:(.*)$/m) ?? [])[1] ?? ''
  const corpo = s.slice(fimCab + 2).replace(/\u0000+$/, '')
  const r = lerResposta(destino.includes('chat') || destino.includes('mensage') ? `${destino}/chat` : destino + '/', corpo, ctx)
  return { chave: r.chave, eventos: r.eventos }
}

/** Itens conhecidos de um pregão (para a tela de disputa e para o motor). */
const itensDe = (ctx, chave) => [...ctx.estado.values()].filter((x) => x.chave === chave).sort((a, b) => Number(a.item) - Number(b.item))

/**
 * Código que roda DENTRO da janela do portal para enviar um lance com a sessão que o usuário abriu.
 * O token fica na página (sessionStorage) e não volta para o programa: só o resultado volta.
 */
function codigoEnviarLance({ apiBase, chave, item, valor, faseBruta }) {
  if (!/^https:\/\/[a-z0-9.-]+\/comprasnet-disputa\/api$/.test(String(apiBase))) throw new Error('Endereço da disputa desconhecido')
  if (!/^\d{17}$/.test(String(chave)) || !/^\d{1,5}$/.test(String(item)) || !(valor > 0)) throw new Error('Lance inválido')
  const url = `${apiBase}/v1/compras/${chave}/itens/${item}/lances`
  const corpo = JSON.stringify({ valorInformado: valor, ...(faseBruta != null ? { faseItem: faseBruta } : {}) })
  return `(async () => {
    const t = sessionStorage.getItem('accessToken');
    if (!t) return { ok: false, status: 0, mensagem: 'Sessão do portal não encontrada. Faça o login de novo na janela do portal.' };
    try {
      const r = await fetch(${JSON.stringify(url)}, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: ${JSON.stringify(corpo)} });
      const texto = await r.text();
      let m = ''; try { const j = JSON.parse(texto); m = j.message || j.mensagem || j.detail || j.erro || ''; } catch (e) { m = texto.slice(0, 300); }
      return { ok: r.ok, status: r.status, mensagem: String(m).slice(0, 300) };
    } catch (e) { return { ok: false, status: 0, mensagem: String((e && e.message) || e).slice(0, 200) }; }
  })()`
}

/**
 * Endereço da sala de disputa de uma compra, no mesmo servidor da lista de compras (produção ou treinamento).
 * Ainda não confirmado numa disputa real: se a sala não abrir, o programa mostra a janela do portal.
 */
function salaDe(origem, chave) {
  if (!/^https:\/\/[a-z0-9.-]+\.serpro\.gov\.br$/.test(String(origem)) || !/^\d{17}$/.test(String(chave))) return null
  return `${origem}/comprasnet-web/seguro/fornecedor/compras/${chave}/disputa`
}

/** Participações vistas (mais recentes primeiro, as com sessão marcada antes). */
const participacoesDe = (ctx) => [...(ctx.participacoes?.values() ?? [])]
  .sort((a, b) => String(b.abertura ?? b.fimPropostas ?? '').localeCompare(String(a.abertura ?? a.fimPropostas ?? '')))

// Peças de leitura tolerante, reaproveitadas pelos conectores dos outros portais (generico.cjs).
const interno = { objetos, pegar, textoDe, lerMensagem, lerItem, lerRanking, K_TEXTO }

module.exports = { interno, id, nome, entradas, disputas, paginaDoPortal, chaveDaUrl, interessa, interessaWs, indicaLogin, tituloDaChave, tituloParticipacao, corrigirTitulo, nomeModalidade, lerResposta, lerQuadroWs, itensDe, faseAberta, faseFinal, codigoEnviarLance, apiBaseDe, horaBrasilia, chaveDaCompra, salaDe, participacoesDe, faseDe }
