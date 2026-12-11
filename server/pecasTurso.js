// Peças jurídicas no Turso (desde 11/12/2026). Antes ficavam no Postgres do Supabase (public.pecas_processos e
// public.pecas_juridicas, ~83 MB em 90 dias), que estava no limite de 500 MB do plano.
// O Supabase continua com a fila de dias, a configuração e as páginas federais (licitaflow_juridico, poucos kB).
// Aqui ficam os processos, as peças e a busca por palavra (FTS5, com o começo do texto de cada PDF).
// Passo a passo e operação: docs/pecas-juridicas.md.
import { createHash } from 'node:crypto'
import { emCache } from './protecao.js'
import { CACHE_BUSCA } from './turso.js'
import { consultaFts, normalizar } from './turso-regras.js'

export const TIPOS_PECA = ['impugnacao', 'esclarecimento', 'intencao-recurso', 'recurso', 'contrarrazoes']
export const TAMANHO_PAGINA = 20
const CHARS_PADRAO = 2000
const CONTAGEM_MS = 10 * 60_000
const STATUS_MS = 30 * 60_000

const agora = () => new Date().toISOString()
const corta = (s, n) => (s === null || s === undefined || s === '' ? null : String(s).slice(0, n))
const iso = (s) => { if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString() }
const dataValida = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) ? String(s) : null)
/** A ordem da lista: data da peça; sem ela, o dia da sessão (meia-noite de Brasília); sem sessão, a coleta. */
const ordemDa = (data, sessao, atualizado) => data ?? (sessao ? `${sessao}T03:00:00.000Z` : atualizado)
const lei = (v) => (v === true ? 1 : v === false ? 0 : null)

export const ESQUEMA_PECAS = [
  'create table if not exists coleta_estado (chave text primary key, valor text not null, atualizado_em text not null)',
  ...CACHE_BUSCA,
  `create table if not exists pecas_processos (
    codigo integer primary key, portal text not null default 'pcp', chave_federal text unique, orgao text not null, municipio text, uf text,
    modalidade text, numero text, objeto text not null default '', lei14133 integer, sessao text, url text, atualizado_em text not null,
    orgao_busca text not null default '')`,
  'create index if not exists pecas_processos_sessao on pecas_processos(sessao)',
  // uf e lei14133 repetidos do processo: os filtros e a ordem da lista leem só os índices, sem abrir cada linha.
  `create table if not exists pecas (
    id integer primary key autoincrement, codigo integer not null, tipo text not null, papel text not null, titulo text not null,
    empresa text, item text, arquivo_url text, trecho text, data text, ordem text not null, uf text, lei14133 integer,
    tem_texto integer not null default 0)`,
  'create index if not exists pecas_codigo on pecas(codigo)',
  'create index if not exists pecas_ordem on pecas(ordem, id, tipo, uf, lei14133)',
  'create index if not exists pecas_uf_ordem on pecas(uf, ordem, id, tipo, lei14133)',
  'create unique index if not exists pecas_federais_arquivo on pecas(codigo, tipo, arquivo_url) where codigo < 0',
  // Uma linha por peça (rowid = pecas.id): título, empresa, trecho, começo do PDF e os dados do processo.
  "create virtual table if not exists pecas_fts using fts5(texto, tokenize = 'unicode61 remove_diacritics 2')",
  "insert into coleta_estado(chave,valor,atualizado_em) values('pecas_esquema','1',datetime('now')) on conflict(chave) do update set valor=excluded.valor, atualizado_em=excluded.atualizado_em",
]

const ESQUEMA_PRONTO = new WeakMap()
/** Cria as tabelas uma vez por instância (create if not exists não escreve nada quando já existem). */
export function garantirEsquema(turso) {
  let p = ESQUEMA_PRONTO.get(turso)
  if (!p) {
    p = turso.pipeline(ESQUEMA_PECAS.map((s) => [s])).catch((e) => { ESQUEMA_PRONTO.delete(turso); throw e })
    ESQUEMA_PRONTO.set(turso, p)
  }
  return p
}

const guardar = (chave, valor) => ['insert into coleta_estado(chave,valor,atualizado_em) values(?,?,?) on conflict(chave) do update set valor=excluded.valor, atualizado_em=excluded.atualizado_em', [chave, String(valor), agora()]]
const textoBusca = (pr, x, texto) => [x.titulo, x.empresa, x.item, x.trecho, pr.orgao, pr.municipio, pr.numero, pr.objeto, texto].filter(Boolean).join(' \n')

function apagarProcesso(codigo) {
  return [
    ['delete from pecas_fts where rowid in (select id from pecas where codigo = ?)', [codigo]],
    ['delete from pecas where codigo = ?', [codigo]],
  ]
}

function inserirProcesso(p, portal = 'pcp', chave = null) {
  return [`insert into pecas_processos(codigo,portal,chave_federal,orgao,municipio,uf,modalidade,numero,objeto,lei14133,sessao,url,atualizado_em,orgao_busca)
      values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      on conflict(codigo) do update set orgao=excluded.orgao,municipio=excluded.municipio,uf=excluded.uf,modalidade=excluded.modalidade,numero=excluded.numero,
        objeto=excluded.objeto,lei14133=excluded.lei14133,sessao=excluded.sessao,url=excluded.url,atualizado_em=excluded.atualizado_em,orgao_busca=excluded.orgao_busca`,
  [p.codigo, portal, chave, p.orgao, p.municipio, p.uf, p.modalidade, p.numero, p.objeto, p.lei14133, p.sessao, p.url, p.atualizado_em, normalizar(`${p.orgao} ${p.municipio ?? ''}`)]]
}

const processoLimpo = (p) => ({
  codigo: Number(p.codigo), orgao: corta(p.orgao, 200) ?? '', municipio: corta(p.municipio, 120), uf: corta(p.uf, 2), modalidade: corta(p.modalidade, 80),
  numero: corta(p.numero, 60), objeto: corta(p.objeto, 400) ?? '', lei14133: lei(p.lei14133), sessao: dataValida(p.sessao), url: corta(p.url, 300),
  atualizado_em: iso(p.atualizado_em) ?? agora(),
})

function inserirPecas(pr, pecas, chars) {
  const comandos = []
  for (const x of pecas.filter((x) => TIPOS_PECA.includes(x?.tipo)).slice(0, 60)) {
    const data = iso(x.data)
    const peca = { titulo: corta(x.titulo, 200) ?? '', empresa: corta(x.empresa, 160), item: corta(x.item, 40), trecho: corta(x.trecho, 1200) }
    const texto = chars > 0 ? String(x.texto ?? '').slice(0, chars) : ''
    comandos.push(['insert into pecas(codigo,tipo,papel,titulo,empresa,item,arquivo_url,trecho,data,ordem,uf,lei14133,tem_texto) values(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [pr.codigo, x.tipo, x.papel === 'resposta' ? 'resposta' : 'pedido', peca.titulo, peca.empresa, peca.item, corta(x.arquivo_url, 300), peca.trecho, data,
        ordemDa(data, pr.sessao, pr.atualizado_em), pr.uf, pr.lei14133, texto ? 1 : 0]])
    comandos.push(['insert into pecas_fts(rowid, texto) values(last_insert_rowid(), ?)', [textoBusca(pr, peca, texto)]])
  }
  return comandos
}

/**
 * Grava uma página do Portal de Compras Públicas: cada processo tem as peças substituídas (o que o órgão apagou sai)
 * e quem ficou sem peças sai do índice. Também apaga o que saiu da janela de dias. Tudo numa transação.
 */
export async function gravarPaginaPcp(turso, processos, { janela = 90, chars = CHARS_PADRAO, hoje = new Date() } = {}) {
  if (!Array.isArray(processos) || processos.length > 200) throw Object.assign(new Error('Lote inválido'), { status: 400 })
  await garantirEsquema(turso)
  const comandos = []
  let com = 0, pecas = 0
  for (const bruto of processos) {
    const codigo = Number(bruto?.codigo)
    if (!Number.isInteger(codigo) || codigo <= 0) continue
    comandos.push(...apagarProcesso(codigo))
    const validas = (bruto.pecas ?? []).filter((x) => TIPOS_PECA.includes(x?.tipo))
    if (!validas.length) { comandos.push(['delete from pecas_processos where codigo = ?', [codigo]]); continue }
    const pr = processoLimpo({ ...bruto, atualizado_em: agora() })
    com++
    comandos.push(inserirProcesso(pr))
    const novas = inserirPecas(pr, validas, chars)
    pecas += novas.length / 2
    comandos.push(...novas)
  }
  const corte = new Date(hoje.getTime() - (Number(janela) + 5) * 86400_000).toISOString().slice(0, 10)
  comandos.push(
    ['delete from pecas_fts where rowid in (select j.id from pecas j join pecas_processos p on p.codigo = j.codigo where p.sessao < ?)', [corte]],
    ['delete from pecas where codigo in (select codigo from pecas_processos where sessao < ?)', [corte]],
    ['delete from pecas_processos where sessao < ?', [corte]],
    guardar('pecas_ultima_coleta', agora()),
  )
  await turso.transacao(comandos)
  return { processos: com, pecas }
}

const FEDERAL = {
  pf: 'https://www.gov.br/pf/pt-br/assuntos/licitacoes/',
  mcom: 'https://www.gov.br/mcom/pt-br/acesso-a-informacao/licitacoes-e-contratos-1/',
}
const urlDaFonte = (fonte, url) => typeof url === 'string' && url.length <= 2000 && !!FEDERAL[fonte] && url.startsWith(FEDERAL[fonte])
const ARQUIVO_PDF = /\.pdf(\/@@(display-file|download)\/file)?$/i

/**
 * Grava os processos de uma página federal (Polícia Federal e Ministério das Comunicações). As peças já gravadas
 * ficam (a página pode ter tirado o link) e mantêm o id; o texto do PDF só é trocado quando veio nesta leitura.
 */
export async function gravarProcessosFederais(turso, fonte, processos) {
  if (!Array.isArray(processos) || processos.length > 30) throw new Error('Lote inválido')
  for (const p of processos) {
    if (!urlDaFonte(fonte, p?.url) || (p.pecas?.length ?? 0) > 100) throw new Error('Processo federal inválido')
    for (const x of p.pecas ?? []) {
      if (!TIPOS_PECA.includes(x?.tipo) || !['pedido', 'resposta'].includes(x?.papel) || !urlDaFonte(fonte, x?.arquivo_url) || !ARQUIVO_PDF.test(x.arquivo_url)) throw new Error('Peça federal inválida')
    }
  }
  if (!processos.length) return { pecas: 0 }
  await garantirEsquema(turso)
  const chaves = processos.map((p) => `${fonte}|${p.chave ?? p.url}`)
  const existentes = new Map((await turso.consultar(`select chave_federal, codigo from pecas_processos where chave_federal in (${chaves.map(() => '?').join(',')})`, chaves)).map((l) => [l.chave_federal, l.codigo]))
  let proximo = Math.min(0, Number((await turso.consultar('select min(codigo) as n from pecas_processos where codigo < 0'))[0]?.n ?? 0)) - 1
  const comandos = []
  let n = 0
  processos.forEach((bruto, i) => {
    const chave = chaves[i]
    const novo = !existentes.has(chave)
    const codigo = novo ? proximo-- : existentes.get(chave)
    const pr = processoLimpo({ ...bruto, codigo, orgao: fonte === 'pf' ? 'Polícia Federal' : 'Ministério das Comunicações', lei14133: null, sessao: null, atualizado_em: agora() })
    if (novo) comandos.push(inserirProcesso(pr, `govbr-${fonte}`, chave))
    else comandos.push(['update pecas_processos set atualizado_em = ?, objeto = case when length(?) > length(objeto) then ? else objeto end where codigo = ?', [pr.atualizado_em, pr.objeto, pr.objeto, codigo]])
    for (const x of bruto.pecas ?? []) {
      const peca = { titulo: corta(x.titulo, 200) ?? '', empresa: null, item: corta(x.item, 40), trecho: null }
      const texto = String(x.texto ?? '').length >= 80 ? String(x.texto).slice(0, 2500) : ''
      const onde = 'codigo = ? and tipo = ? and arquivo_url = ?', chaveArgs = [codigo, x.tipo, x.arquivo_url]
      comandos.push([`insert into pecas(codigo,tipo,papel,titulo,empresa,item,arquivo_url,trecho,data,ordem,uf,lei14133,tem_texto) values(?,?,?,?,null,?,?,null,null,?,?,null,?)
          on conflict(codigo,tipo,arquivo_url) where codigo < 0 do update set titulo=excluded.titulo, papel=excluded.papel, tem_texto=max(pecas.tem_texto, excluded.tem_texto)`,
      [codigo, x.tipo, x.papel, peca.titulo, peca.item, x.arquivo_url, pr.atualizado_em, pr.uf, texto ? 1 : 0]])
      if (texto) {
        comandos.push([`delete from pecas_fts where rowid = (select id from pecas where ${onde})`, chaveArgs])
        comandos.push([`insert into pecas_fts(rowid, texto) select id, ? from pecas where ${onde}`, [textoBusca(pr, peca, texto), ...chaveArgs]])
      } else {
        comandos.push([`insert into pecas_fts(rowid, texto) select id, ? from pecas where ${onde} and not exists (select 1 from pecas_fts where rowid = pecas.id)`, [textoBusca(pr, peca, ''), ...chaveArgs]])
      }
      n++
    }
  })
  comandos.push(guardar('pecas_ultima_coleta', agora()))
  await turso.transacao(comandos)
  return { pecas: n }
}

export class FiltroPecasInvalido extends Error { constructor(m) { super(m); this.status = 400 } }

/** Confere e normaliza os filtros como fazia a RPC buscar_pecas do Postgres. */
export function filtrosPecas(f = {}, pagina = 1) {
  const busca = String(f.busca ?? '').trim(), orgao = normalizar(String(f.orgao ?? '').trim()), uf = String(f.uf ?? '').trim().toUpperCase()
  if (!Number.isInteger(pagina) || pagina < 1 || pagina > 500 || busca.length > 300 || orgao.length > 120 || !/^([A-Z]{2})?$/.test(uf)) throw new FiltroPecasInvalido('Filtros inválidos')
  const tipos = [...new Set(Array.isArray(f.tipos) ? f.tipos : TIPOS_PECA)].filter((t) => TIPOS_PECA.includes(t))
  if (!tipos.length) throw new FiltroPecasInvalido('Selecione ao menos um tipo de peça')
  const fts = busca ? consultaFts(busca) : null
  if (busca && !fts) throw new FiltroPecasInvalido('Informe uma palavra-chave para pesquisar')
  return { fts, tipos, uf, orgao, novaLei: f.novaLei === true || f.novaLei === 'true' }
}

function consultaBase({ fts, tipos, uf, orgao, novaLei }) {
  let de = 'from pecas j'
  const onde = [`j.tipo in (${tipos.map(() => '?').join(',')})`], args = []
  if (fts) { de += ' join pecas_fts f on f.rowid = j.id'; onde.unshift('f.texto match ?'); args.push(fts) }
  if (orgao) { de += ' join pecas_processos p on p.codigo = j.codigo'; onde.push("p.orgao_busca like ? escape '\\'"); }
  args.push(...tipos)
  if (orgao) args.push(`%${orgao.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
  if (uf) { onde.push('j.uf = ?'); args.push(uf) }
  if (novaLei) onde.push('j.lei14133 = 1')
  return { sql: `${de} where ${onde.join(' and ')}`, args }
}

const CONTAGENS = new WeakMap()
/** Contagem por tipo, guardada por 10 min (aqui e no Turso, para todas as instâncias). */
async function contarPorTipo(turso, filtros, base) {
  const chave = 'pecas:' + createHash('sha1').update(JSON.stringify(filtros)).digest('base64url').slice(0, 20)
  if (!CONTAGENS.has(turso)) CONTAGENS.set(turso, new Map())
  const memoria = CONTAGENS.get(turso)
  const mem = memoria.get(chave)
  if (mem && mem.ate > Date.now()) return mem.valor
  const [guardado] = await turso.consultar('select valor from cache_busca where chave = ? and expira > ?', [chave, agora()])
  let valor = guardado ? JSON.parse(guardado.valor) : null
  if (!valor) {
    valor = Object.fromEntries((await turso.consultar(`select j.tipo as tipo, count(*) as n ${base.sql} group by j.tipo`, base.args)).map((l) => [l.tipo, Number(l.n)]))
    await turso.pipeline([['insert into cache_busca(chave,valor,expira) values(?,?,?) on conflict(chave) do update set valor=excluded.valor, expira=excluded.expira',
      [chave, JSON.stringify(valor), new Date(Date.now() + CONTAGEM_MS).toISOString()]]]).catch(() => {})
  }
  if (memoria.size > 500) memoria.clear()
  memoria.set(chave, { valor, ate: Date.now() + CONTAGEM_MS })
  return valor
}

/** Pesquisa no formato que a tela já usa ({ total, porTipo, data }), como a antiga RPC buscar_pecas. */
export async function buscarPecas(turso, filtrosBrutos = {}, pagina = 1) {
  const filtros = filtrosPecas(filtrosBrutos, pagina)
  await garantirEsquema(turso)
  const base = consultaBase(filtros)
  const [porTipo, lista] = await Promise.all([
    contarPorTipo(turso, filtros, base),
    turso.consultar(`select j.id, j.codigo, j.tipo, j.papel, j.titulo, j.empresa, j.item, j.arquivo_url, j.trecho, j.data ${base.sql}
      order by j.ordem desc, j.id desc limit ${TAMANHO_PAGINA} offset ${(pagina - 1) * TAMANHO_PAGINA}`, base.args),
  ])
  const codigos = [...new Set(lista.map((l) => l.codigo))]
  const processos = new Map(codigos.length ? (await turso.consultar(`select codigo, portal, orgao, municipio, uf, modalidade, numero, objeto, lei14133, sessao, url from pecas_processos where codigo in (${codigos.map(() => '?').join(',')})`, codigos)).map((p) => [p.codigo, p]) : [])
  const data = lista.filter((l) => processos.has(l.codigo)).map((l) => {
    const p = processos.get(l.codigo)
    return {
      id: l.id, tipo: l.tipo, papel: l.papel, titulo: l.titulo, empresa: l.empresa, item: l.item, arquivoUrl: l.arquivo_url, trecho: l.trecho, data: l.data,
      processo: { codigo: p.codigo, portal: p.portal, orgao: p.orgao, municipio: p.municipio, uf: p.uf, modalidade: p.modalidade, numero: p.numero, objeto: p.objeto, lei14133: p.lei14133 === null ? null : p.lei14133 === 1, sessao: p.sessao, url: p.url },
    }
  })
  return { total: Object.values(porTipo).reduce((a, b) => a + b, 0), porTipo, data }
}

/** Tamanho da base para a tela (guardado 30 min). */
export async function contagensPecas(turso) {
  await garantirEsquema(turso)
  const [guardado] = await turso.consultar("select valor from cache_busca where chave = 'pecas:status' and expira > ?", [agora()])
  if (guardado) return JSON.parse(guardado.valor)
  const [[a], [b], [c]] = await turso.lote([
    ['select count(*) as pecas, coalesce(sum(tem_texto),0) as com_texto, coalesce(sum(codigo < 0),0) as federais from pecas'],
    ['select count(*) as processos, min(sessao) as desde, max(sessao) as ate from pecas_processos'],
    ["select valor from coleta_estado where chave = 'pecas_ultima_coleta'"],
  ])
  const r = { pecas: a?.pecas ?? 0, comTexto: a?.com_texto ?? 0, pecasFederais: a?.federais ?? 0, processos: b?.processos ?? 0, desde: b?.desde ?? null, ate: b?.ate ?? null, ultimaColeta: c?.valor ?? null }
  await turso.pipeline([["insert into cache_busca(chave,valor,expira) values('pecas:status',?,?) on conflict(chave) do update set valor=excluded.valor, expira=excluded.expira",
    [JSON.stringify(r), new Date(Date.now() + STATUS_MS).toISOString()]]]).catch(() => {})
  return r
}

/** A cópia do Postgres já terminou? (guardado 1 min quando sim). Até lá a pesquisa segue no Postgres. */
export async function pecasNoTurso(turso) {
  if (!turso) return false
  return (await emCache('pecas-copia', 'estado', 60_000, () => estadoCopia(turso), 5, (v) => v === 'fim')) === 'fim'
}

/** Pesquisa no Turso; antes de a cópia terminar, pela RPC antiga do Postgres (rpc(nome, corpo) com o login do cliente). */
export async function pesquisarPecas({ turso, filtros = {}, pagina = 1, rpc }) {
  if (await pecasNoTurso(turso)) return buscarPecas(turso, filtros, pagina)
  return rpc('buscar_pecas', { p_filtros: filtros, p_pagina: pagina })
}

// ============================================================ cópia única do Postgres (11/12/2026)

export const CHAVE_COPIA = 'pecas_copia'
/** Estado da cópia: null (não começou), um código (cursor) ou 'fim'. */
export async function estadoCopia(turso) {
  await garantirEsquema(turso)
  const [l] = await turso.consultar('select valor from coleta_estado where chave = ?', [CHAVE_COPIA])
  return l?.valor ?? null
}

/**
 * Copia do Postgres o que já estava coletado, em lotes, a partir do cursor (código do processo).
 * lerLote(cursor, limite) devolve processos do Postgres com as peças em "pecas_juridicas". O texto dos PDFs não
 * existe lá (só o índice de busca do Postgres): a busca por palavra nesses volta a cobrir o PDF quando a fila os reler.
 * Processo que a coleta nova já gravou no Turso não é sobrescrito.
 */
export async function copiarDoPostgres(turso, lerLote, { lotes = 4, limite = 150, prazo = Date.now() + 15_000 } = {}) {
  let cursor = await estadoCopia(turso)
  if (cursor === 'fim') return { fim: true, copiados: 0 }
  let copiados = 0
  for (let i = 0; i < lotes && Date.now() < prazo; i++) {
    const de = cursor === null ? -2147483648 : Number(cursor)
    const lote = await lerLote(de, limite)
    if (!Array.isArray(lote)) throw new Error('Lote inválido do Postgres')
    const codigos = lote.map((p) => Number(p.codigo))
    const ja = new Set(codigos.length ? (await turso.consultar(`select codigo from pecas_processos where codigo in (${codigos.map(() => '?').join(',')})`, codigos)).map((l) => l.codigo) : [])
    const comandos = []
    for (const bruto of lote) {
      if (ja.has(Number(bruto.codigo))) continue
      const pr = processoLimpo(bruto)
      comandos.push(inserirProcesso(pr, corta(bruto.portal, 20) ?? 'pcp', corta(bruto.chave_federal, 2100)))
      comandos.push(...inserirPecas(pr, (bruto.pecas_juridicas ?? []).map((x) => ({ ...x, texto: '' })), 0))
      copiados++
    }
    const fim = lote.length < limite
    cursor = fim ? 'fim' : String(codigos.at(-1))
    comandos.push(guardar(CHAVE_COPIA, cursor), ["delete from cache_busca where chave like 'pecas:%'"])
    await turso.transacao(comandos)
    if (fim) return { fim: true, copiados }
  }
  return { fim: false, copiados, cursor }
}
