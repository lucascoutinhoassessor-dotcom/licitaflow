import { createHash } from 'node:crypto'
import { FiltroInvalido, MODALIDADES, montarFiltros } from './turso.js'
import { IDS_PORTAIS } from './turso-regras.js'

const POR_PAGINA = 20
const TIMEOUT = 3300
const diaBrasilia = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit' })
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const invalido = (mensagem, status = 503) => Object.assign(new Error(mensagem), { status })
const inteiro = (v) => Number.isSafeInteger(v) && v > 0
const unicoOrdenado = (v) => [...new Set(v)].sort()
const escopoChave = (mods, portais, excluirOrgaoCaixa, contexto) => createHash('sha256').update(JSON.stringify([unicoOrdenado(mods), unicoOrdenado(portais), excluirOrgaoCaixa, contexto])).digest('base64url')

function cursorDoDia(valor, data, escopo) {
  if (valor == null || valor === '') return null
  if (typeof valor !== 'string' || !/^[a-zA-Z0-9_-]{8,1000}$/.test(valor)) throw new FiltroInvalido('Cursor inválido')
  try {
    const [dia, filtros, publicacao, edital, numero] = JSON.parse(Buffer.from(valor, 'base64url').toString('utf8'))
    if (dia === data && filtros === escopo && typeof publicacao === 'string' && iso.test(publicacao)
        && diaBrasilia.format(new Date(publicacao)) === data && inteiro(edital) && Number.isSafeInteger(numero)) return { publicacao, edital, numero }
  } catch { /* cursor expirado ou com formato desconhecido */ }
  throw new FiltroInvalido('O recorte mudou. Atualize a lista de itens publicados.')
}

/**
 * Escopo resolvido pelo servidor, após autorizar a organização. Nenhuma consulta à fonte
 * externa, cálculo de total, persistência ou recontagem de itens. O total pertence ao card.
 * Modalidades vazias representam todas (semântica de recorteResumoHoje, não de requisição).
 */
export async function listarItensPublicadosHoje(turso, { agora = new Date(), mods, portais, excluirOrgaoCaixa, cursor, contexto = '' } = {}) {
  if (!Array.isArray(mods) || (mods.some(m => !MODALIDADES.includes(m)) && !(mods.length === 1 && mods[0] === -1)) || !Array.isArray(portais)
      || portais.some(p => !IDS_PORTAIS.includes(p)) || typeof excluirOrgaoCaixa !== 'boolean') {
    throw invalido('Escopo de itens não confirmado.')
  }
  const data = diaBrasilia.format(agora)
  const escopo = escopoChave(mods, portais, excluirOrgaoCaixa, contexto)
  const depois = cursorDoDia(cursor, data, escopo)
  if (!portais.length || mods[0] === -1) return { data, itens: [], proximo: null }

  const { onde, args } = montarFiltros({ modalidades:mods, portais, excluirOrgaoCaixa,
    situacao:'publicacoes', inicio:data, fim:data }, agora.toISOString())
  if (depois) {
    // A primeira faixa usa o índice mesmo em páginas profundas. A PK de itens
    // permite ler em ordem os itens de cada edital; sem OFFSET crescente.
    onde.push('e.publicacao <= ?', '(e.publicacao, e.rowid) <= (?, ?)',
      '((e.publicacao, e.rowid) <> (?, ?) or i.numero < ?)')
    args.push(depois.publicacao, depois.publicacao, depois.edital, depois.publicacao, depois.edital, depois.numero)
  }
  const sql = `select e.rowid as edital, e.controle,
      e.orgao_nome, e.uf, e.publicacao, i.numero, i.descricao, i.tipo
    from editais e indexed by editais_publicacao cross join itens i on i.controle = e.controle
    where ${onde.join(' and ')} and e.itens_completos <> 0 and e.quantidade_itens > 0
    order by e.publicacao desc, e.rowid desc, i.numero desc limit ?`
  const [r] = await turso.loteLeituraParcial([[sql, [...args, POR_PAGINA + 1]]], TIMEOUT)
  if (r?.erro || !Array.isArray(r?.linhas)) throw invalido('Não foi possível carregar os itens publicados agora.')
  const linhas = r.linhas.slice(0, POR_PAGINA)
  const itens = linhas.map(l => {
    const partida = /^(\d{14})-1-(\d+)\/(\d{4})$/.exec(l.controle)
    const seq = Number(partida?.[2])
    if (!inteiro(l.edital) || !Number.isSafeInteger(l.numero) || !partida || !inteiro(seq) || !iso.test(l.publicacao)) {
      throw invalido('Não foi possível confirmar os itens publicados agora.')
    }
    return { controle:l.controle, numero:l.numero, descricao:l.descricao ?? null, tipo:l.tipo ?? null,
      orgao:l.orgao_nome, uf:l.uf, publicacao:l.publicacao, editalHref:`/app/oportunidades/${partida[1]}/${partida[3]}/${seq}` }
  })
  const ultimo = linhas.at(-1)
  const proximo = r.linhas.length > POR_PAGINA
    ? Buffer.from(JSON.stringify([data, escopo, ultimo.publicacao, ultimo.edital, ultimo.numero])).toString('base64url')
    : null
  return { data, itens, proximo }
}
