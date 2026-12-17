// Ranking de cada item (1º, 2º, 3º colocados...) a partir das propostas oficiais do Compras.gov (dados abertos,
// repositorio.dados.gov.br/seges/comprasgov/propostas). A carga semanal das derrotas (scripts/derrotas_propostas.py
// --ranking + enviar-ranking) monta uma linha compactada por compra e manda para cá só as que mudaram; guardamos no
// Turso (tabela propostas_compra) e a tela de concorrentes recebe o ranking junto das propostas capturadas pelo app.
// Mesma autenticação da carga das derrotas: token OIDC do GitHub Actions, sem senha guardada. Ver docs/ranking-itens.md.
import { promisify } from 'node:util'
import { gunzip as descompactar } from 'node:zlib'
import { verificarTokenGithub } from './derrotas-empresa.js'
import { clienteTurso } from './turso.js'

const gunzip = promisify(descompactar)
const COMPRA = /^\d{15,20}$/
const HASH = /^[0-9a-f]{16}$/
const VERSAO = /^\d{8}-\d{1,14}$/
const DIA = /^(20\d\d-\d\d-\d\d)?$/
const MAX_CONFERIR = 2000
const MAX_GRAVAR_BYTES = 3_400_000
const PESSOA_FISICA = 'Pessoa física'
export const ROTULO = 'Propostas oficiais do Compras.gov.br (dados abertos)'

export const ESQUEMA_RANKING = [
  'create table if not exists propostas_compra(id_compra text primary key, hash text not null, dados text not null, atualizado_em text not null) without rowid',
]

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })

// ---------- validação ----------
const texto = (t, max) => typeof t === 'string' && t.length <= max
const valor = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e13
function propostaValida(p) {
  return Array.isArray(p) && p.length === 8 && (p[0] === '' || /^\d{14}$/.test(p[0])) && texto(p[1], 120) &&
    Number.isSafeInteger(p[2]) && p[2] >= 0 && p[2] <= 100_000 && valor(p[3]) && valor(p[4]) &&
    Number.isSafeInteger(p[5]) && p[5] >= 0 && p[5] < 1000 && texto(p[6], 2) && texto(p[7], 2)
}
export function compraValida(d) {
  if (!d || d.v !== 1 || !DIA.test(d.h ?? '') || !d.i || typeof d.i !== 'object' || Array.isArray(d.i)) return false
  const itens = Object.entries(d.i)
  return itens.length > 0 && itens.length <= 5000 &&
    itens.every(([n, ps]) => /^\d{1,5}$/.test(n) && Array.isArray(ps) && ps.length > 0 && ps.length <= 300 && ps.every(propostaValida))
}

async function abrir(b64) {
  const gz = Buffer.from(b64, 'base64')
  return JSON.parse((await gunzip(gz, { maxOutputLength: 8 * 1024 * 1024 })).toString('utf8'))
}

// ---------- carga (POST do GitHub Actions) ----------
export async function cargaRanking(req, res, { env = process.env, fetchImpl = fetch, agora = Date.now(), turso = clienteTurso(env, fetchImpl) } = {}) {
  try {
    await verificarTokenGithub(String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''), { fetchImpl, agora, repositorio: env.DERROTAS_REPOSITORIO || undefined })
    if (!turso) throw erro(503, 'Banco do ranking indisponível no servidor.')
    const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
    if (!VERSAO.test(corpo.versao ?? '')) throw erro(400, 'Versão inválida.')
    await turso.pipeline(ESQUEMA_RANKING.map((s) => [s]))
    if (Array.isArray(corpo.conferir)) {
      // Devolve as compras que ainda não temos ou cujo conteúdo mudou: o robô só manda essas.
      const lista = corpo.conferir
      if (!lista.length || lista.length > MAX_CONFERIR || !lista.every((x) => Array.isArray(x) && COMPRA.test(x[0]) && HASH.test(x[1]))) throw erro(400, 'Lista inválida.')
      const atuais = new Map()
      for (let i = 0; i < lista.length; i += 500) {
        const parte = lista.slice(i, i + 500)
        const linhas = await turso.consultar(`select id_compra, hash from propostas_compra where id_compra in (${parte.map(() => '?').join(',')})`, parte.map((x) => x[0]))
        for (const l of linhas) atuais.set(l.id_compra, l.hash)
      }
      return res.json({ ok: true, mudaram: lista.filter(([c, h]) => atuais.get(c) !== h).map(([c]) => c) })
    }
    if (Array.isArray(corpo.gravar)) {
      const lote = corpo.gravar
      const tamanho = lote.reduce((t, x) => t + (typeof x?.[2] === 'string' ? x[2].length : 0), 0)
      if (!lote.length || lote.length > MAX_CONFERIR || tamanho > MAX_GRAVAR_BYTES ||
          !lote.every((x) => Array.isArray(x) && COMPRA.test(x[0]) && HASH.test(x[1]) && typeof x[2] === 'string' && x[2].length > 0)) throw erro(400, 'Lote inválido.')
      const quando = new Date(agora).toISOString()
      const comandos = []
      for (const [c, h, b64] of lote) {
        let d
        try { d = await abrir(b64) } catch { throw erro(400, `Compra ${c} ilegível.`) }
        if (!compraValida(d)) throw erro(422, `Compra ${c} fora do formato.`)
        comandos.push(['insert into propostas_compra(id_compra, hash, dados, atualizado_em) values(?,?,?,?) on conflict(id_compra) do update set hash=excluded.hash, dados=excluded.dados, atualizado_em=excluded.atualizado_em', [c, h, `gz:${b64}`, quando]])
      }
      for (let i = 0; i < comandos.length; i += 200) await turso.pipeline(comandos.slice(i, i + 200))
      return res.json({ ok: true, gravadas: comandos.length })
    }
    throw erro(400, 'Pedido inválido.')
  } catch (e) {
    return res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Falha na carga do ranking.' })
  }
}

// ---------- consulta ----------
/**
 * Situação de cada proposta para a tela de concorrentes. A posição é a `classificacao` oficial; sem ela, a proposta
 * código 2 é desclassificada (o mesmo código da página de acompanhamento) e as demais só "participaram".
 */
export function empresaDoRanking(p) {
  const [cnpj, nome, posicao, final, inicial, situacao, porte, uf] = p
  return {
    cnpj: cnpj || '', nome: cnpj ? nome || null : PESSOA_FISICA,
    valor: final || null, valorInicial: inicial || null,
    situacao: posicao > 0 ? 'classificada' : situacao === 2 ? 'desclassificacao' : 'participou',
    motivo: posicao > 0 || situacao !== 2 ? null : 'Motivo não publicado nos dados abertos.',
    colocacao: posicao > 0 ? posicao : null, adjudicada: posicao === 1,
    meEpp: porte === '1' || porte === '2', uf: uf || null,
  }
}

/** Converte a linha guardada no formato de "ata enviada" que a tela de concorrentes já entende. */
export function ataDoRanking(dados, atualizadoEm) {
  return {
    hash: 'dados-abertos', arquivo: ROTULO, created_at: atualizadoEm,
    resultado: {
      documentos: [], ocorrencias: [], participantes: [], homologadoEm: dados.h || null,
      itens: Object.entries(dados.i).map(([n, ps]) => ({ tipo: 'item', numero: Number(n), fonte: 'dados-abertos', empresas: ps.filter((p) => p[0]).map(empresaDoRanking) })),
    },
  }
}

/** Ranking oficial da compra, ou null (sem dados, Turso fora do ar ou na cota). Nunca derruba a consulta das atas. */
export async function rankingDaCompra(idCompra, { env = process.env, fetchImpl = fetch, turso = clienteTurso(env, fetchImpl) } = {}) {
  if (!turso || !COMPRA.test(idCompra)) return null
  try {
    const [l] = await turso.consultar('select dados, atualizado_em from propostas_compra where id_compra = ?', [idCompra])
    if (!l) return null
    const d = await abrir(String(l.dados).replace(/^gz:/, ''))
    return compraValida(d) ? ataDoRanking(d, l.atualizado_em) : null
  } catch {
    return null
  }
}
