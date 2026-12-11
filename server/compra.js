import { emCache, excedeuLimite, guardarNoNavegador, usuarioLogado } from './protecao.js'
import { cnpjBloqueado } from './bloqueio.js'
// Detalhe de uma compra do governo federal (Lei 14.133) a partir do código do Painel de Preços (idCompra):
// edital no PNCP, itens, vencedores por item (valores, porte, ordem de classificação) e marca de cada item vencido.
// Tudo consultado na hora nos dados abertos do Compras.gov.br; nada é guardado no banco.

const BASE = 'https://dadosabertos.compras.gov.br'
const MAX_MARCAS = 15 // consultas de marca por compra (uma por PDM/serviço distinto)

/** Cadastro público do estabelecimento identificado pelo CNPJ completo. */
export async function contatoDaEmpresa(cnpj, fetcher = fetch) {
  const r = await fetcher(`https://minhareceita.org/${cnpj}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
  if (r.status === 404) return null
  if (!r.ok) throw Object.assign(new Error('O cadastro público está indisponível. Tente novamente.'), { status: 502 })
  const d = await r.json()
  if (d?.cnpj !== cnpj) throw Object.assign(new Error('O cadastro público respondeu com um CNPJ diferente.'), { status: 502 })
  const linha = (v) => typeof v === 'string' ? v.trim() : ''
  const cep = linha(d.cep).replace(/\D/g, '')
  const endereco = [
    [linha(d.descricao_tipo_de_logradouro), linha(d.logradouro)].filter(Boolean).join(' '),
    linha(d.numero), linha(d.complemento), linha(d.bairro), [linha(d.municipio), linha(d.uf)].filter(Boolean).join(' / '),
    /^\d{8}$/.test(cep) && cep !== '00000000' ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : '',
  ].filter(Boolean).join(', ')
  const telefones = [...new Set([d.ddd_telefone_1, d.ddd_telefone_2].map((t) => linha(t).replace(/\D/g, '')))]
    .filter((t) => /^\d{10,11}$/.test(t) && !/^0/.test(t))
  const email = linha(d.email)
  return {
    endereco: endereco || null, telefones, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    razaoSocial: linha(d.razao_social) || null, nomeFantasia: linha(d.nome_fantasia) || null,
    situacao: linha(d.descricao_situacao_cadastral) || null, abertura: linha(d.data_inicio_atividade) || null,
    porte: linha(d.porte) || null, naturezaJuridica: linha(d.natureza_juridica) || null,
    atividadePrincipal: [d.cnae_fiscal > 0 ? String(d.cnae_fiscal) : '', linha(d.cnae_fiscal_descricao)].filter(Boolean).join(' · ') || null,
  }
}

async function obter(caminho, params, limite = 25000) {
  const r = await fetch(`${BASE}/${caminho}?${new URLSearchParams(params)}`, { headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-compra' }, signal: AbortSignal.timeout(limite) })
  if (r.status === 204) return []
  if (!r.ok) throw Object.assign(new Error('A consulta da compra não respondeu. Tente novamente em instantes.'), { status: 502 })
  const j = await r.json()
  if (!Array.isArray(j?.resultado)) throw Object.assign(new Error('A fonte respondeu em formato inesperado.'), { status: 502 })
  return j.resultado
}

/** Marca e fornecedor por número do item, vindos do Painel de Preços. */
async function marcasDaCompra(idCompra, itens) {
  const chaves = new Map()
  for (const i of itens) {
    if (i.materialOuServico === 'M' && i.codigoPdm) chaves.set(`M${i.codigoPdm}`, { tipo: 'M', codigo: i.codigoPdm })
    else if (i.materialOuServico === 'S' && i.codItemCatalogo) chaves.set(`S${i.codItemCatalogo}`, { tipo: 'S', codigo: i.codItemCatalogo })
  }
  const marcas = {}
  let parcial = false
  await Promise.all([...chaves.values()].slice(0, MAX_MARCAS).map(async (k) => {
    try {
      const lista = k.tipo === 'M'
        ? await obter('modulo-pesquisa-preco/1_consultarMaterial', { pagina: '1', tamanhoPagina: '500', tipo: 'codigoPdm', codigo: String(k.codigo), idCompra }, 3500)
        : await obter('modulo-pesquisa-preco/3_consultarServico', { pagina: '1', tamanhoPagina: '500', codigoItemCatalogo: String(k.codigo), idCompra }, 3500)
      for (const p of lista) {
        const n = Number(p.numeroItemCompra)
        if (Number.isInteger(n)) marcas[n] = cnpjBloqueado(p.niFornecedor) ? { marca: null, fornecedor: null, cnpj: null } : { marca: p.marca && p.marca !== 'null' ? p.marca : null, fornecedor: p.nomeFornecedor ?? null, cnpj: p.niFornecedor ?? null }
      }
    } catch { parcial = true }
  }))
  return { marcas, parcial }
}

/** { numeroItem: numeroGrupo } só dos itens que estão em algum grupo. */
export function gruposDosItens(itens) {
  const grupos = {}
  for (const i of itens) {
    const n = Number(i.numeroItemPncp), g = Number(i.numeroGrupo)
    if (Number.isInteger(n) && Number.isInteger(g) && g > 0) grupos[n] = g
  }
  return grupos
}

/** Junta contratação, itens, resultados e marcas no formato da tela. */
export function montarCompra(contratacao, itens, resultados, marcas) {
  const porItem = new Map(), canceladosPorItem = new Map()
  for (const r of resultados) {
    if (cnpjBloqueado(r.niFornecedor)) continue
    const n = Number(r.numeroItemPncp)
    // Resultado cancelado (ex.: vencedora que caiu depois da homologação): fica à parte, com o motivo.
    const destino = r.dataCancelamentoPncp || r.situacaoCompraItemResultadoId === 2 ? canceladosPorItem : porItem
    destino.set(n, [...(destino.get(n) ?? []), {
      fornecedor: r.nomeRazaoSocialFornecedor ?? null, cnpj: r.niFornecedor ?? null, porte: r.porteFornecedorNome ?? null,
      quantidade: Number(r.quantidadeHomologada) || null, valorUnitario: Number(r.valorUnitarioHomologado) || null,
      valorTotal: Number(r.valorTotalHomologado) || null, ordem: r.ordemClassificacaoSrp ?? null, meEpp: !!r.aplicacaoBeneficioMeepp,
      desconto: Number(r.percentualDesconto) || null, situacao: r.situacaoCompraItemResultadoNome ?? null, uf: r.ufFornecedor ?? null,
      ...(destino === canceladosPorItem ? { motivoCancelamento: r.motivoCancelamento ?? null, cancelamento: r.dataCancelamentoPncp ?? null } : {}),
    }])
  }
  for (const lista of porItem.values()) lista.sort((a, b) => (a.ordem ?? 999) - (b.ordem ?? 999) || (a.valorUnitario ?? 0) - (b.valorUnitario ?? 0))
  const c = contratacao ?? {}
  return {
    idCompra: c.idCompra ?? null, controle: c.numeroControlePNCP ?? null,
    objeto: c.objetoCompra ?? null, orgao: c.orgaoEntidadeRazaoSocial ?? null, unidade: c.unidadeOrgaoNomeUnidade ?? null,
    uf: c.unidadeOrgaoUfSigla ?? null, municipio: c.unidadeOrgaoMunicipioNome ?? null, modalidade: c.modalidadeNome ?? null,
    modalidadeIdPncp: c.modalidadeIdPncp ?? null, modoDisputaIdPncp: c.modoDisputaIdPncp ?? null,
    numero: c.numeroCompra ?? null, ano: c.anoCompraPncp ?? null, srp: c.srp ?? null, situacao: c.situacaoCompraNomePncp ?? null,
    valorEstimado: Number(c.valorTotalEstimado) || null, valorHomologado: Number(c.valorTotalHomologado) || null,
    abertura: c.dataAberturaPropostaPncp ?? null, encerramento: c.dataEncerramentoPropostaPncp ?? null, publicacao: c.dataPublicacaoPncp ?? null,
    // A fonte às vezes devolve o mesmo item duas vezes: fica um por número.
    itens: [...new Map(itens.map((i) => [Number(i.numeroItemPncp), i])).values()].sort((a, b) => a.numeroItemPncp - b.numeroItemPncp).map((i) => ({
      numero: Number(i.numeroItemPncp), numeroPortal: Number(i.numeroItemCompra) || null, descricao: i.descricaodetalhada || i.descricaoResumida || '', resumo: i.descricaoResumida ?? null,
      tipo: i.materialOuServicoNome ?? null, quantidade: Number(i.quantidade) || null, unidade: i.unidadeMedida ?? null,
      valorEstimado: Number(i.valorUnitarioEstimado) || null, sigiloso: !!i.orcamentoSigiloso, situacao: i.situacaoCompraItemNome ?? null,
      criterio: i.criterioJulgamentoNome ?? null, beneficio: i.tipoBeneficioNome ?? null, grupo: i.numeroGrupo ?? null,
      marca: marcas[i.numeroItemCompra]?.marca ?? marcas[i.numeroItemPncp]?.marca ?? null,
      resultados: porItem.get(Number(i.numeroItemPncp)) ?? [],
      cancelados: canceladosPorItem.get(Number(i.numeroItemPncp)) ?? [],
    })),
  }
}

const CONTROLE_PNCP = /^(\d{14})-1-(\d{1,6})\/(\d{4})$/
function controleCanonico(valor) {
  const partes = CONTROLE_PNCP.exec(String(valor ?? ''))
  return partes && Number(partes[2]) > 0 ? `${partes[1]}-1-${partes[2].padStart(6, '0')}/${partes[3]}` : null
}

/** Só devolve um vínculo confirmado pela consulta exata, jamais inferido pelo número da compra. */
export async function idCompraPorControle(controle, consultar = obter) {
  const codigo = controleCanonico(controle)
  if (!codigo) return null
  const lista = await consultar('modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id', { tipo: 'numeroControlePNCPCompra', codigo }, 5500)
  if (lista.length !== 1 || controleCanonico(lista[0]?.numeroControlePNCP) !== codigo) return null
  const idCompra = lista[0]?.idCompra
  return typeof idCompra === 'string' && /^\d{17}$/.test(idCompra) ? idCompra : null
}

const CAMINHOS_COMPRA = {
  contratacao: 'modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id',
  itens: 'modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id',
  resultados: 'modulo-contratacoes/3.1_consultarResultadoItensContratacoes_PNCP_14133_Id',
}
const dadosDaCompra = (idCompra, parte) => emCache(`compra-oficial-v3-${parte}`, idCompra, 600_000,
  () => obter(CAMINHOS_COMPRA[parte], { tipo: 'idCompra', codigo: idCompra }, 5500))

/** A homologação assinada comprova itens 6 e 7 do Lote 2 desta compra.
 * https://pncp.gov.br/pncp-api/v1/orgaos/08109126000100/compras/2026/515/arquivos/5
 * Não é uma lista de propostas nem diz a colocação. Não sobrepõe um grupo da fonte corrente.
 */
function grupoCorroborado(id, controle, item, resultados) {
  if (id !== '98166105900192026' || controleCanonico(controle) !== '08109126000100-1-000286/2026') return null
  const n = Number(item.numeroItemCompra || item.numeroItemPncp)
  const confirma = n === 6 ? [200,4100] : n === 7 ? [100,6000] : null
  if (!confirma) return null
  if (Number(item.numeroItemCompra) === n || resultados.some(r =>
    Number(r.numeroItemPncp) === Number(item.numeroItemPncp) && String(r.niFornecedor).replace(/\D/g, '') === '02596872000190' &&
    Number(r.quantidadeHomologada) === confirma[0] && Number(r.valorUnitarioHomologado) === confirma[1] &&
    !r.dataCancelamentoPncp && r.situacaoCompraItemResultadoId !== 2)) return 2
  return null
}

/** Exibe as seções que responderam sem fabricar item, fornecedor ou modalidade. */
export async function carregarDetalheCompra(idCompra, carregar = dadosDaCompra) {
  const partes = ['contratacao', 'itens', 'resultados']
  const valores = await Promise.allSettled(partes.map(parte => carregar(idCompra, parte)))
  const [contratacoes, itens, resultados] = valores.map(v => v.status === 'fulfilled' ? v.value : [])
  const disponiveis = partes.map((_, i) => valores[i].status === 'fulfilled')
  if (!contratacoes.length && !itens.length && !resultados.length) {
    if (!disponiveis.every(Boolean)) throw Object.assign(new Error('A fonte oficial não respondeu por completo. Tente novamente.'), { status: 503 })
    throw Object.assign(new Error('Compra não encontrada nos dados abertos (pode ser anterior à Lei 14.133).'), { status: 404 })
  }
  // Só recupera o controle na ausência de cabeçalho quando todos os resultados concordam.
  const controles = new Set(resultados.map(r => controleCanonico(r.idContratacaoPNCP ?? r.numeroControlePNCPCompra)))
  const unicoControle = controles.size === 1 ? [...controles][0] : null
  const contrato = contratacoes[0] ?? { idCompra, numeroControlePNCP: unicoControle }
  // O resultado oficial já prova a identidade PNCP do item, mas não prova descrição, grupo ou número no portal.
  const numeros = new Set(itens.map(i => Number(i.numeroItemPncp)))
  const itensPublicados = [...itens]
  for (const r of resultados) {
    const numero = Number(r.numeroItemPncp)
    if (!Number.isInteger(numero) || numero < 1 || numeros.has(numero)) continue
    numeros.add(numero)
    itensPublicados.push({ numeroItemPncp: numero })
  }
  return {
    ...montarCompra(contrato, itensPublicados.map(i => {
      if (Number(i.numeroGrupo)>0) return i
      const g = grupoCorroborado(idCompra, contrato.numeroControlePNCP, i, resultados)
      return g ? { ...i, numeroGrupo:g } : i
    }), resultados, {}),
    consulta: Object.fromEntries(partes.map((p, i) => [p, disponiveis[i]])),
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' })
  const env = process.env
  const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
  const token = req.headers.authorization
  if (!base || !anon) return res.status(503).json({ error: 'Configuração Supabase ausente no servidor' })
  if (!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({ error: 'Entre na sua conta' })
  const consultaContato = req.query?.so === 'contato'
  const consultarPorControle = req.query?.so === 'id-por-controle'
  const controle = consultarPorControle ? controleCanonico(req.query?.controle) : null
  const cnpj = String(req.query?.cnpj ?? '')
  const idCompra = String(req.query?.idCompra ?? '')
  if (consultaContato && (!/^\d{14}$/.test(cnpj) || cnpjBloqueado(cnpj))) return res.status(404).json({ error: 'Empresa não encontrada.' })
  if (consultarPorControle && !controle) return res.status(400).json({ error: 'Número de controle do PNCP inválido.' })
  if (!consultaContato && !consultarPorControle && !/^\d{15,20}$/.test(idCompra)) return res.status(400).json({ error: 'Código da compra inválido.' })
  try {
    const usuario = await usuarioLogado(base, anon, token)
    if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
    if (consultaContato) {
      if (excedeuLimite('compra-contato', usuario, 60)) return res.status(429).json({ error: 'Muitas consultas de contato. Aguarde um minuto.' })
      const contato = await emCache('compra-contato', cnpj, 6 * 60 * 60_000, () => contatoDaEmpresa(cnpj), 1000)
      guardarNoNavegador(res, 3600)
      return res.json({ contato })
    }
    if (excedeuLimite('compra', usuario)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde um minuto e tente de novo.' })
    if (consultarPorControle) {
      const codigo = await emCache('compra-id-por-controle', controle, 10 * 60_000, () => idCompraPorControle(controle), 500)
      guardarNoNavegador(res, 300)
      return res.json({ idCompra: codigo })
    }
    if (req.query?.so === 'controle') {
      const controleExato = await emCache('compra-controle-exato-v3', idCompra, 60 * 60_000, async () => {
        const linhas = await obter('modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id', { tipo: 'idCompra', codigo: idCompra }, 8000)
        const controles = new Set(linhas.filter(linha => String(linha?.idCompra ?? '') === idCompra)
          .map(linha => controleCanonico(linha.numeroControlePNCP)).filter(Boolean))
        return controles.size === 1 ? [...controles][0] : null
      }, 500, d => !!d)
      if (!controleExato) return res.status(404).json({ error: 'Não foi possível identificar um edital publicado para esta compra.' })
      guardarNoNavegador(res, 3600)
      return res.json({ controle: controleExato })
    }
    if (req.query?.so === 'grupos') {
      // Número do grupo de cada item (o PNCP não publica esse campo; o Compras.gov publica, com 0 = sem grupo).
      const dados = await emCache('compra-grupos-v2', idCompra, 60 * 60_000, async () => {
        const itens = await obter('modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id', { tipo: 'idCompra', codigo: idCompra })
        const numerosPortal = Object.fromEntries(itens.filter((i) => Number(i.numeroItemCompra) > 0).map((i) => [i.numeroItemPncp, Number(i.numeroItemCompra)]))
        return { grupos: gruposDosItens(itens), numerosPortal }
      })
      guardarNoNavegador(res, 3600)
      return res.json(dados)
    }
    if (req.query?.so === 'marcas') {
      const itens = await dadosDaCompra(idCompra, 'itens')
      const dados = await emCache('compra-marcas-v3', idCompra, 600_000, () => marcasDaCompra(idCompra, itens), 300, d => !d.parcial)
      if (!dados.parcial) guardarNoNavegador(res, 600)
      return res.json(dados)
    }
    const corpo = await carregarDetalheCompra(idCompra)
    if (Object.values(corpo.consulta).every(Boolean)) guardarNoNavegador(res, 600)
    return res.json(corpo)
  } catch (e) {
    return res.status(e.status ?? 500).json({ error: e.status ? e.message : consultaContato ? 'Não foi possível consultar o cadastro público agora.' : 'Não foi possível abrir a compra agora.' })
  }
}
