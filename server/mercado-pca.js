import { resolve } from 'node:path'
// PCA/PNCP: recorte sob demanda por órgão/ano; piloto opcional somente lê amostra local.
import { categoriaPcaValida, consultarCategoriaPca } from './pca-categorias-piloto.js'
import { UFS_PCA, PCA_MAX_PAGINA, facetasPca, normalPcaProduto, termosPca, lerIndicePca, buscarIndicePca, prepararIndicePca, combinarIndicePcaAno } from './mercado-pca-produto.js'
import { consultarPcaPorNome, nomePcaConsultavel, sugerirOrgaosPca, consultarPcaOrgaoSelecionado } from './pca-busca-orgao.js'
import { emCache, excedeuLimite, usuarioLogado } from './protecao.js'
import { lerSnapshotDinamicoMercado } from './mercado-snapshot-dinamico.js'
import { fetchPncpResiliente } from './pncpHost.js'

export const RECURSO_PCA = 'recurso-contratacoes-futuras'
const BASE = 'https://pncp.gov.br/api/pncp/v1/orgaos'
const ANOS = /^20[2-9]\d$/
const ESFERAS = new Set(['F', 'E', 'M', 'D'])
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const CNPJ = /^(?:\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/
const paginaUnidades = 10
const paginaItens = 200
const maxPlanos = 3
const maxOrgaos = 3
const maxBytes = 2 * 1024 * 1024
const maxRespostas = 80
const emAndamento = new Map()
const regexData = /^\d{4}-\d{2}-\d{2}$/
const erro = (message, status) => Object.assign(new Error(message), { status })
const texto = (v, n = 255) => typeof v === 'string' ? v.trim().slice(0, n) : ''
const normal = v => texto(v, 8000).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const dataCivil = v => regexData.test(v ?? '') && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : null
const diaBrasilia = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const numeroPositivo = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null
const esferaOficial = v => ESFERAS.has(v) ? v : null

/** Ano do plano, não ano garantido da contratação. */
export function lerConsultaPca(q) {
  if (typeof q?.org !== 'string' || !UUID.test(q.org)) throw erro('Selecione a organização ativa.', 400)
  if (q.modo === 'orgaos') {
    const { nomeOrgao, esfera = '' } = q
    if (typeof nomeOrgao !== 'string' || nomeOrgao.length > 120 || !nomePcaConsultavel(nomeOrgao) || termosPca(nomeOrgao).length > 20 || typeof esfera !== 'string' || (esfera && !ESFERAS.has(esfera))) throw erro('Informe um nome de órgão válido.', 400)
    return { modo:'orgaos', org:q.org, nomeOrgao:nomeOrgao.trim(), esfera }
  }
  if (typeof q.ano !== 'string' || !ANOS.test(q.ano)) throw erro('Informe o ano do plano do PNCP.', 400)
  const modoProduto = q.modo === 'produto'
  if (q.modo !== undefined && !modoProduto) throw erro('Modo de pesquisa inválido.', 400)
  const uf = q.uf ?? ''
  if (typeof uf !== 'string' || (uf && !UFS_PCA.has(uf))) throw erro('Estado inválido.', 400)
  if (modoProduto) {
    const termo = q.termo ?? '', esfera = q.esfera ?? '', nomeOrgao = q.nomeOrgao ?? '', pagina = q.pagina ?? '1', categoria=q.categoria ?? ''
    if (categoria!==''&&!categoriaPcaValida(categoria)) throw erro('Categoria inválida.',400)
    const normalizar = v => normalPcaProduto(v)
    const validado = (v, max) => typeof v === 'string' && v.length <= max && (!v.trim() || normalizar(v).length >= 2 && termosPca(v).length > 0 && termosPca(v).length <= 20)
    if (!validado(termo,120) || !validado(nomeOrgao,120)) throw erro('Informe um termo de pesquisa válido.', 400)
    const cnpj = /^[\d./-]+$/.test(nomeOrgao.trim()) ? nomeOrgao.replace(/\D/g, '') : null
    if (cnpj != null && cnpj.length !== 14) throw erro('Informe o CNPJ completo ou pesquise pelo nome do órgão.', 400)
    const orgaoSelecionado = q.orgaoSelecionado ?? ''
    if (typeof orgaoSelecionado !== 'string' || (orgaoSelecionado && !/^\d{14}$/.test(orgaoSelecionado))) throw erro('Selecione um órgão válido.', 400)
    if (orgaoSelecionado && categoria) throw erro('Use o termo de produto ou serviço ao consultar um órgão selecionado.', 400)
    if (q.cnpjs || typeof esfera !== 'string' || (esfera && !ESFERAS.has(esfera))) throw erro('Filtros inválidos para esta pesquisa.', 400)
    if (typeof pagina !== 'string' || !/^[1-9]\d{0,3}$/.test(pagina) || Number(pagina) > PCA_MAX_PAGINA) throw erro('Página inválida.', 400)
    return { modo: 'produto', org: q.org, ano: Number(q.ano), termo: termo.trim(), nomeOrgao: nomeOrgao.trim(), esfera, uf, pagina:Number(pagina), categoria, ...(orgaoSelecionado ? { orgaoSelecionado } : {}) }
  }
  if (uf) throw erro('Use o filtro de estado na pesquisa por produto ou serviço.', 400)
  if (typeof q.cnpjs !== 'string' || q.cnpjs.length > 70) throw erro('Informe de 1 a 3 CNPJs de órgãos públicos.', 400)
  const lista = q.cnpjs.split(/[;,\n]/).map(v => v.trim()).filter(Boolean)
  if (!lista.length || lista.length > maxOrgaos || lista.some(v => !CNPJ.test(v))) throw erro('Informe de 1 a 3 CNPJs de órgãos públicos, separados por ponto e vírgula.', 400)
  const cnpjs = [...new Set(lista.map(v => v.replace(/\D/g, '')))].sort()
  const termo = q.termo ?? '', esfera = q.esfera ?? ''
  if (typeof termo !== 'string' || termo.length > 120 || (termo.trim() && normal(termo).length < 2)) throw erro('Informe um produto ou serviço com pelo menos dois caracteres.', 400)
  if (typeof esfera !== 'string' || (esfera && !ESFERAS.has(esfera))) throw erro('Esfera inválida.', 400)
  return { org: q.org, ano: Number(q.ano), cnpjs, termo: termo.trim(), esfera }
}

async function jsonPncp(url, fetcher, sinal) {
  const r = await fetcher(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'licitaforce-pca' },
    redirect: 'error',
    signal: AbortSignal.any([sinal, AbortSignal.timeout(8_000)]),
  })
  if (r.status === 204 || r.status === 404) return []
  if (!r.ok || Number(r.headers.get('content-length')) > maxBytes) throw erro('Fonte PNCP indisponível.', 502)
  const leitor = r.body?.getReader()
  if (!leitor) throw erro('A fonte PNCP não enviou a lista.', 502)
  const partes = []; let bytes = 0
  for (;;) {
    const { value, done } = await leitor.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > maxBytes) { await leitor.cancel(); throw erro('O PNCP devolveu um arquivo acima do limite da consulta.', 502) }
    partes.push(value)
  }
  return JSON.parse(Buffer.concat(partes).toString('utf8'))
}

async function listaPncp(url, fetcher, sinal) {
  const payload = await jsonPncp(url, fetcher, sinal)
  if (!Array.isArray(payload)) throw erro('A fonte PNCP respondeu em formato inesperado.', 502)
  return payload
}

function itemPca(d, plano, cnpj, ano) {
  if (String(d?.cnpj) !== cnpj || Number(d?.anoPca) !== ano || Number(d?.sequencialPca) !== plano.seq) return null
  const n = Number(d.numeroItem)
  const individual = texto(d.descricao, 2048) || (plano.validarUf ? texto(d.pdmDescricao, 2048) : '')
  const descricao = individual || (plano.validarUf ? texto(d.grupoContratacaoNome,2048) || texto(d.classificacaoSuperiorNome,2048) : '')
  if (!Number.isSafeInteger(n) || n <= 0 || !descricao) return null
  return {
    id: `${cnpj}/${ano}/${plano.seq}/${n}`, cnpj, orgao: plano.orgao, esfera: plano.esfera, unidade: plano.unidade,
    ...(plano.validarUf ? { uf: plano.uf, pdmDescricao: texto(d.pdmDescricao, 255) || null } : {}),
    ...(!individual ? {descricaoDoGrupo:true} : {}),
    ...(d.dataAtualizacao ? {dataAtualizacao: texto(d.dataAtualizacao,40)} : {}),
    ...(plano.codigoUnidade ? {codigoUnidade:plano.codigoUnidade} : {}),
    numero: n, plano: plano.seq, ano, descricao, categoria: texto(d.categoriaItemPcaNome) || null,
    classificacao: texto(d.classificacaoSuperiorNome) || null, grupo: texto(d.grupoContratacaoNome) || null,
    dataDesejada: dataCivil(d.dataDesejada), quantidade: numeroPositivo(d.quantidade), medida: texto(d.unidadeFornecimento, 60) || null,
    valorEstimado: numeroPositivo(d.valorTotal), codigoItem: texto(d.codigoItem, 100) || null,
    url: `https://pncp.gov.br/app/pca/${cnpj}/${ano}/${plano.seq}`,
  }
}

/** Só primeira página de unidades e até três planos por órgão, uma página por plano. O limite é sempre visível. */
export async function consultarOrgaoPca(cnpj, ano, { fetcher = fetchPncpResiliente, sinal = AbortSignal.timeout(18_000), consultarUf = false, ufNecessaria = null, maxUnidades = maxPlanos, maxPaginasItens = 1 } = {}) {
  const orgUrl = `https://pncp.gov.br/app/pca/${cnpj}/${ano}`
  const base = `${BASE}/${cnpj}/pca/${ano}`
  let unidades
  try { unidades = await listaPncp(`${base}/consolidado/unidades?pagina=1&tamanhoPagina=${paginaUnidades}`, fetcher, sinal) }
  catch {
    return { cnpj, nome: null, esfera: null, url: orgUrl, estado: 'indisponivel', planosEncontrados: null, planosConsultados: null, itens: [] }
  }
  if (!unidades.length) return { cnpj, nome: null, esfera: null, url: orgUrl, estado: 'sem_plano_retornado', planosEncontrados: null, planosConsultados: null, itens: [] }
  const planos = new Map()
  for (const u of unidades) {
    const seq = Number(u?.sequencialPca)
    if (String(u?.cnpj) === cnpj && Number(u?.anoPca) === ano && Number.isSafeInteger(seq) && seq > 0) planos.set(seq, {
      seq, codigoUnidade: texto(u.codigoUnidade), orgao: texto(u.razaoSocial) || cnpj, esfera: esferaOficial(u.esfera), unidade: texto(u.nomeUnidade) || null,
      quantidade: numeroPositivo(u.quantidade),
    })
  }
  const lista = [...planos.values()]
  if (!lista.length) return { cnpj, nome: null, esfera: null, url: orgUrl, estado: 'indisponivel', planosEncontrados: null, planosConsultados: null, itens: [] }
  const planosVerificados = []
  const partes = await Promise.all(lista.slice(0, maxUnidades).map(async plano => {
    if (consultarUf) {
      try {
        const meta = await jsonPncp(`${base}/${plano.seq}/consolidado`, fetcher, sinal)
        const nome = texto(meta?.razaoSocial)
        if (String(meta?.cnpj) !== cnpj || Number(meta?.anoPca) !== ano || Number(meta?.sequencialPca) !== plano.seq ||
            !nome || meta.codigoUnidade !== plano.codigoUnidade || normal(nome) !== normal(plano.orgao)) {
          return { itens: [], ok: false, parcial: true }
        }
        plano.uf = UFS_PCA.has(meta.uf) ? meta.uf : null
        if (ufNecessaria && plano.uf !== ufNecessaria) return { itens: [], ok: false, parcial: true }
        plano.validarUf = true
        planosVerificados.push({ id: `${cnpj}/${ano}/${plano.seq}`, orgao: plano.orgao, uf: plano.uf, esfera: plano.esfera })
      } catch { return { itens: [], ok: false, parcial: true } }
    }
    try {
      const bons = new Map()
      let respostas = 0, parcialItens = false, leuPagina = false, final = false
      for (let pagina = 1; pagina <= maxPaginasItens; pagina++) {
        let encontrados
        try { encontrados = await listaPncp(`${base}/${plano.seq}/itens?pagina=${pagina}&tamanhoPagina=${paginaItens}`, fetcher, sinal) }
        catch { parcialItens = true; break }
        leuPagina = true
        const anteriores = bons.size
        for (const d of encontrados.slice(0, paginaItens)) {
          const item = itemPca(d, plano, cnpj, ano)
          if (item) bons.set(item.id, item)
        }
        respostas += encontrados.length
        if (encontrados.length < paginaItens) { final = true; break }
        if (bons.size === anteriores || encontrados.length > paginaItens) { parcialItens = true; break }
        if (plano.quantidade === bons.size) { final = true; break }
      }
      return { itens:[...bons.values()], ok: bons.size > 0 || (leuPagina && respostas === 0 && plano.quantidade == null), parcial:parcialItens || !final || bons.size !== respostas || (plano.quantidade !== null && plano.quantidade > bons.size) }
    } catch { return { itens: [], ok: false, parcial: true } }
  }))
  const itens = partes.flatMap(p => p.itens), planosConsultados = partes.filter(p => p.ok).length
  const parcial = unidades.length >= paginaUnidades || unidades.length !== planos.size || lista.length > maxUnidades || partes.some(p => !p.ok || p.parcial)
  return {
    cnpj, nome: lista[0].orgao, esfera: lista.find(p => p.esfera)?.esfera ?? null, url: orgUrl,
    estado: !planosConsultados ? 'indisponivel' : parcial ? 'parcial' : 'consultado',
    planosEncontrados: planos.size, planosConsultados, itens, ...(consultarUf ? { planosVerificados } : {}),
  }
}

function emCurso(chave, gerar) {
  if (emAndamento.has(chave)) return emAndamento.get(chave)
  const p = Promise.resolve().then(gerar).finally(() => emAndamento.delete(chave))
  emAndamento.set(chave, p)
  return p
}

function contar(linhas, chave) {
  const m = new Map()
  for (const item of linhas) {
    const k = chave(item)
    if (k) m.set(k, (m.get(k) ?? 0) + 1)
  }
  return [...m].map(([id, itens]) => ({ id, itens }))
}

export function resumirPca(consultas, filtros, hoje = diaBrasilia(new Date())) {
  const termos = normal(filtros.termo).split(' ').filter(Boolean)
  const filtrados = consultas.flatMap(c => c.itens).filter(d =>
    (filtros.ano <= Number(hoje.slice(0,4)) || !d.dataDesejada || d.dataDesejada >= hoje) &&
    (!filtros.esfera || d.esfera === filtros.esfera) &&
    termos.every(p => normal([d.descricao, d.classificacao, d.grupo, d.codigoItem].filter(Boolean).join(' ')).includes(p)))
  filtrados.sort((a, b) => (a.dataDesejada ?? '9999').localeCompare(b.dataDesejada ?? '9999') || a.id.localeCompare(b.id))
  const porMes = contar(filtrados, d => d.dataDesejada?.slice(0, 7)).sort((a, b) => a.id.localeCompare(b.id))
  const porEsfera = contar(filtrados, d => d.esfera ?? 'NI')
  const porOrgao = contar(filtrados, d => d.cnpj).map(d => ({ ...d, nome: consultas.find(c => c.cnpj === d.id)?.nome ?? d.id })).sort((a, b) => b.itens - a.itens)
  const consultouItens = consultas.some(c => c.estado === 'consultado' || c.estado === 'parcial')
  return {
    ano: filtros.ano, desde: hoje, fonte: 'PNCP/PCA', amostra: true,
    cobertura: consultas.map(({ itens, ...c }) => ({ ...c, itensLidos: c.estado === 'indisponivel' || c.estado === 'sem_plano_retornado' ? null : itens.length })),
    totalNoRecorte: consultouItens ? filtrados.length : null, itensSemData: consultouItens ? filtrados.filter(d => !d.dataDesejada).length : null,
    porMes, porEsfera, porOrgao, itens: filtrados.slice(0, maxRespostas), itensLimitados: filtrados.length > maxRespostas,
  }
}

async function recursoLiberado(base, anon, token, org, fetcher) {
  const r = await fetcher(`${base}/rest/v1/rpc/modulos_da_org`, {
    method: 'POST', headers: { apikey: anon, Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_org: org }), signal: AbortSignal.timeout(5_000),
  })
  if (!r.ok) return false
  const e = await r.json()
  // Sem registro, sem acesso. Pai explicitamente oculto/em breve mantém este novo recurso fechado.
  return e?.[RECURSO_PCA] === 'liberado' && (e['analise-mercado'] === undefined || e['analise-mercado'] === 'liberado')
}

const dadosPca = resolve(process.cwd(), 'server/dados-pca')
export function ambientePca(env=process.env) {
  return {...env,
    PCA_BUSCA_PRODUTO_PILOTO: env.PCA_BUSCA_PRODUTO_PILOTO ?? '1',
    PCA_ANOS_DIR: env.PCA_ANOS_DIR ?? resolve(dadosPca,'anos'),
    PCA_BUSCA_SNAPSHOT_PATH: env.PCA_BUSCA_SNAPSHOT_PATH ?? resolve(dadosPca,'indice.json'),
    PCA_BUSCA_CATEGORIAS_DIR: env.PCA_BUSCA_CATEGORIAS_DIR ?? dadosPca}
}
export async function carregarIndicePca(f,hoje,env,fetcher) {
  if (env.PCA_BUSCA_PRODUTO_PILOTO !== '1') throw erro('A pesquisa por produto ou serviço ainda não está disponível.',503)
  const [dinamico,padrao,lote]=await Promise.all([
    lerSnapshotDinamicoMercado('pca',env,fetcher),lerIndicePca(env.PCA_BUSCA_SNAPSHOT_PATH),
    lerIndicePca(env.PCA_ANOS_DIR?resolve(env.PCA_ANOS_DIR,`ano-${f.ano}.json`):null),
  ])
  const candidato=dinamico?prepararIndicePca(dinamico.indice):null
  return combinarIndicePcaAno(combinarIndicePcaAno(candidato,padrao,f.ano,hoje),lote,f.ano,hoje)
}
export function criarHandlerPca({ env = process.env, fetcher = fetch, validar = usuarioLogado, autorizar = recursoLiberado, instante = () => new Date() } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' })
    const token = req.headers?.authorization
    if (!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({ error: 'Entre na sua conta' })
    const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL, anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
    if (!base || !anon) return res.status(503).json({ error: 'Configuração necessária para consultar o PCA.' })
    try {
      const f = lerConsultaPca(req.query)
      const usuario = await validar(base, anon, token)
      if (!usuario) return res.status(401).json({ error: 'Entre na sua conta' })
      if (f.modo !== 'orgaos' && excedeuLimite(f.modo === 'produto' ? 'mercado-pca-indice' : 'mercado-pca', usuario, f.modo === 'produto' ? 60 : 6, 5 * 60_000)) return res.status(429).json({ error: 'Muitas consultas de PCA. Aguarde e tente novamente.' })
      if (!(await autorizar(base, anon, token, f.org, fetcher))) return res.status(403).json({ error: 'Contratações futuras não está disponível para esta organização.' })
      if (f.modo === 'orgaos') {
        if (env.PCA_BUSCA_PRODUTO_PILOTO !== '1') return res.status(503).json({ error:'A busca por órgãos não está disponível.' })
        if (excedeuLimite('mercado-pca-sugestoes', usuario, 30, 5 * 60_000)) return res.status(429).json({ error:'Aguarde um pouco para buscar novamente.' })
        const chave = JSON.stringify([f.nomeOrgao.toUpperCase(), f.esfera])
        return res.json(await emCurso(`orgaos:${chave}`, () => emCache('mercado-pca-sugestoes', chave, 10 * 60_000, () =>
          sugerirOrgaosPca(f.nomeOrgao, f.esfera, { sinal:AbortSignal.timeout(10_000), ler:(url, sinal) => listaPncp(url, fetcher, sinal) }),
          120, r => r.estado === 'consultado' && !r.parcial)))
      }
      if (f.modo === 'produto') {
        if (env.PCA_BUSCA_PRODUTO_PILOTO !== '1') return res.status(503).json({ error: 'A pesquisa por produto ou serviço ainda não está disponível.' })
        const hoje = diaBrasilia(instante())
        const indice = await carregarIndicePca(f, hoje, env, fetcher)
        if (f.orgaoSelecionado) {
          const indexado = buscarIndicePca(indice, { ...f, nomeOrgao:f.orgaoSelecionado,limiteItens:500 }, hoje)
          if (indexado.orgaos.some(o=>o.encontrados>0)) return res.json(indexado)

          if (excedeuLimite('mercado-pca-por-nome', usuario, 6, 5 * 60_000)) return res.status(429).json({ error:'Muitas consultas de órgãos no PNCP. Aguarde e tente novamente.' })
          const chave = JSON.stringify([hoje,f.orgaoSelecionado,f.ano,f.uf,f.esfera,normalPcaProduto(f.termo),f.categoria])
          return res.json(await emCurso(`selecionado:${chave}`, () => emCache('mercado-pca-selecionado', chave, 5 * 60_000, () =>
            consultarPcaOrgaoSelecionado(f, hoje, { sinal:AbortSignal.timeout(18_000), lerOrgao:(url, sinal)=>jsonPncp(url, fetcher, sinal),
              consultarOrgao:(cnpj, ano, opcoes)=>consultarOrgaoPca(cnpj, ano, { ...opcoes, fetcher }) }),
            40, r => r.orgaos.some(o => o.encontrados > 0))))
        }
        if (f.categoria) return res.json(await consultarCategoriaPca(env.PCA_BUSCA_CATEGORIAS_DIR, f, diaBrasilia(instante())))
        const local = buscarIndicePca(indice, f, hoje)
        if (!f.termo && !f.nomeOrgao) return res.json({ ...local, facetas:facetasPca(indice, f, hoje) })
        if (local.orgaos.length || !nomePcaConsultavel(f.nomeOrgao)) return res.json(local)
        if (excedeuLimite('mercado-pca-por-nome', usuario, 6, 5 * 60_000)) {
          return res.status(429).json({ error: 'Muitas consultas de órgãos no PNCP. Aguarde e tente novamente.' })
        }
        const chave = JSON.stringify([hoje, f.ano, f.uf, f.esfera, f.pagina, normalPcaProduto(f.nomeOrgao), normalPcaProduto(f.termo)])
        const online = await emCurso(`nome:${chave}`, () => emCache('mercado-pca-por-nome', chave, 5 * 60_000,
          () => consultarPcaPorNome(f, hoje, {
            sinal: AbortSignal.timeout(16_000),
            ler: (url, sinal) => listaPncp(url, fetcher, sinal),
            consultarOrgao: (cnpj, ano, opcoes) => consultarOrgaoPca(cnpj, ano, { ...opcoes, fetcher }),
          }), 40, r => r.estado === 'parcial' && r.orgaos.length > 0))
        return res.json(online)
      }
      const sinal = AbortSignal.timeout(18_000)
      const consultas = await Promise.all(f.cnpjs.map(cnpj => {
        const chave = `${cnpj}/${f.ano}`
        return emCurso(chave, () => emCache('mercado-pca-orgaos', chave, 10 * 60_000,
          () => consultarOrgaoPca(cnpj, f.ano, { fetcher, sinal }), 80, r => r.estado === 'consultado'))
      }))
      return res.json(resumirPca(consultas, f, diaBrasilia(instante())))
    } catch (e) {
      return res.status(e.status ?? 502).json({ error: e.status ? e.message : 'Não foi possível consultar os planos do PNCP.' })
    }
  }
}

// Os dados são um recorte oficial, distribuído só na função de mercado.
export default criarHandlerPca({ env: ambientePca() })
