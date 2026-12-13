import { buscarIndicePca, normalPcaProduto, prepararIndicePca, termosPca, UFS_PCA } from './mercado-pca-produto.js'

const DIRETORIO = 'https://pncp.gov.br/api/pncp/v1/orgaos/'
const MAX_PAGINAS_DIRETORIO = 3
const MAX_ORGAOS_VERIFICADOS = 3
const MAX_PLANOS_POR_ORGAO = 2
const PAGINA_DIRETORIO = 10
const PREFIXO_PREFEITURA = /^(?:prefeitura(?: municipal)?|municipio)(?: (?:de|do|da|dos|das))? /
const ALIASES_DIRETORIO = { fiocruz:'fundacao oswaldo cruz', uff:'universidade federal fluminense', ufrj:'universidade federal do rio de janeiro' }
const ORGAOS_NAO_MUNICIPAIS = new Set(['marinha','exercito','aeronautica'])
const PALAVRAS_GENERICAS = new Set(['municipal','estadual','federal','governo','secretaria','prefeitura','municipio','orgao','departamento','administracao','estado','fundo','camara'])
const COLATOR = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })

export function nomePcaConsultavel(nome) {
  const n = normalPcaProduto(nome)
  return n.length >= 3 && termosPca(n).some(t => t.length >= 3 && !PALAVRAS_GENERICAS.has(t))
}

function filtrosDoDiretorio(nome, esfera) {
  const termo = normalPcaProduto(nome)
  const n = Object.hasOwn(ALIASES_DIRETORIO, termo) ? ALIASES_DIRETORIO[termo] : termo
  const localidade = n.replace(PREFIXO_PREFEITURA, '')
  // O diretório é sensível a acentos e trabalha com trechos da razão social.
  // Prioriza a forma de cadastro dos municípios, sem trocar o termo original na validação.
  const municipal = n !== localidade || (!esfera || esfera === 'M') && !ORGAOS_NAO_MUNICIPAIS.has(n) && (termosPca(n).length <= 3 && !termosPca(n).some(t => PALAVRAS_GENERICAS.has(t)))
  return { original: n, localidade, candidato: municipal ? `municipio de ${localidade}` : n, municipal }
}

function lerOrgaoDto(d, filtro, esfera) {
  const cnpj = typeof d?.cnpj === 'string' ? d.cnpj : ''
  const nome = typeof d?.razaoSocial === 'string' ? d.razaoSocial.trim() : ''
  if (!/^\d{14}$/.test(cnpj) || !nome || nome.length > 255 || d.statusAtivo === false ||
      (esfera && d.esferaId !== esfera)) return null
  const n = normalPcaProduto(nome)
  const partes = new Set(termosPca(n))
  const palavras = termosPca(filtro.localidade)
  if (!palavras.length || !palavras.every(t => partes.has(t))) return null
  const exato = n === filtro.original || (filtro.municipal && n.replace(PREFIXO_PREFEITURA, '') === filtro.localidade)
  const grupo = cnpj.slice(0, 8)
  const matriz = cnpj.slice(8, 12) === '0001'
  return { cnpj, nome, exato, grupo, matriz, esfera: ['F','E','M','D'].includes(d.esferaId) ? d.esferaId : null }
}

const porRelevancia = (a, b) => Number(b.exato) - Number(a.exato) ||
  Number(b.matriz) - Number(a.matriz) || COLATOR.compare(a.nome, b.nome) || a.cnpj.localeCompare(b.cnpj)

async function localizarOrgaos(nome, esfera, ler, sinal, sugestoes = false) {
  const filtro = filtrosDoDiretorio(nome, esfera)
  const encontrados = new Map()
  let completou = false, incompleto = false
  async function lerPagina(termo, pagina) {
    const url = new URL(DIRETORIO)
    url.searchParams.set('razaoSocial', termo.toUpperCase())
    url.searchParams.set('pagina', String(pagina))
    try {
      const lista = await ler(url.href, sinal)
      // Se proxy remover a barra e devolver o diretório inteiro, recusar em vez de usar a página errada.
      if (!Array.isArray(lista) || lista.length > PAGINA_DIRETORIO) return null
      completou = true
      for (const d of lista) {
        const item = lerOrgaoDto(d, filtro, esfera)
        if (item) encontrados.set(item.cnpj, item)
      }
      return lista
    } catch { return null }
  }
  let consumidas = 0
  const limite = MAX_PAGINAS_DIRETORIO
  if (sugestoes) {
    // As páginas são independentes; não perder a matriz na página seguinte por latência acumulada.
    const alvos = [1, 2, 3].map(p => lerPagina(filtro.candidato, p))
    if (filtro.candidato !== filtro.original) alvos.push(lerPagina(filtro.original, 1))
    const respostas = await Promise.all(alvos)
    incompleto = respostas.some(r => r === null) || respostas[2]?.length === PAGINA_DIRETORIO ||
      (respostas.length === 4 && respostas[3]?.length === PAGINA_DIRETORIO)
  }
  for (let p = 1; p <= limite && !sugestoes && !sinal.aborted; p++) {
    consumidas++
    const lista = await lerPagina(filtro.candidato, p)
    if (!lista) { incompleto = true; break }
    if (lista.length < PAGINA_DIRETORIO || (!sugestoes && [...encontrados.values()].some(x => x.exato && x.matriz))) break
    if (p === limite) incompleto = true
  }
  if (!sugestoes && filtro.candidato !== filtro.original && ![...encontrados.values()].some(x => x.exato && x.matriz) &&
      consumidas < limite && !sinal.aborted) {
    const outra = await lerPagina(filtro.original, 1)
    if (!outra || outra.length === PAGINA_DIRETORIO) incompleto = true
  }
  const porRaiz = new Map()
  const ordenados = [...encontrados.values()].sort(porRelevancia)
  for (const o of ordenados) if (!porRaiz.has(o.grupo)) porRaiz.set(o.grupo, o)
  const candidatos = [...porRaiz.values()]
  // Uma matriz com nome exato resolve o caso típico sem consultar filiais ou fundos alheios.
  const exatos = candidatos.filter(x => x.exato)
  const filiais = ordenados.filter(o => o !== porRaiz.get(o.grupo) && o.exato)
  const opcoes = [...candidatos.slice(0, 9), ...filiais.slice(0, 3), ...candidatos.slice(9)]
  return { completou, incompleto: incompleto || sinal.aborted || candidatos.length > 12 || filiais.length > 3,
    candidatos: sugestoes ? opcoes.slice(0, 12) : (exatos.length ? exatos : candidatos).slice(0, MAX_ORGAOS_VERIFICADOS) }
}

export async function sugerirOrgaosPca(nome, esfera, { ler, sinal }) {
  const resultado = await localizarOrgaos(nome, esfera, ler, sinal, true)
  return { estado: resultado.completou ? 'consultado' : 'indisponivel', parcial: resultado.incompleto,
    orgaos: resultado.candidatos.map(({ cnpj, nome, esfera, matriz }) => ({ cnpj, nome, esfera, matriz })) }
}

export async function consultarPcaOrgaoSelecionado(filtros, desde, { lerOrgao, consultarOrgao, sinal }) {
  const vazio = buscarIndicePca(null, filtros, desde)
  const cnpj = filtros.orgaoSelecionado
  const dto = await lerOrgao(new URL(cnpj, DIRETORIO).href, sinal).catch(() => null)
  if (dto?.cnpj !== cnpj || dto.statusAtivo === false || typeof dto.razaoSocial !== 'string' || !dto.razaoSocial.trim()) return vazio
  const esfera = ['F','E','M','D'].includes(dto.esferaId) ? dto.esferaId : null
  if (filtros.esfera && filtros.esfera !== esfera) return vazio
  const c = await consultarOrgao(cnpj, filtros.ano, { ufNecessaria:filtros.uf || null, consultarUf:true, maxUnidades:3, maxPaginasItens:3, sinal }).catch(() => null)
  const planos = c?.planosVerificados ?? []
  const indice = prepararIndicePca({versao:1, fonte:'PNCP/PCA', escopo:'parcial', dataColeta:desde, planos, itens:c?.itens ?? []})
  const r = buscarIndicePca(indice, { ...filtros, nomeOrgao:cnpj, limiteItens:72 }, desde)
  const estadoOrgao = c?.estado === 'sem_plano_retornado' ? 'sem_plano_retornado' :
    !c || c.estado === 'indisponivel' ? 'indisponivel' : c.estado
  return { ...r, estado:'parcial', totalPaginas:1, orgaos:[{
    ...(r.orgaos[0] ?? { cnpj, ufs:[], esferas:esfera ? [esfera] : [], referencias:[], encontrados:0, itens:[], itensLimitados:false }),
    nome:dto.razaoSocial.trim().slice(0,255), estadoOrgao, planosConsultados:c?.planosConsultados ?? null,
  }] }
}

/** Só entram resultados com PCA oficial verificado para ano/CNPJ; nunca relata ausência nacional. */
export async function consultarPcaPorNome(filtros, desde, { ler, consultarOrgao, sinal }) {
  const vazio = buscarIndicePca(null, filtros, desde)
  if (!nomePcaConsultavel(filtros.nomeOrgao)) return vazio
  const { candidatos, completou } = await localizarOrgaos(filtros.nomeOrgao, filtros.esfera, ler, sinal)
  if (!completou) return vazio
  const buscas = await Promise.all(candidatos.map(c => consultarOrgao(c.cnpj, filtros.ano, {
    ufNecessaria: filtros.uf || null, consultarUf: true, maxUnidades: MAX_PLANOS_POR_ORGAO, sinal,
  }).catch(() => null)))
  const planos = new Map(), itens = new Map()
  for (const c of buscas) {
    for (const plano of c?.planosVerificados ?? []) {
      if (filtros.uf && !UFS_PCA.has(plano.uf)) continue
      planos.set(plano.id, plano)
    }
    for (const item of c?.itens ?? []) if (planos.has(`${item.cnpj}/${item.ano}/${item.plano}`)) itens.set(item.id, item)
  }
  const indice = prepararIndicePca({ versao:1, fonte:'PNCP/PCA', escopo:'parcial', dataColeta:desde,
    planos:[...planos.values()], itens:[...itens.values()] })
  const r = buscarIndicePca(indice, filtros, desde)
  // A listagem de órgãos pode funcionar e ainda faltar comprovação para o recorte do PCA.
  if (r.estado === 'indisponivel' && !candidatos.length) {
    return { ...r, estado:'parcial', dataColeta:desde, totalPaginas:1 }
  }
  return r
}
