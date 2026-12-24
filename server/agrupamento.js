// Editais disputados por lote ou grupo. O PNCP não publica o agrupamento dos itens, e o campo numeroGrupo dos dados
// abertos do Compras.gov vinha sempre zerado (conferido em 24/12/2026, de 2024 a 2026). A evidência pública é o que o
// órgão escreveu no objeto ou na descrição dos itens ("LOTE 01 - ...", "menor preço por lote").
// Sem evidência = não identificado; nunca significa "é por item".
import { normalizar } from './turso-regras.js'

export const TABELA_AGRUPADOS = `create table if not exists editais_agrupados (
  controle text primary key, tipo text not null, origem text not null) without rowid`

const limpar = (v) => normalizar(v).replace(/[´`'"*]/g, '').replace(/\s+/g, ' ').trim()
/** Leilões vendem bens e terrenos em lotes: não é o agrupamento de itens de quem fornece. */
const LEILOES = [1, 13]
const NUM = String.raw`(?:0*\d{1,3}|[ivx]{1,5}|unicos?)\b`
const QTD = String.raw`(?:\d{1,3}|um|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s*(?:\([^)]{1,25}\)\s*)?`
// Lote de terreno, de rodovia desapropriada etc. não é agrupamento.
const IMOVEL = /quadra|loteamento|terreno|imove(l|is)|matricula|lotes? (urban|rura|vag|baldi|de terra)|geocodifica/

const EDITAL = (t) => [
  new RegExp(String.raw`\b${t} unicos?\b`),
  new RegExp(String.raw`\bunico ${t}\b`),
  // Critério: "menor preço por lote", "valor global do lote", "lances por grupo".
  new RegExp(String.raw`\b(?:preco|valor|global|total|percentual|desconto|julgamento|adjudicacao|disputa|lances?|criterio)[\s,(-]*(?:global |total )?(?:por|do|de cada|pelo)\s+${t}s?\b`),
  new RegExp(String.raw`\b(?:dividid|agrupad|separad|distribuid|fracionad|organizad|subdividid)[oa]s?\s+(?:em|por|nos)\s+(?:${QTD})?${t}s?\b`),
  new RegExp(String.raw`\bem\s+${QTD}${t}s?\b`),
]
const EDITAL_LOTE = [...EDITAL('lote'), new RegExp(String.raw`\blotes?\s*(?:n[ºo°.]*\s*)?${NUM}`)]
const EDITAL_GRUPO = EDITAL('grupo')
// Nos itens, "grupo" só vale no começo (arroz "grupo: 1", medicamento "Grupo: 65" e "grupo gerador" são outra coisa).
const ITEM_LOTE = [...EDITAL_LOTE, /^\d{1,3} ?[oºª°]? lote\b/, /^lote (?:global|me\/epp)\b/]
const ITEM_GRUPO = new RegExp(String.raw`^\W*grupo\s*(?:n[ºo°.]*\s*)?[:\-–]?\s*${NUM}`)

/** 'lote', 'grupo' ou null pelo texto do edital (objeto e informação complementar). */
export function agrupamentoDoEdital(texto, modalidade) {
  if (LEILOES.includes(Number(modalidade))) return null
  const t = limpar(texto)
  if (/\blotes?\b/.test(t) && !IMOVEL.test(t) && EDITAL_LOTE.some((r) => r.test(t))) return 'lote'
  return /\bgrupos?\b/.test(t) && EDITAL_GRUPO.some((r) => r.test(t)) ? 'grupo' : null
}

/** 'lote', 'grupo' ou null pelas descrições dos itens (ou pelo campo próprio, se um dia a fonte publicar). */
export function agrupamentoDosItens(itens, modalidade) {
  if (LEILOES.includes(Number(modalidade))) return null
  const informado = (v) => v != null && String(v).trim() !== '' && String(v).trim() !== '0'
  let grupo = false
  for (const i of itens) {
    if (informado(i.numeroLote)) return 'lote'
    if (informado(i.numeroGrupo)) { grupo = true; continue }
    const d = limpar(i.descricao)
    if (ITEM_LOTE.some((r) => r.test(d)) && !IMOVEL.test(d)) return 'lote'
    if (ITEM_GRUPO.test(d)) grupo = true
  }
  return grupo ? 'grupo' : null
}

/** Comandos que deixam a marca em dia. Cada origem só mexe na própria marca; negativo sem marca não escreve nada. */
export const marcarAgrupamento = (controle, tipo, origem) => tipo
  ? ['insert into editais_agrupados(controle, tipo, origem) values(?,?,?) on conflict(controle) do update set tipo = excluded.tipo, origem = excluded.origem where editais_agrupados.origem = excluded.origem and editais_agrupados.tipo <> excluded.tipo', [controle, tipo, origem]]
  : ['delete from editais_agrupados where controle = ? and origem = ?', [controle, origem]]

const CONSULTA = '"lote" OR "lotes" OR "grupo" OR "grupos"'
/**
 * Marca aos poucos os editais ainda abertos que entraram antes desta regra. Cursor "fase:rowid"; devolve o próximo,
 * ou 'fim'. Só grava os positivos (na estreia, algumas centenas).
 */
export async function marcarAntigos(turso, cursor, agora = new Date().toISOString()) {
  const [fase, depois] = /^(edital|itens):\d+$/.test(cursor ?? '') ? cursor.split(':') : ['edital', '0']
  const fts = fase === 'edital' ? 'editais_fts' : 'itens_fts', limite = fase === 'edital' ? 500 : 250
  const lista = await turso.consultar(`select f.rowid as id, e.controle, e.modalidade${fase === 'edital' ? ', f.texto' : ''} from ${fts} f
    join editais e on e.rowid = f.rowid where ${fts} match ? and f.rowid > ? and e.encerramento >= ? order by f.rowid limit ${limite}`, [CONSULTA, Number(depois), agora])
  const comandos = []
  if (fase === 'edital') for (const l of lista) {
    const tipo = agrupamentoDoEdital(l.texto, l.modalidade)
    if (tipo) comandos.push(marcarAgrupamento(l.controle, tipo, 'edital'))
  } else if (lista.length) {
    const itens = await turso.consultar(`select controle, descricao, grupo as numeroGrupo, lote as numeroLote from itens
      where controle in (${lista.map(() => '?').join(',')}) and (descricao like '%lote%' or descricao like '%grupo%')`, lista.map((l) => l.controle))
    const porEdital = Map.groupBy(itens, (i) => i.controle)
    for (const l of lista) {
      const tipo = agrupamentoDosItens(porEdital.get(l.controle) ?? [], l.modalidade)
      if (tipo) comandos.push(marcarAgrupamento(l.controle, tipo, 'itens'))
    }
  }
  if (comandos.length) await turso.pipeline(comandos)
  return { marcados: comandos.length, proximo: lista.length === limite ? `${fase}:${lista.at(-1).id}` : fase === 'edital' ? 'itens:0' : 'fim' }
}
