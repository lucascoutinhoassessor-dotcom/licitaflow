// Leitura das migrações do repositório: o que cada arquivo cria (tabelas, views, colunas e funções) e que ainda
// deve existir no banco depois de todas as migrações. Serve para descobrir, em produção, o que ficou sem aplicar.
// Chaves dos objetos: t:esquema.tabela (ou view) · c:esquema.tabela.coluna · f:esquema.funcao · i:esquema.indice
// · g:esquema.tabela.gatilho · p:esquema.tabela.politica · k:esquema.tabela.restricao.
import { readdirSync, readFileSync } from 'node:fs'

const NOME = '"?([a-z_][a-z0-9_]*)"?'
const QUALIFICADO = `(?:${NOME}\\.)?${NOME}`

/** Tira comentários e corpos entre $$ (funções e blocos DO): o que está dentro deles não é estrutura do banco. */
export function limparSql(sql) {
  let s = String(sql).replace(/\r/g, '')
  s = s.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, ' $$corpo$$ ')
  s = s.replace(/\/\*[\s\S]*?\*\//g, ' ')
  s = s.replace(/--[^\n]*/g, ' ')
  s = s.replace(/'(?:[^']|'')*'/g, "''")
  return s.toLowerCase()
}

const chave = (tipo, esquema, ...partes) => `${tipo}:${[esquema || 'public', ...partes].join('.')}`

/** Divide pelas vírgulas fora de parênteses. */
function partesNoTopo(txt) {
  const partes = []
  let nivel = 0, ini = 0
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i]
    if (ch === '(') nivel++
    else if (ch === ')') nivel--
    else if (ch === ',' && nivel === 0) { partes.push(txt.slice(ini, i)); ini = i + 1 }
  }
  partes.push(txt.slice(ini))
  return partes
}

/** Texto entre o parêntese aberto em `abre` e o que o fecha. */
function dentroDosParenteses(s, abre) {
  let nivel = 0
  for (let i = abre; i < s.length; i++) {
    if (s[i] === '(') nivel++
    else if (s[i] === ')' && --nivel === 0) return s.slice(abre + 1, i)
  }
  return s.slice(abre + 1)
}

// Sufixos que o Postgres dá às restrições sem nome declaradas junto da coluna.
const SUFIXOS = [['check', 'check'], ['unique', 'key'], ['primary\\s+key', 'pkey'], ['references', 'fkey']]

/**
 * Restrições que vêm junto de uma coluna (ou da tabela): `check`/`unique`/`primary key`/`references` sem nome
 * ganham o nome automático tabela_coluna_sufixo; `constraint nome ...` usa o nome dado.
 */
function restricoesDaDefinicao(esq, tab, def, coluna) {
  const nomes = []
  for (const m of def.matchAll(new RegExp(`constraint\\s+${NOME}`, 'g'))) nomes.push(m[1])
  if (coluna) {
    const semNomeadas = def.replace(new RegExp(`constraint\\s+${NOME}\\s+(?:check|unique|primary\\s+key|references|not\\s+null|null|default)`, 'g'), ' ')
    for (const [palavra, sufixo] of SUFIXOS) if (new RegExp(`\\b${palavra}\\b`).test(semNomeadas)) nomes.push(`${tab}_${coluna}_${sufixo}`)
  }
  return nomes.filter((n) => n.length <= 63).map((n) => chave('k', esq, tab, n))
}

/** Mudanças de estrutura de um arquivo, na ordem em que aparecem. */
export function mudancasDoArquivo(sql) {
  const s = limparSql(sql)
  const mudancas = []
  const re = (padrao) => new RegExp(padrao, 'g')
  const achar = (padrao, fn) => { for (const m of s.matchAll(re(padrao))) mudancas.push({ pos: m.index, ...fn(m) }) }

  for (const m of s.matchAll(re(`create\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${QUALIFICADO}\\s*\\(`))) {
    mudancas.push({ pos: m.index, criar: chave('t', m[1], m[2]) })
    for (const parte of partesNoTopo(dentroDosParenteses(s, m.index + m[0].length - 1))) {
      const col = parte.match(new RegExp(`^\\s*${NOME}`))
      const ehColuna = col && !/^(constraint|check|unique|primary|foreign|exclude|like)$/.test(col[1])
      for (const k of restricoesDaDefinicao(m[1], m[2], parte, ehColuna ? col[1] : null)) mudancas.push({ pos: m.index, implicita: k })
    }
  }
  achar(`create\\s+(?:or\\s+replace\\s+)?(?:materialized\\s+)?view\\s+(?:if\\s+not\\s+exists\\s+)?${QUALIFICADO}`, (m) => ({ criar: chave('t', m[1], m[2]) }))
  achar(`create\\s+(?:or\\s+replace\\s+)?function\\s+${QUALIFICADO}\\s*\\(`, (m) => ({ criar: chave('f', m[1], m[2]) }))
  achar(`drop\\s+(?:materialized\\s+)?(?:table|view)\\s+(?:if\\s+exists\\s+)?((?:${QUALIFICADO}\\s*,?\\s*)+)`, (m) => ({
    remover: [...m[1].matchAll(re(QUALIFICADO))].map((x) => chave('t', x[1], x[2])),
  }))
  achar(`drop\\s+function\\s+(?:if\\s+exists\\s+)?${QUALIFICADO}`, (m) => ({ remover: [chave('f', m[1], m[2])] }))
  achar(`alter\\s+function\\s+${QUALIFICADO}\\s*\\([^)]*\\)\\s*rename\\s+to\\s+${NOME}`, (m) => ({ remover: [chave('f', m[1], m[2])], criar: chave('f', m[1], m[3]) }))

  achar(`create\\s+(?:unique\\s+)?index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?${NOME}\\s+on\\s+(?:only\\s+)?${QUALIFICADO}`, (m) => ({ criar: chave('i', m[2], m[1]), tabela: chave('t', m[2], m[3]) }))
  achar(`drop\\s+index\\s+(?:concurrently\\s+)?(?:if\\s+exists\\s+)?${QUALIFICADO}`, (m) => ({ remover: [chave('i', m[1], m[2])] }))
  achar(`alter\\s+index\\s+(?:if\\s+exists\\s+)?${QUALIFICADO}\\s+rename\\s+to\\s+${NOME}`, (m) => ({ remover: [chave('i', m[1], m[2])], criar: chave('i', m[1], m[3]) }))
  achar(`create\\s+(?:or\\s+replace\\s+)?(?:constraint\\s+)?trigger\\s+${NOME}\\s[^;]*?\\son\\s+${QUALIFICADO}`, (m) => ({ criar: chave('g', m[2], m[3], m[1]) }))
  achar(`drop\\s+trigger\\s+(?:if\\s+exists\\s+)?${NOME}\\s+on\\s+${QUALIFICADO}`, (m) => ({ remover: [chave('g', m[2], m[3], m[1])] }))
  achar(`create\\s+policy\\s+${NOME}\\s+on\\s+${QUALIFICADO}`, (m) => ({ criar: chave('p', m[2], m[3], m[1]) }))
  achar(`drop\\s+policy\\s+(?:if\\s+exists\\s+)?${NOME}\\s+on\\s+${QUALIFICADO}`, (m) => ({ remover: [chave('p', m[2], m[3], m[1])] }))
  achar(`alter\\s+policy\\s+${NOME}\\s+on\\s+${QUALIFICADO}\\s+rename\\s+to\\s+${NOME}`, (m) => ({ remover: [chave('p', m[2], m[3], m[1])], criar: chave('p', m[2], m[3], m[4]) }))

  // alter table: pode ter várias ações separadas por vírgula.
  for (const m of s.matchAll(re(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${QUALIFICADO}([^;]*)`))) {
    const [, esq, tab, resto] = m
    const ren = resto.match(new RegExp(`^\\s*rename\\s+to\\s+${NOME}`))
    if (ren) { mudancas.push({ pos: m.index, remover: [chave('t', esq, tab)], criar: chave('t', esq, ren[1]) }); continue }
    const renCol = resto.match(new RegExp(`^\\s*rename\\s+(?:column\\s+)?${NOME}\\s+to\\s+${NOME}`))
    if (renCol) { mudancas.push({ pos: m.index, remover: [chave('c', esq, tab, renCol[1])], criar: chave('c', esq, tab, renCol[2]) }); continue }
    for (const a of resto.matchAll(new RegExp(`add\\s+column\\s+(?:if\\s+not\\s+exists\\s+)?${NOME}`, 'g'))) {
      mudancas.push({ pos: m.index + a.index, criar: chave('c', esq, tab, a[1]) })
      const def = partesNoTopo(resto.slice(a.index + a[0].length))[0]
      for (const k of restricoesDaDefinicao(esq, tab, def, a[1])) mudancas.push({ pos: m.index + a.index, implicita: k })
    }
    for (const d of resto.matchAll(new RegExp(`drop\\s+column\\s+(?:if\\s+exists\\s+)?${NOME}`, 'g'))) mudancas.push({ pos: m.index + d.index, remover: [chave('c', esq, tab, d[1])] })
    for (const a of resto.matchAll(new RegExp(`add\\s+constraint\\s+${NOME}`, 'g'))) mudancas.push({ pos: m.index + a.index, criar: chave('k', esq, tab, a[1]) })
    for (const d of resto.matchAll(new RegExp(`drop\\s+constraint\\s+(?:if\\s+exists\\s+)?${NOME}`, 'g'))) mudancas.push({ pos: m.index + d.index, remover: [chave('k', esq, tab, d[1])] })
  }
  return mudancas.sort((a, b) => a.pos - b.pos)
}

/**
 * Manifesto: para cada arquivo, os objetos que ele cria e que continuam existindo no fim de todas as migrações.
 * Função recriada em arquivo posterior (create or replace) fica com o primeiro arquivo que a criou.
 */
export function analisarMigracoes(arquivos) {
  const dono = new Map() // objeto → arquivo que o criou
  const tabelaDoIndice = new Map()
  // Objeto apagado e recriado no mesmo arquivo não prova que o arquivo rodou (podia já existir antes).
  const fracos = new Set()
  // Restrições que nasceram junto de coluna/tabela: a coluna/tabela já prova o arquivo, mas elas ficam com ele
  // para que um arquivo posterior que as apague em bloco DO (invisível aqui) e recrie não as tome para si.
  const implicitas = new Set()
  for (const { nome, sql } of arquivos) {
    const removidosAqui = new Set()
    for (const m of mudancasDoArquivo(sql)) {
      for (const r of m.remover ?? []) {
        removidosAqui.add(r)
        dono.delete(r)
        // Tabela removida leva junto colunas, gatilhos, políticas, restrições e índices dela.
        if (r.startsWith('t:')) for (const k of [...dono.keys()]) if ((/^[cgpk]:/.test(k) && k.slice(2).startsWith(`${r.slice(2)}.`)) || tabelaDoIndice.get(k) === r) dono.delete(k)
      }
      if (m.implicita && !dono.has(m.implicita)) { dono.set(m.implicita, nome); implicitas.add(m.implicita) }
      if (m.tabela) tabelaDoIndice.set(m.criar, m.tabela)
      if (m.criar && !dono.has(m.criar)) {
        dono.set(m.criar, nome)
        implicitas.delete(m.criar)
        if (removidosAqui.has(m.criar)) fracos.add(m.criar)
        else fracos.delete(m.criar)
      }
    }
  }
  // Coluna de tabela criada no mesmo arquivo já é coberta pela tabela.
  const porArquivo = new Map(arquivos.map((a) => [a.nome, []]))
  for (const [obj, nome] of dono) {
    if (fracos.has(obj) || implicitas.has(obj)) continue
    if (obj.startsWith('c:')) {
      const tabela = 't:' + obj.slice(2).split('.').slice(0, 2).join('.')
      if (dono.get(tabela) === nome) continue
    }
    porArquivo.get(nome).push(obj)
  }
  return arquivos.map((a) => ({ arquivo: a.nome, objetos: porArquivo.get(a.nome).sort() }))
}

const PARTE = (n) => `split_part(substr(k,3),'.',${n})`

const PASTA = new URL('../supabase/migrations/', import.meta.url)

/** Migrações do repositório, em ordem (nome começa pela data). */
export function lerMigracoes(pasta = PASTA) {
  return readdirSync(pasta).filter((n) => /^\d{8,14}_[\w.-]+\.sql$/.test(n)).sort().map((nome) => ({ nome, sql: readFileSync(new URL(nome, pasta), 'utf8') }))
}

export function sqlDaMigracao(nome, pasta = PASTA) {
  if (!/^\d{8,14}_[\w.-]+\.sql$/.test(nome)) throw new Error('Arquivo de migração inválido')
  return readFileSync(new URL(nome, pasta), 'utf8')
}

/**
 * Estado de cada migração a partir dos objetos presentes no banco.
 * verificavel(obj) = false deixa o objeto de fora (ex.: função ou outro esquema quando só há a OpenAPI).
 */
export function avaliarMigracoes(manifesto, presentes, verificavel = () => true) {
  return manifesto.map(({ arquivo, objetos }) => {
    const considerados = objetos.filter(verificavel)
    const faltando = considerados.filter((o) => !presentes.has(o))
    const estado = !considerados.length ? 'sem_verificacao' : !faltando.length ? 'aplicada' : faltando.length === considerados.length ? 'pendente' : 'parcial'
    return { arquivo, estado, faltando, total: considerados.length }
  })
}

/**
 * O que dá para aplicar sozinho: as pendentes em ordem, parando na primeira parcial
 * (meio aplicada precisa de olho humano: rodar de novo poderia falhar ou duplicar).
 */
export function planoDeCorrecao(avaliacao) {
  const aplicar = []
  for (const m of avaliacao) {
    if (m.estado === 'parcial') return { aplicar, bloqueio: m.arquivo }
    if (m.estado === 'pendente') aplicar.push(m.arquivo)
  }
  return { aplicar, bloqueio: null }
}

/** Consulta (para rodar como dono do banco) que devolve quais objetos existem. Nomes vêm do nosso próprio parser. */
export function sqlObjetosPresentes(objetos) {
  const seguros = objetos.filter((o) => /^[tcfigpk]:[a-z0-9_]+(\.[a-z0-9_]+){1,2}$/.test(o))
  if (!seguros.length) return null
  const valores = seguros.map((o) => `('${o}')`).join(',')
  return `select k from (values ${valores}) o(k) where case left(k,1)
 when 't' then to_regclass(substr(k,3)) is not null
 when 'c' then exists(select 1 from information_schema.columns c where c.table_schema=split_part(substr(k,3),'.',1) and c.table_name=split_part(substr(k,3),'.',2) and c.column_name=split_part(substr(k,3),'.',3))
 when 'f' then exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=split_part(substr(k,3),'.',1) and p.proname=split_part(substr(k,3),'.',2))
 when 'i' then to_regclass(substr(k,3)) is not null
 when 'g' then exists(select 1 from pg_trigger g join pg_class c on c.oid=g.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname=${PARTE(1)} and c.relname=${PARTE(2)} and g.tgname=${PARTE(3)})
 when 'p' then exists(select 1 from pg_policies p where p.schemaname=${PARTE(1)} and p.tablename=${PARTE(2)} and p.policyname=${PARTE(3)})
 when 'k' then exists(select 1 from pg_constraint r join pg_class c on c.oid=r.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname=${PARTE(1)} and c.relname=${PARTE(2)} and r.conname=${PARTE(3)})
 else false end`
}

/**
 * Sem acesso de dono: a OpenAPI do PostgREST (lida com a chave de serviço) mostra tabelas, views e colunas do esquema public.
 * Funções ficam de fora: a ausência na OpenAPI pode ser só falta de permissão.
 */
export function presentesPelaOpenApi(spec) {
  const presentes = new Set()
  for (const p of Object.keys(spec?.paths ?? {})) if (/^\/[a-z0-9_]+$/.test(p)) presentes.add(`t:public.${p.slice(1)}`)
  for (const [t, def] of Object.entries(spec?.definitions ?? {})) {
    presentes.add(`t:public.${t}`)
    for (const c of Object.keys(def?.properties ?? {})) presentes.add(`c:public.${t}.${c}`)
  }
  return { presentes, verificavel: (o) => /^[tc]:public\./.test(o) }
}

/** Migração pronta para rodar de uma vez: sem BEGIN/COMMIT próprio, ganha uma transação (ou aplica tudo, ou nada). */
export function sqlEmTransacao(sql) {
  const limpo = limparSql(sql)
  return /(^|;)\s*(begin|start\s+transaction)\s*;/.test(limpo) ? sql : `begin;\n${sql}\n;commit;`
}
