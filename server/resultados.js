import { emCache, excedeuLimite, guardarNoNavegador, usuarioLogado } from './protecao.js'
import { cnpjBloqueado } from './bloqueio.js'
// Análise de empresa sob demanda: itens vencidos (resultados homologados) por CNPJ, direto da fonte oficial
// de dados abertos do Compras.gov.br (Lei 14.133, publicados no PNCP). Nada é guardado no banco.
// Opcional: sanções no Portal da Transparência (CEIS e CNEP), quando PORTAL_TRANSPARENCIA_CHAVE existir.

const FONTE = 'https://dadosabertos.compras.gov.br/modulo-contratacoes/3_consultarResultadoItensContratacoes_PNCP_14133'
const TRANSPARENCIA = 'https://api.portaldatransparencia.gov.br/api-de-dados'
const MAX_PAGINAS = 24 // até 12.000 itens vencidos por consulta, somando todas as janelas
const MAX_DIAS = 6 * 366 + 2 // período de até 6 anos
const PARALELO = 6
const DIA = 86_400_000
const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d))

/** A fonte aceita no máximo 365 dias por consulta: divide o período em janelas, da mais recente para a mais antiga. */
export function janelasPeriodo(de, ate) {
  const iso = (t) => new Date(t).toISOString().slice(0, 10)
  const inicio = Date.parse(de), janelas = []
  for (let fim = Date.parse(ate); fim >= inicio; fim -= 366 * DIA) janelas.push({ de: iso(Math.max(inicio, fim - 365 * DIA)), ate: iso(fim) })
  return janelas
}

/** Resume os resultados de itens de um fornecedor. */
export function resumirResultados(resultados) {
  const validos = resultados.filter((r) => !r.dataCancelamentoPncp && r.situacaoCompraItemResultadoId !== 2)
  const valor = (r) => {
    const v = Number(r.valorTotalHomologado)
    return Number.isFinite(v) && v > 0 && v < 1e11 ? v : 0
  }
  const porUf = {}, porOrgao = {}, editais = new Set()
  let total = 0, meEpp = 0
  for (const r of validos) {
    const v = valor(r)
    total += v
    if (r.unidadeOrgaoUfSigla) porUf[r.unidadeOrgaoUfSigla] = (porUf[r.unidadeOrgaoUfSigla] ?? 0) + v
    if (r.orgaoEntidadeCnpj) {
      const o = (porOrgao[r.orgaoEntidadeCnpj] ??= { cnpj: r.orgaoEntidadeCnpj, itens: 0, valor: 0 })
      o.itens += 1; o.valor += v
    }
    if (r.idContratacaoPNCP) editais.add(r.idContratacaoPNCP)
    if (r.aplicacaoBeneficioMeepp) meEpp += 1
  }
  // Sazonalidade: valor e itens vencidos por mês (AAAA-MM).
  const porMes = {}
  for (const r of validos) {
    const mes = String(r.dataResultadoPncp ?? '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(mes)) continue
    const m = (porMes[mes] ??= { mes, itens: 0, valor: 0 })
    m.itens += 1; m.valor += valor(r)
  }
  const ordenados = [...validos].sort((a, b) => String(b.dataResultadoPncp).localeCompare(String(a.dataResultadoPncp)))
  return {
    nome: validos[0]?.nomeRazaoSocialFornecedor ?? resultados[0]?.nomeRazaoSocialFornecedor ?? null,
    porte: validos[0]?.porteFornecedorNome ?? null,
    itensVencidos: validos.length,
    editaisVencidos: editais.size,
    valorHomologado: Math.round(total * 100) / 100,
    itensComBeneficioMeEpp: meEpp,
    porUf: Object.entries(porUf).map(([uf, v]) => ({ uf, valor: Math.round(v * 100) / 100 })).sort((a, b) => b.valor - a.valor),
    principaisOrgaos: Object.values(porOrgao).sort((a, b) => b.valor - a.valor).slice(0, 10),
    porMes: Object.values(porMes).map((m) => ({ ...m, valor: Math.round(m.valor * 100) / 100 })).sort((a, b) => a.mes.localeCompare(b.mes)),
    // Compras (edital no PNCP) em que venceu algo, das mais recentes: usadas para ler as atas.
    compras: [...new Set(ordenados.map((r) => r.idContratacaoPNCP ?? r.numeroControlePNCPCompra).filter(Boolean))].slice(0, 40),
    ultimos: ordenados.slice(0, 50).map((r) => ({
      idCompra: String(r.idCompraItem ?? '').slice(0, 17) || null,
      controle: r.idContratacaoPNCP ?? r.numeroControlePNCPCompra, item: r.numeroItemPncp, data: r.dataResultadoPncp,
      uf: r.unidadeOrgaoUfSigla, orgaoCnpj: r.orgaoEntidadeCnpj, quantidade: Number(r.quantidadeHomologada) || null,
      valorUnitario: Number(r.valorUnitarioHomologado) || null, valorTotal: valor(r) || null, meEpp: !!r.aplicacaoBeneficioMeepp,
    })),
  }
}

async function paginaResultados(cnpj, janela, pagina) {
  const u = `${FONTE}?pagina=${pagina}&tamanhoPagina=500&niFornecedor=${cnpj}&dataResultadoPncpInicial=${janela.de}&dataResultadoPncpFinal=${janela.ate}`
  const r = await fetch(u, { headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-analise' }, signal: AbortSignal.timeout(25000) })
  if (r.status === 204) return { resultado: [], totalPaginas: 1 }
  if (!r.ok) throw Object.assign(new Error('A consulta de resultados não respondeu. Tente novamente em instantes.'), { status: 502 })
  const j = await r.json()
  if (!Array.isArray(j.resultado)) throw Object.assign(new Error('A fonte de resultados respondeu em formato inesperado.'), { status: 502 })
  return { resultado: j.resultado, totalPaginas: Number(j.totalPaginas) || 1 }
}

async function emLotes(tarefas, n) {
  const saida = []
  for (let i = 0; i < tarefas.length; i += n) saida.push(...await Promise.all(tarefas.slice(i, i + n).map((t) => t())))
  return saida
}

async function buscarResultados(cnpj, de, ate) {
  const janelas = janelasPeriodo(de, ate)
  // Primeira página de cada janela; depois as demais, das janelas mais recentes primeiro, até o limite.
  const primeiras = await emLotes(janelas.map((j) => () => paginaResultados(cnpj, j, 1)), PARALELO)
  const resto = []
  janelas.forEach((j, k) => { for (let p = 2; p <= primeiras[k].totalPaginas; p++) resto.push([j, p]) })
  const cabem = resto.slice(0, Math.max(0, MAX_PAGINAS - janelas.length))
  const demais = await emLotes(cabem.map(([j, p]) => () => paginaResultados(cnpj, j, p)), PARALELO)
  return { todos: [...primeiras, ...demais].flatMap((x) => x.resultado), incompleto: cabem.length < resto.length }
}

const DADOS = 'https://dadosabertos.compras.gov.br'
async function obterDados(caminho, params) {
  const r = await fetch(`${DADOS}/${caminho}?${new URLSearchParams(params)}`, { headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-analise' }, signal: AbortSignal.timeout(15000) })
  if (!r.ok) return []
  const j = await r.json().catch(() => null)
  return Array.isArray(j?.resultado) ? j.resultado : []
}

/** Perfil comprovado pelos itens vencidos; categorias genéricas da compra não definem a atuação. */
export async function perfilEmpresa(cnpj, resultados, { maxCompras = 12, maxMarcas = 24 } = {}) {
  const valor = (r) => { const v = Number(r.valorTotalHomologado); return Number.isFinite(v) && v > 0 && v < 1e11 ? v : 0 }
  const venceu = new Map(), resultadosUnicos = new Map()
  for (const r of resultados) {
    if (r.dataCancelamentoPncp || Number(r.situacaoCompraItemResultadoId) === 2) continue
    if (r.niFornecedor && String(r.niFornecedor).replace(/\D/g, '') !== cnpj) continue
    const id = String(r.idCompraItem ?? '').slice(0, 17), numero = Number(r.numeroItemPncp)
    if (!Number.isInteger(numero) || numero < 1) continue
    resultadosUnicos.set(`${id || r.idContratacaoPNCP || r.numeroControlePNCPCompra}-${numero}`, r)
    if (!/^\d{17}$/.test(id)) continue
    const m = venceu.get(id) ?? new Map(); m.set(numero, valor(r)); venceu.set(id, m)
  }
  const maiores = [...venceu.entries()].map(([id, m]) => [id, m, [...m.values()].reduce((s, v) => s + v, 0)]).sort((a, b) => b[2] - a[2]).slice(0, maxCompras)
  const fortes = new Map(), servicos = new Map(), detalhesPorItem = {}, marcaPorItem = {}, alvosMarca = new Map()
  let comprasConsultadas = 0, marcasParciais = false
  await Promise.all(maiores.map(async ([idCompra, itensVencidos]) => {
    const itens = await obterDados('modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id', { tipo: 'idCompra', codigo: idCompra }).catch(() => [])
    comprasConsultadas++
    const vistos = new Set()
    for (const i of itens) {
      const n = Number(i.numeroItemPncp)
      if (!itensVencidos.has(n) || vistos.has(n)) continue
      vistos.add(n)
      const tipo = i.materialOuServico === 'S' ? 'S' : i.materialOuServico === 'M' ? 'M' : null
      // itemCategoriaNome (ex.: TIC) pode descrever a compra inteira e até conflitar com o item.
      const descricao = String(i.descricaodetalhada || i.descricaoDetalhada || i.descricaoResumida || i.descricaoItem || i.descricao || (tipo === 'M' ? i.nomePdm : '') || '').replace(/\s+/g, ' ').trim().slice(0, 2000)
      if (descricao) {
        const chave = `${tipo || '?'}:${descricao.toLocaleUpperCase('pt-BR')}`
        const nome = descricao.toLocaleUpperCase('pt-BR')
        const f = fortes.get(chave) ?? { nome, itens: 0, valor: 0, tipo }
        f.itens++; f.valor += itensVencidos.get(n) ?? 0; fortes.set(chave, f)
        detalhesPorItem[`${idCompra}-${n}`] = { descricao, tipo }
        if (tipo === 'S') { const v = servicos.get(chave) ?? { nome, n: 0, valor: 0 }; v.n++; v.valor += itensVencidos.get(n) ?? 0; servicos.set(chave, v) }
      }
      if (tipo === 'M' && i.codigoPdm) {
        const chave = `${idCompra}-${i.codigoPdm}`, grupo = alvosMarca.get(chave) ?? { idCompra, codigoPdm: i.codigoPdm, itens: new Map() }
        grupo.itens.set(Number(i.numeroItemCompra) || n, n); alvosMarca.set(chave, grupo)
      }
    }
  }))
  const marcasDosItens = new Map()
  const consultas = [...alvosMarca.values()].slice(0, maxMarcas)
  if (consultas.length < alvosMarca.size) marcasParciais = true
  await Promise.all(consultas.map(async (c) => {
    const lista = await obterDados('modulo-pesquisa-preco/1_consultarMaterial', { pagina: '1', tamanhoPagina: '500', tipo: 'codigoPdm', codigo: String(c.codigoPdm), idCompra: c.idCompra }).catch(() => [])
    if (lista.length >= 500 || !lista.length) marcasParciais = true
    for (const p of lista) {
      if (String(p.niFornecedor).replace(/\D/g, '') !== cnpj) continue
      const n = c.itens.get(Number(p.numeroItemCompra)); if (!n) continue
      const idResposta = String(p.idCompra ?? p.idCompraItem ?? '').slice(0, 17)
      if (idResposta && idResposta !== c.idCompra) continue
      const marca = String(p.marca ?? '').trim().toLocaleUpperCase('pt-BR').slice(0,160)
      if (!marca || ['NULL','N/A','NÃO INFORMADA','NAO INFORMADA','SEM MARCA','NÃO SE APLICA','NAO SE APLICA'].includes(marca)) continue
      const chave = `${c.idCompra}-${n}`, conjunto = marcasDosItens.get(chave) ?? new Set()
      conjunto.add(marca); marcasDosItens.set(chave, conjunto)
    }
  }))
  const marcas = new Map()
  for (const [chave, opcoes] of marcasDosItens) {
    if (opcoes.size !== 1) { marcasParciais = true; continue }
    const marca = [...opcoes][0]; marcaPorItem[chave] = marca; marcas.set(marca, (marcas.get(marca) ?? 0) + 1)
  }
  const arredondar = (v) => Math.round(v * 100) / 100
  const itensDetalhados = Object.keys(detalhesPorItem).length
  const fortesOrdenados = [...fortes.values()].map(f => ({ ...f, valor: arredondar(f.valor) })).sort((a,b) => b.valor-a.valor || a.nome.localeCompare(b.nome))
  const servicosOrdenados = [...servicos.values()].map(f => ({ ...f, valor: arredondar(f.valor) })).sort((a,b) => b.n-a.n || b.valor-a.valor || a.nome.localeCompare(b.nome))
  const marcasOrdenadas = [...marcas].map(([marca,n]) => ({marca,n})).sort((a,b) => b.n-a.n || a.marca.localeCompare(b.marca))
  // Limita o tamanho da resposta sem alterar as contagens dos itens identificados.
  const limite = 300, listasLimitadas = [fortesOrdenados, servicosOrdenados, marcasOrdenadas].some(l => l.length > limite)
  return {
    fortes: fortesOrdenados.slice(0,limite),
    servicos: servicosOrdenados.slice(0,limite),
    marcas: marcasOrdenadas.slice(0,limite),
    marcaPorItem, detalhesPorItem,
    coberturaPerfil: { itensVencidos: resultadosUnicos.size, comprasVencidas: venceu.size, comprasConsultadas, itensDetalhados, itensComMarca: Object.keys(marcaPorItem).length, itensServico: [...servicos.values()].reduce((n,s) => n+s.n,0), listasLimitadas, limiteGrupos:limite, incompleto: itensDetalhados < resultadosUnicos.size || marcasParciais },
  }
}

async function buscarSancoes(cnpj, chave) {
  if (!chave) return null
  const consulta = async (base) => {
    const r = await fetch(`${TRANSPARENCIA}/${base}?codigoSancionado=${cnpj}&pagina=1`, { headers: { 'chave-api-dados': chave, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) })
    if (!r.ok) return null
    const lista = await r.json()
    return Array.isArray(lista) ? lista.map((s) => ({
      cadastro: base.toUpperCase(), tipo: s.tipoSancao?.descricaoResumida ?? s.tipoSancao?.descricaoPortal ?? null,
      orgao: s.orgaoSancionador?.nome ?? null, inicio: s.dataInicioSancao ?? null, fim: s.dataFimSancao ?? null,
    })) : null
  }
  const [ceis, cnep] = await Promise.all([consulta('ceis'), consulta('cnep')])
  if (ceis === null && cnep === null) return null
  return [...(ceis ?? []), ...(cnep ?? [])]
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
  const cnpj = String(req.query?.cnpj ?? '').replace(/\D/g, '')
  const { de, ate } = req.query ?? {}
  if (!/^\d{14}$/.test(cnpj)) return res.status(400).json({ error: 'Informe um CNPJ com 14 dígitos.' })
  if (cnpjBloqueado(cnpj)) return res.status(404).json({ error: 'Empresa não encontrada.' })
  if (!dataValida(de) || !dataValida(ate) || de > ate || Date.parse(ate) - Date.parse(de) > MAX_DIAS * DIA) return res.status(400).json({ error: 'Período inválido (máximo de 6 anos).' })
  try {
    const usuario = await usuarioLogado(base, anon, token)
    if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
    if (excedeuLimite('resultados', usuario)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde um minuto e tente de novo.' })
    const corpo = await emCache('resultados', `itens-v2|${cnpj}|${de}|${ate}`, 10 * 60_000, async () => {
      const [{ todos, incompleto }, sancoes] = await Promise.all([buscarResultados(cnpj, de, ate), buscarSancoes(cnpj, env.PORTAL_TRANSPARENCIA_CHAVE).catch(() => null)])
      const resumo = resumirResultados(todos)
      const perfil = await perfilEmpresa(cnpj, todos).catch(() => ({ fortes: [], marcas: [], servicos: [], marcaPorItem: {}, detalhesPorItem: {}, coberturaPerfil: { itensVencidos: resumo.itensVencidos, comprasConsultadas: 0, itensDetalhados: 0, itensComMarca: 0, itensServico: 0, incompleto: true } }))
      const ultimos = resumo.ultimos.map((u) => ({ ...u, marca: perfil.marcaPorItem[`${u.idCompra}-${u.item}`] ?? null, ...perfil.detalhesPorItem[`${u.idCompra}-${u.item}`] }))
      return { cnpj, de, ate, incompleto, ...resumo, ultimos, fortes: perfil.fortes, marcas: perfil.marcas, servicos: perfil.servicos, coberturaPerfil: perfil.coberturaPerfil, sancoes, sancoesDisponiveis: !!env.PORTAL_TRANSPARENCIA_CHAVE }
    })
    guardarNoNavegador(res, 600)
    return res.json(corpo)
  } catch (e) {
    return res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Não foi possível montar a análise agora.' })
  }
}
