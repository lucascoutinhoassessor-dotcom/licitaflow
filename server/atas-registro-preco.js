// Atas de registro de preço vigentes (aba "Atas de registro de preço" de Oportunidades). Nada a ver com server/atas.js,
// que guarda atas de sessão. A coleta roda junto da rodada de editais (POST ?acao=turso-coletar), com uma página do PNCP
// por vez:
//   1. novidades: relê o dia inteiro em /atas/atualizacao a cada 15 min e só vira o dia depois de uma leitura completa
//      começada após a meia-noite (a fonte informa só a data, sem hora, e não garante a ordem dentro do dia);
//   2. carga: todas as vigentes em /atas (~480 mil), 500 por página, só enquanto a cota de escrita está folgada.
// Guarda apenas as vigentes: canceladas e vencidas saem. O PNCP não informa a UF nem o fornecedor na ata: a UF vem do
// edital de origem (quando está na base) e os vencedores são lidos na tela, por compra.
import { cicloAtual, chavesConsumo, configCota, nivelCota, peloMenos } from './turso-cota.js'
import { consultaFts } from './turso-regras.js'
import { FiltroInvalido, fetchPncp, resumo } from './turso.js'

const PNCP = 'https://pncp.gov.br/api/consulta/v1'
const UA = { Accept: 'application/json', 'User-Agent': 'licitaforce-turso' }
const TAMANHO = 500
export const PAUSA_NOVIDADES_MS = 15 * 60_000
export const LIMITE_CONTAGEM_ATAS = 10_000

export const ESQUEMA_ATAS = [
  `create table if not exists atas_rp (
    id integer primary key, controle text not null unique, compra text not null, numero text, ano integer,
    orgao_cnpj text not null, orgao_nome text not null, unidade text, uf text, objeto text not null,
    inicio text not null, fim text not null, adesao integer, publicacao text, hash text not null)`,
  'create index if not exists atas_rp_publicacao on atas_rp(publicacao, fim)',
  'create index if not exists atas_rp_uf on atas_rp(uf, publicacao, fim)',
  'create index if not exists atas_rp_fim on atas_rp(fim)',
  "create virtual table if not exists atas_rp_fts using fts5(texto, tokenize = 'unicode61 remove_diacritics 2')",
]

const guardar = (chave, valor) => ['insert into coleta_estado(chave,valor,atualizado_em) values(?,?,?) on conflict(chave) do update set valor=excluded.valor, atualizado_em=excluded.atualizado_em', [chave, String(valor), new Date().toISOString()]]
const diaSP = (d) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10)
const compacto = (iso) => iso.replaceAll('-', '')
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
const data = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 10) : null)
const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Colunas de uma ata do PNCP; null quando falta identificação ou vigência. */
export function linhaAta(a) {
  const controle = a?.numeroControlePNCPAta, compra = a?.numeroControlePNCPCompra, inicio = data(a?.vigenciaInicio), fim = data(a?.vigenciaFim)
  if (!/^\d{14}-1-\d+\/\d{4}-\d+$/.test(controle ?? '') || !/^\d{14}-1-\d+\/\d{4}$/.test(compra ?? '') || !/^\d{14}$/.test(a.cnpjOrgao ?? '') || !inicio || !fim) return null
  const n = {
    controle, compra, numero: texto(a.numeroAtaRegistroPreco, 60) || null, ano: Number(a.anoAta) || null,
    orgao_cnpj: a.cnpjOrgao, orgao_nome: texto(a.nomeOrgao, 300), unidade: texto(a.nomeUnidadeOrgao, 300) || null, objeto: texto(a.objetoContratacao, 4000),
    inicio, fim, adesao: a.possibilidadeAdesao === true ? 1 : a.possibilidadeAdesao === false ? 0 : null, publicacao: data(a.dataPublicacaoPncp),
  }
  return { ...n, cancelada: a.cancelado === true, hash: resumo(Object.values(n)) }
}

/** Vigente ou a começar. Fim absurdo (há atas com ano 7203) é erro de digitação do órgão: fica de fora. */
export const ataVigente = (n, hoje) => !n.cancelada && n.fim >= hoje && n.fim <= somarDias(hoje, 3660)

/** Órgãos de um estado ou município só: a UF de qualquer edital dele serve. Órgão federal tem unidades em vários estados. */
const ORGAO_LOCAL = /\b(municip|prefeitura|camara de vereadores|estado d|governo do estado)/i
async function preencherUf(turso, novas) {
  if (!novas.length) return
  const controles = [...new Set(novas.map((n) => n.compra))]
  const achadas = new Map((await turso.consultar(`select controle, uf from editais where controle in (${controles.map(() => '?').join(',')})`, controles)).map((l) => [l.controle, l.uf]))
  for (const n of novas) n.uf = achadas.get(n.compra) || null
  const locais = [...new Set(novas.filter((n) => !n.uf && ORGAO_LOCAL.test(n.orgao_nome)).map((n) => n.orgao_cnpj))]
  if (!locais.length) return
  const res = await turso.lote(locais.map((c) => ["select uf from editais where orgao_cnpj = ? and uf <> '' limit 1", [c]]))
  const porOrgao = new Map(locais.map((c, i) => [c, res[i][0]?.uf ?? null]))
  for (const n of novas) if (!n.uf && ORGAO_LOCAL.test(n.orgao_nome)) n.uf = porOrgao.get(n.orgao_cnpj) ?? null
}

/** Grava uma página: só o que é novo ou mudou; canceladas e vencidas que estavam guardadas saem. */
export async function gravarAtas(turso, lista, hoje) {
  const unicas = new Map(lista.map(linhaAta).filter(Boolean).map((n) => [n.controle, n]))
  if (!unicas.size) return { gravadas: 0, removidas: 0 }
  const chaves = [...unicas.keys()]
  const antes = new Map((await turso.consultar(`select id, controle, hash, uf from atas_rp where controle in (${chaves.map(() => '?').join(',')})`, chaves)).map((l) => [l.controle, l]))
  const vigentes = [...unicas.values()].filter((n) => ataVigente(n, hoje))
  const mudaram = vigentes.filter((n) => antes.get(n.controle)?.hash !== n.hash)
  const saem = [...unicas.values()].filter((n) => !ataVigente(n, hoje) && antes.has(n.controle)).map((n) => antes.get(n.controle).id)
  await preencherUf(turso, mudaram)
  const blocos = []
  for (const n of mudaram) {
    const comandos = []
    blocos.push(comandos)
    comandos.push([`insert into atas_rp(controle,compra,numero,ano,orgao_cnpj,orgao_nome,unidade,uf,objeto,inicio,fim,adesao,publicacao,hash) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      on conflict(controle) do update set compra=excluded.compra,numero=excluded.numero,ano=excluded.ano,orgao_nome=excluded.orgao_nome,unidade=excluded.unidade,uf=coalesce(excluded.uf,atas_rp.uf),
        objeto=excluded.objeto,inicio=excluded.inicio,fim=excluded.fim,adesao=excluded.adesao,publicacao=excluded.publicacao,hash=excluded.hash`,
    [n.controle, n.compra, n.numero, n.ano, n.orgao_cnpj, n.orgao_nome, n.unidade, n.uf, n.objeto, n.inicio, n.fim, n.adesao, n.publicacao, n.hash]])
    if (antes.has(n.controle)) comandos.push(['delete from atas_rp_fts where rowid = ?', [antes.get(n.controle).id]])
    comandos.push(['insert into atas_rp_fts(rowid, texto) select id, ? from atas_rp where controle = ?', [[n.objeto, n.orgao_nome, n.unidade, n.orgao_cnpj, n.numero].filter(Boolean).join(' '), n.controle]])
  }
  // Linha e índice de cada ata na mesma transação: uma falha no meio não deixa ata fora da busca.
  for (let k = 0; k < blocos.length; k += 150) await turso.transacao(blocos.slice(k, k + 150).flat())
  if (saem.length) await turso.transacao(remover(saem))
  return { gravadas: mudaram.length, removidas: saem.length }
}
const remover = (ids) => {
  const marcas = ids.map(() => '?').join(',')
  return ids.length ? [[`delete from atas_rp_fts where rowid in (${marcas})`, ids], [`delete from atas_rp where id in (${marcas})`, ids]] : []
}

async function lerPagina(fetcher, caminho, de, ate, pagina, ms) {
  const r = await fetcher(`${PNCP}/${caminho}?dataInicial=${compacto(de)}&dataFinal=${compacto(ate)}&pagina=${pagina}&tamanhoPagina=${TAMANHO}`, { headers: UA, signal: AbortSignal.timeout(ms) })
  if (r.status === 204) return { lista: [], paginas: 0 }
  if (r.status === 429) throw Object.assign(new Error('PNCP pediu para esperar'), { pausa: true })
  if (!r.ok) throw new Error(`PNCP ${r.status}`)
  const j = await r.json()
  if (!Array.isArray(j?.data) || !Number.isSafeInteger(j.totalPaginas) || (!j.data.length && j.totalPaginas >= pagina)) throw new Error('PNCP retornou paginação inválida')
  return { lista: j.data, paginas: j.totalPaginas }
}

/** Uma rodada: uma página de novidades ou, com elas em dia, uma da carga. */
export async function coletarAtas(turso, { fetcher = fetchPncp, agora = new Date(), ms = 35_000 } = {}) {
  const linhas = await turso.consultar(`select chave, valor from coleta_estado where chave in (${Array(8).fill('?').join(',')})`,
    ['atas_rp_esquema', 'atas_rp_dia', 'atas_rp_dia_em', 'atas_rp_carga', 'atas_rp_pausa', 'pausado_ate', ...Object.values(chavesConsumo(cicloAtual(agora, (turso.cota ?? configCota()).diaCiclo).chave))])
  const e = Object.fromEntries(linhas.map((l) => [l.chave, l.valor]))
  const iso = agora.toISOString(), hoje = diaSP(agora)
  if ((e.pausado_ate ?? '') > iso || (e.atas_rp_pausa ?? '') > iso) return { pausado: true }
  const cota = nivelCota(e, turso.cota ?? configCota(), { agora, pendente: turso.pendente?.() })
  if (cota.nivel === 'parado') return { cota: 'parado' }
  if (e.atas_rp_esquema !== '1') await turso.pipeline([...ESQUEMA_ATAS.map((s) => [s]), guardar('atas_rp_esquema', '1')])
  try {
    // Cursor "dia lido|página|dia em que esta leitura começou".
    let [dia, pagina, comecou] = String(e.atas_rp_dia ?? '').split('|')
    if (!data(dia)) { dia = hoje; pagina = 1; comecou = hoje }
    pagina = Math.max(1, Number(pagina) || 1)
    const emDia = dia === hoje && pagina === 1 && Date.parse(e.atas_rp_dia_em ?? '') > agora.getTime() - PAUSA_NOVIDADES_MS
    if (!emDia) {
      if (pagina === 1) comecou = hoje
      const { lista, paginas } = await lerPagina(fetcher, 'atas/atualizacao', dia, dia, pagina, ms)
      const r = await gravarAtas(turso, lista, hoje)
      const comandos = []
      if (pagina < paginas) comandos.push(guardar('atas_rp_dia', `${dia}|${pagina + 1}|${comecou}`))
      else {
        // Dia passado lido por inteiro já depois de encerrado: segue para o próximo. Senão, relê o mesmo dia.
        comandos.push(guardar('atas_rp_dia', `${dia < comecou ? somarDias(dia, 1) : dia}|1|${hoje}`))
        if (dia === hoje) comandos.push(guardar('atas_rp_dia_em', iso))
      }
      await turso.pipeline(comandos)
      return { etapa: 'novidades', dia, pagina, de: paginas, ...r }
    }
    // As vencidas saem aos poucos (saem ~1,3 mil por dia).
    const vencidas = await turso.consultar('select id from atas_rp where fim < ? limit 300', [hoje])
    if (vencidas.length) await turso.transacao(remover(vencidas.map((l) => l.id)))
    // Carga: "data de referência|página". A referência não muda durante a carga, para as páginas não andarem.
    if (e.atas_rp_carga === 'fim' || peloMenos(cota.escritasNivel, 'economia')) return { etapa: 'limpeza', removidas: vencidas.length, carga: e.atas_rp_carga === 'fim' ? 'fim' : 'espera' }
    let [ref, pg] = String(e.atas_rp_carga ?? '').split('|')
    if (!data(ref)) { ref = hoje; pg = 1 }
    pg = Math.max(1, Number(pg) || 1)
    const { lista, paginas } = await lerPagina(fetcher, 'atas', ref, ref, pg, ms)
    const r = await gravarAtas(turso, lista, hoje)
    await turso.pipeline([guardar('atas_rp_carga', pg >= paginas ? 'fim' : `${ref}|${pg + 1}`), guardar('atas_rp_carga_total', paginas)])
    return { etapa: 'carga', pagina: pg, de: paginas, ...r }
  } catch (erro) {
    if (erro.bloqueado) throw erro
    if (erro.pausa) await turso.pipeline([guardar('atas_rp_pausa', new Date(agora.getTime() + 5 * 60_000).toISOString())])
    return { erro: String(erro.message ?? erro).slice(0, 120) }
  }
}

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))
/** Busca das vigentes. Filtros: busca, ufs, adesao, venceEm (dias), ordem ('recentes' | 'vencimento'). */
export async function buscarAtas(turso, filtros = {}, pagina = 1, { tamanho = 20, agora = new Date() } = {}) {
  const busca = String(filtros.busca ?? '').trim(), venceEm = filtros.venceEm ? Number(filtros.venceEm) : null
  if (busca.length > 300 || !Number.isInteger(pagina) || pagina < 1 || pagina > LIMITE_CONTAGEM_ATAS / tamanho || (venceEm !== null && !(Number.isInteger(venceEm) && venceEm > 0 && venceEm <= 3660))) throw new FiltroInvalido('Filtros inválidos')
  const q = consultaFts(busca)
  if (busca && !q) throw new FiltroInvalido('Informe uma palavra-chave para pesquisar')
  const hoje = diaSP(agora), onde = ['a.fim >= ?'], args = [hoje]
  if (venceEm) { onde.push('a.fim <= ?'); args.push(somarDias(hoje, venceEm)) }
  if (q) { onde.push('a.id in (select rowid from atas_rp_fts where atas_rp_fts match ?)'); args.push(q) }
  const ufs = [...new Set((Array.isArray(filtros.ufs) ? filtros.ufs : []).filter((u) => UFS.has(u)))]
  if (ufs.length) { onde.push(`a.uf in (${ufs.map(() => '?').join(',')})`); args.push(...ufs) }
  if (filtros.adesao === true) onde.push('a.adesao = 1')
  const w = onde.join(' and ')
  const ordem = filtros.ordem === 'vencimento' ? 'a.fim asc, a.id asc' : 'a.publicacao desc, a.id desc'
  const consultas = [
    [`select a.controle, a.compra, a.numero, a.ano, a.orgao_cnpj, a.orgao_nome, a.unidade, a.uf, a.objeto, a.inicio, a.fim, a.adesao, a.publicacao from atas_rp a where ${w} order by ${ordem} limit ? offset ?`, [...args, tamanho, (pagina - 1) * tamanho]],
    [`select count(*) as n from (select 1 from atas_rp a where ${w} limit ${LIMITE_CONTAGEM_ATAS + 1})`, args],
    ["select chave, valor from coleta_estado where chave in ('atas_rp_dia_em','atas_rp_carga','atas_rp_carga_total')"],
  ]
  let linhas = [], total = [], estado = []
  try { [linhas, total, estado] = await turso.lote(consultas) } catch (erro) {
    // Site publicado antes da primeira rodada da coleta: ainda não há tabela.
    if (!/no such table: atas_rp/i.test(String(erro?.message))) throw erro
  }
  const e = Object.fromEntries(estado.map((l) => [l.chave, l.valor])), n = total[0]?.n ?? 0, registros = Math.min(n, LIMITE_CONTAGEM_ATAS)
  const lidas = Number(String(e.atas_rp_carga ?? '').split('|')[1]) || 1, paginas = Number(e.atas_rp_carga_total) || 0
  return {
    atas: linhas.map((l) => ({
      controle: l.controle, compra: l.compra, numero: l.numero, ano: l.ano, orgaoCnpj: l.orgao_cnpj, orgao: l.orgao_nome, unidade: l.unidade, uf: l.uf, objeto: l.objeto,
      inicio: l.inicio, fim: l.fim, adesao: l.adesao === null ? null : l.adesao === 1, publicacao: l.publicacao,
    })),
    total: registros, totalLimitado: n > LIMITE_CONTAGEM_ATAS, totalPaginas: Math.ceil(registros / tamanho),
    atualizadoEm: e.atas_rp_dia_em ?? null, cargaCompleta: e.atas_rp_carga === 'fim', cargaPercentual: e.atas_rp_carga === 'fim' ? 100 : paginas ? Math.floor(((lidas - 1) / paginas) * 100) : 0,
  }
}
