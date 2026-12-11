import { open } from 'node:fs/promises'

export const UFS_PCA = new Set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' '))
const maxBytes = 12 * 1024 * 1024
const maxItens = 25_000
export const PCA_ORGAOS_POR_PAGINA = 10
export const PCA_MAX_PAGINA = 2500
const maxItensPorOrgao = 12
const RE_PLANO = /^(\d{14})\/(20[2-9]\d)\/([1-9]\d{0,11})$/
const RE_ID = /^(\d{14})\/(20[2-9]\d)\/([1-9]\d{0,11})\/([1-9]\d{0,11})$/
const esferaOficial = new Set(['F', 'E', 'M', 'D'])
const txt = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) || null : null
const positivo = v => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
const dia = v => typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v ? v : null
export const normalPcaProduto = v => (typeof v === 'string' ? v.slice(0,8000) : '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export function prepararIndicePca(raw) {
  if (raw?.versao !== 1 || raw?.fonte !== 'PNCP/PCA' || !dia(raw.dataColeta) || raw.escopo !== 'parcial' ||
      !Array.isArray(raw.itens) || raw.itens.length > maxItens ||
      (raw.planos != null && (!Array.isArray(raw.planos) || raw.planos.length > maxItens))) return null
  const rows = [], ids = new Set(), planos = new Map()
  for (const p of raw.planos ?? []) {
    const m = typeof p?.id === 'string' ? RE_PLANO.exec(p.id) : null
    const orgao = txt(p?.orgao,255)
    if (!m || !orgao || planos.has(p.id) || (p.uf != null && !UFS_PCA.has(p.uf))) return null
    const [,cnpj,a,seq] = m
    planos.set(p.id, { cnpj, ano:Number(a), orgao, uf:p.uf ?? null, esfera:esferaOficial.has(p.esfera) ? p.esfera : null,
      url:`https://pncp.gov.br/app/pca/${cnpj}/${a}/${Number(seq)}` })
  }
  for (const x of raw.itens) {
    const identidad = typeof x?.id === 'string' ? RE_ID.exec(x.id) : null
    const descricao = txt(x?.descricao, 2048), orgao = txt(x?.orgao, 255)
    if (!identidad || !descricao || !orgao || ids.has(x.id)) return null
    const [, cnpj, a, p, n] = identidad
    const [ano, plano, numero] = [a,p,n].map(Number)
    if (x.dataDesejada != null && !dia(x.dataDesejada)) return null
    if (x.uf != null && !UFS_PCA.has(x.uf)) return null
    const item = {
      id:x.id, cnpj, orgao, ano, plano, numero, descricao, ...(x.descricaoDoGrupo === true ? {descricaoDoGrupo:true} : {}), uf:x.uf ?? null,
      esfera:esferaOficial.has(x.esfera) ? x.esfera : null, unidade:txt(x.unidade,255),
      categoria:txt(x.categoria,255), classificacao:txt(x.classificacao,255), grupo:txt(x.grupo,255),
      codigoItem:txt(x.codigoItem,100), medida:txt(x.medida,60), dataDesejada:x.dataDesejada ?? null,
      quantidade:positivo(x.quantidade), valorEstimado:positivo(x.valorEstimado), url:`https://pncp.gov.br/app/pca/${cnpj}/${ano}/${plano}`,
    }
    const chavePlano = `${cnpj}/${a}/${p}`
    const anterior = planos.get(chavePlano)
    if (anterior && (anterior.orgao !== orgao || anterior.uf !== item.uf || anterior.esfera !== item.esfera)) return null
    planos.set(chavePlano, { cnpj, ano, orgao, uf:item.uf, esfera:item.esfera, url:item.url })
    if (planos.size > maxItens) return null
    rows.push({ item, tokens:new Set(normalPcaProduto([item.descricao,item.codigoItem,txt(x.pdmDescricao,255)].filter(Boolean).join(' ')).split(' ')) })
    ids.add(item.id)
  }
  return planos.size ? { dataColeta:raw.dataColeta, rows, planos:[...planos.values()],
    escopoBusca:raw.escopoBusca ?? null, anoEscopo:raw.ano ?? null, tipoEscopo:raw.tipo ?? null, classeEscopo:raw.classe ?? null, codigoItemExatoEscopo:raw.codigoItemExato ?? null } : null
}

const leituras=new Map()
export async function lerIndicePca(path) {
  if (typeof path !== 'string' || !path) return null
  const leitura=leituras.get(path)
  if (leitura && leitura.ate > Date.now()) return leitura.promise
  const promise = (async () => {
    const arq = await open(path,'r')
    try {
      const stat = await arq.stat()
      if (!stat.isFile() || stat.size < 2 || stat.size > maxBytes) return null
      const buffer = Buffer.alloc(stat.size + 1)
      const { bytesRead } = await arq.read(buffer, 0, buffer.length, 0)
      if (bytesRead !== stat.size) return null
      return prepararIndicePca(JSON.parse(buffer.subarray(0,bytesRead).toString('utf8')))
    } finally { await arq.close() }
  })().catch(() => null)
  if (leituras.size>=8) leituras.delete(leituras.keys().next().value)
  leituras.set(path,{ promise, ate:Date.now()+5*60_000 })
  return promise
}

// Um arquivo por ano evita carregar todo o histórico numa busca.
export function combinarIndicePcaAno(principal, lote, ano, hoje) {
  const partes = [principal, lote].filter(p => p && p.dataColeta <= hoje && p.planos.some(plan => plan.ano === ano))
  if (!partes.length) return null
  const planos = new Map(), itens = new Map()
  for (const parte of partes) {
    for (const p of parte.planos) if (p.ano === ano && !planos.has(p.url)) planos.set(p.url, p)
    for (const row of parte.rows) {
      const i = row.item, p = planos.get(i.url)
      if (i.ano === ano && p && p.orgao === i.orgao && p.uf === i.uf && p.esfera === i.esfera && !itens.has(i.id)) itens.set(i.id, row)
    }
  }
  return { dataColeta:partes.map(p => p.dataColeta).sort().at(-1), planos:[...planos.values()], rows:[...itens.values()] }
}

const collator = new Intl.Collator('pt-BR', { sensitivity:'base', numeric:true })
const compararItens = (a,b) => (a.dataDesejada ?? '9999').localeCompare(b.dataDesejada ?? '9999') || a.id.localeCompare(b.id)
const comuns = new Set(['a','as','de','da','das','do','dos','e','em','o','os','para','por','com','no','na'])
export const termosPca = s => [...new Set(normalPcaProduto(s).split(' ').filter(t => t && !comuns.has(t)))]
const termosOrgaoPca = s => {
  const palavras = termosPca(s)
  const especificas = palavras.filter(t => !['prefeitura','municipio','municipal'].includes(t))
  return especificas.length ? especificas : palavras
}
const temTodos = (valores, termos) => termos.every(t => valores.has(t))

// Aggregate only verified, filtered items, before the list preview is capped.
export function resumirItensPcaOrgao(itens) {
  const mensal = new Map(), categorias = new Map()
  let semData = 0, comValor = 0, valorCentavos = 0, valorSomavel = true
  for (const item of itens) {
    if (item.dataDesejada) {
      const mes = item.dataDesejada.slice(0,7)
      mensal.set(mes,(mensal.get(mes) ?? 0)+1)
    } else semData++
    if (item.valorEstimado != null && Number.isFinite(item.valorEstimado) && item.valorEstimado > 0) {
      comValor++
      const centavos = Math.round(item.valorEstimado*100)
      if (!Number.isSafeInteger(valorCentavos+centavos)) valorSomavel = false
      else valorCentavos += centavos
    }
    const chave = normalPcaProduto(item.categoria)
    const categoria = categorias.get(chave) ?? { id:chave, nome:chave ? item.categoria : 'Não informada', itens:0 }
    categoria.itens++
    categorias.set(chave,categoria)
  }
  const ordenadas = [...categorias.values()].sort((a,b) => b.itens-a.itens || collator.compare(a.nome,b.nome))
  const porCategoria = ordenadas.slice(0,5)
  if (ordenadas.length > 5) porCategoria.push({ id:'_outras', nome:'Outras categorias', itens:ordenadas.slice(5).reduce((n,x)=>n+x.itens,0) })
  return {
    semData, comValor, valorEstimado:comValor && valorSomavel ? valorCentavos/100 : null,
    porMes:[...mensal].sort(([a],[b])=>a.localeCompare(b)).map(([id,itens])=>({ id, itens })),
    porCategoria,
  }
}

export function facetasPca(indice, filtros, desde) {
  const ufs = new Map(), esferas = new Map()
  const adicionar = (mapa, id, cnpj) => {
    if (!id) return
    if (!mapa.has(id)) mapa.set(id, new Set())
    mapa.get(id).add(cnpj)
  }
  if (indice && indice.dataColeta <= desde) for (const p of indice.planos) {
    if (p.ano !== filtros.ano) continue
    if (!filtros.esfera || p.esfera === filtros.esfera) adicionar(ufs, p.uf, p.cnpj)
    if (!filtros.uf || p.uf === filtros.uf) adicionar(esferas, p.esfera, p.cnpj)
  }
  const preparar = mapa => [...mapa].sort(([a],[b]) => a.localeCompare(b)).map(([id,orgs]) => ({ id, orgaos:orgs.size }))
  return { ufs:preparar(ufs), esferas:preparar(esferas) }
}

export function buscarIndicePca(index, { ano, termo = '', uf = '', esfera = '', nomeOrgao = '', pagina = 1, limiteItens = maxItensPorOrgao }, desde) {
  const indisponivel = { ano, desde, estado:'indisponivel', dataColeta:null, orgaos:[], pagina:1, totalPaginas:null }
  if (!index || index.dataColeta > desde || !index.planos.some(p => p.ano === ano && (!uf || p.uf === uf))) return indisponivel
  const historico = ano <= Number(desde.slice(0,4)) && !index.escopoBusca
  const termos = termosPca(termo), termosOrgao = termosOrgaoPca(nomeOrgao)
  const cnpj = /^[\d./-]+$/.test(nomeOrgao) ? nomeOrgao.replace(/\D/g, '') : null
  const filtraPlano = p => p.ano === ano && (!uf || p.uf === uf) && (!esfera || p.esfera === esfera) &&
    (cnpj != null ? p.cnpj === cnpj : temTodos(new Set(termosPca(p.orgao)), termosOrgao))
  const grupos = new Map(), filtrados = [], porUf = new Map()
  const adicionar = p => {
    let grupo = grupos.get(p.cnpj)
    if (!grupo) {
      grupo = { cnpj:p.cnpj, nome:p.orgao, ufs:new Set(), esferas:new Set(), referencias:new Set(), encontrados:0, itens:[] }
      grupos.set(p.cnpj,grupo)
    }
    if (collator.compare(p.orgao, grupo.nome) < 0) grupo.nome = p.orgao
    if (p.uf) grupo.ufs.add(p.uf)
    if (p.esfera) grupo.esferas.add(p.esfera)
    grupo.referencias.add(p.url)
    return grupo
  }
  // Estado/órgão lista planos indexados, mesmo sem itens futuros verificados. Palavra-chave exige correspondência em item.
  if (!termos.length) for (const p of index.planos) if (filtraPlano(p)) adicionar(p)
  for (const { item, tokens } of index.rows) {
    if (!filtraPlano(item) || (!historico && item.dataDesejada && item.dataDesejada < desde) || !temTodos(tokens, termos)) continue
    const grupo = adicionar(item)
    grupo.encontrados++
    grupo.itens.push(item)
    filtrados.push(item)
    if (item.uf) porUf.set(item.uf, (porUf.get(item.uf) ?? 0) + 1)
  }
  const ordenados = [...grupos.values()].sort((a,b) => collator.compare(a.nome,b.nome) || a.cnpj.localeCompare(b.cnpj))
  const totalPaginas = Math.max(1, Math.ceil(ordenados.length / PCA_ORGAOS_POR_PAGINA))
  const atual = Math.min(pagina, totalPaginas)
  const resultado = ordenados.slice((atual-1)*PCA_ORGAOS_POR_PAGINA, atual*PCA_ORGAOS_POR_PAGINA).map(g => ({
    ...g, ufs:[...g.ufs].sort(), esferas:[...g.esferas].sort(), referencias:[...g.referencias].sort().slice(0,3),
    resumo:resumirItensPcaOrgao(g.itens),
    itens:g.itens.sort(compararItens).slice(0,limiteItens), itensLimitados:g.itens.length>limiteItens,
  }))
  const panorama = !index.escopoBusca ? { ...resumirItensPcaOrgao(filtrados), itens:filtrados.length, orgaos:grupos.size,
    porUf:[...porUf].sort(([a],[b])=>a.localeCompare(b)).map(([id,itens])=>({id,itens})),
    semUf:filtrados.length-[...porUf.values()].reduce((a,b)=>a+b,0) } : undefined
  return { ...indisponivel, estado:'parcial', dataColeta:index.dataColeta, orgaos:resultado, pagina:atual, totalPaginas, ...(panorama ? {panorama} : {}) }
}
