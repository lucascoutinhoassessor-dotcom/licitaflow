// Vitórias e derrotas por empresa, a partir das propostas oficiais do Compras.gov (todas as propostas dos itens homologados).
// A carga semanal (.github/workflows/atualizar-derrotas.yml + scripts/derrotas_propostas.py) monta 256 partes compactadas
// e envia cada uma para cá; este módulo guarda as partes no Storage do Supabase (bucket privado "derrotas", fora do banco)
// e lê a parte da empresa consultada. Detalhes em docs/derrotas-empresas.md.
//
// A carga não usa senha: o GitHub Actions assina um token OIDC para o workflow, e aqui conferimos a assinatura do GitHub,
// o repositório, a branch main e o arquivo do workflow.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip as descompactar } from 'node:zlib'
import { emCache } from './protecao.js'

const gunzip = promisify(descompactar)
export const BUCKET = 'derrotas'
export const AUDIENCIA = 'licitaforce-derrotas'
const EMISSOR = 'https://token.actions.githubusercontent.com'
const WORKFLOW = '.github/workflows/atualizar-derrotas.yml'
const REPOSITORIO = 'lucascoutinhoassessor-dotcom/licitaflow'
const VERSAO = /^\d{8}-\d{1,14}$/
const PARTE = /^[0-9a-f]{2}$/
const MES = /^20\d\d-(0[1-9]|1[0-2])$/
const DIA = /^20\d\d-\d\d-\d\d$/
const PARTES = 256

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })
export const chaveDerrotas = (cnpj) => createHash('sha256').update(cnpj).digest('hex').slice(0, 2)

function storage(env, fetchImpl) {
  const base = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
  const chave = env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !chave) throw erro(503, 'Armazenamento indisponível no servidor.')
  const h = { Authorization: `Bearer ${chave}`, apikey: chave }
  const url = (p) => `${base}/storage/v1/object/${p}`
  return {
    async ler(caminho) {
      const r = await fetchImpl(url(`${BUCKET}/${caminho}`), { headers: h, signal: AbortSignal.timeout(15_000) })
      if (r.status === 404 || r.status === 400) return null // o Storage responde 400 "not_found" para objeto ausente
      if (!r.ok) throw erro(503, 'Armazenamento indisponível no momento.')
      return Buffer.from(await r.arrayBuffer())
    },
    async gravar(caminho, corpo, tipo) {
      const r = await fetchImpl(url(`${BUCKET}/${caminho}`), {
        method: 'POST', body: corpo, signal: AbortSignal.timeout(30_000),
        headers: { ...h, 'Content-Type': tipo, 'x-upsert': 'true', 'Cache-Control': 'no-cache' },
      })
      if (!r.ok) throw erro(502, `Falha ao gravar ${caminho} (${r.status}).`)
    },
    async listar(prefixo) {
      const r = await fetchImpl(url(`list/${BUCKET}`), {
        method: 'POST', signal: AbortSignal.timeout(15_000), headers: { ...h, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix: prefixo, limit: 1000, offset: 0 }),
      })
      if (!r.ok) throw erro(502, `Falha ao listar ${prefixo} (${r.status}).`)
      return (await r.json()).map((o) => o.name)
    },
    async apagar(caminhos) {
      if (!caminhos.length) return
      const r = await fetchImpl(url(BUCKET), {
        method: 'DELETE', signal: AbortSignal.timeout(30_000), headers: { ...h, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: caminhos }),
      })
      if (!r.ok) throw erro(502, `Falha ao apagar versões antigas (${r.status}).`)
    },
  }
}

// ---------- token OIDC do GitHub Actions ----------
const b64url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
let jwksCache
async function chavesGithub(fetchImpl, agora) {
  if (jwksCache && jwksCache.ate > agora) return jwksCache.chaves
  const r = await fetchImpl(`${EMISSOR}/.well-known/jwks`, { signal: AbortSignal.timeout(10_000) })
  if (!r.ok) throw erro(503, 'Não consegui conferir a assinatura do GitHub.')
  const { keys } = await r.json()
  jwksCache = { ate: agora + 3_600_000, chaves: Array.isArray(keys) ? keys : [] }
  return jwksCache.chaves
}
export function limparChavesGithub() { jwksCache = undefined }

export async function verificarTokenGithub(token, { fetchImpl = fetch, agora = Date.now(), repositorio = REPOSITORIO } = {}) {
  const partes = String(token ?? '').split('.')
  if (partes.length !== 3) throw erro(401, 'Token da carga ausente.')
  let cab, dados
  try { cab = JSON.parse(b64url(partes[0])); dados = JSON.parse(b64url(partes[1])) } catch { throw erro(401, 'Token da carga inválido.') }
  if (cab.alg !== 'RS256' || typeof cab.kid !== 'string') throw erro(401, 'Token da carga inválido.')
  const jwk = (await chavesGithub(fetchImpl, agora)).find((k) => k.kid === cab.kid && k.kty === 'RSA')
  if (!jwk) throw erro(401, 'Assinatura desconhecida.')
  const ok = verify('RSA-SHA256', Buffer.from(`${partes[0]}.${partes[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), b64url(partes[2]))
  if (!ok) throw erro(401, 'Assinatura inválida.')
  const s = agora / 1000
  const aud = Array.isArray(dados.aud) ? dados.aud : [dados.aud]
  const workflowOk = dados.workflow_ref === `${repositorio}/${WORKFLOW}@refs/heads/main`
  if (dados.iss !== EMISSOR || !aud.includes(AUDIENCIA) || !(dados.exp > s) || (dados.nbf ?? dados.iat ?? 0) > s + 60 ||
      dados.repository !== repositorio || dados.ref !== 'refs/heads/main' || !workflowOk ||
      !['schedule', 'workflow_dispatch'].includes(dados.event_name)) throw erro(403, 'Token não autorizado para esta carga.')
  return dados
}

// ---------- validação ----------
const inteiro = (n, max = 1e15) => Number.isSafeInteger(n) && n >= 0 && n <= max
const texto = (t, max) => typeof t === 'string' && t.length <= max
function empresaValida(e) {
  if (!e || typeof e !== 'object' || !texto(e.n, 120) || !Array.isArray(e.m) || e.m.length > 240 ||
      !Array.isArray(e.r) || e.r.length > 20 || !Array.isArray(e.d) || e.d.length > 40) return false
  return e.m.every((m) => Array.isArray(m) && m.length === 6 && MES.test(m[0]) && m.slice(1).every((x) => inteiro(x)) && m[2] + m[3] <= m[1]) &&
    e.r.every((r) => Array.isArray(r) && r.length === 4 && (r[0] === '' || /^\d{14}$/.test(r[0])) && texto(r[1], 120) && inteiro(r[2]) && inteiro(r[3])) &&
    e.d.every((d) => Array.isArray(d) && d.length === 12 && DIA.test(d[0]) && texto(d[1], 40) && texto(d[2], 12) && texto(d[3], 120) &&
      texto(d[4], 20) && typeof d[5] === 'number' && typeof d[6] === 'number' && inteiro(d[7], 100_000) &&
      (d[8] === '' || /^\d{14}$/.test(d[8])) && texto(d[9], 120) && typeof d[10] === 'number' && texto(d[11], 12))
}
export function parteValida(dados, parte) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return false
  return Object.entries(dados).every(([cnpj, e]) => /^\d{14}$/.test(cnpj) && chaveDerrotas(cnpj) === parte && empresaValida(e))
}
function manifestoValido(m) {
  return m && m.v === 1 && MES.test(m.de) && MES.test(m.ate) && m.de <= m.ate && m.partes === PARTES &&
    inteiro(m.total?.empresas) && m.total.empresas >= 1000 && Array.isArray(m.meses) && m.meses.length <= 240
}

// ---------- carga (POST do GitHub Actions) ----------
export async function cargaDerrotas(req, res, { env = process.env, fetchImpl = fetch, agora = Date.now() } = {}) {
  try {
    await verificarTokenGithub(String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''), { fetchImpl, agora, repositorio: env.DERROTAS_REPOSITORIO || REPOSITORIO })
    const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {}
    if (!VERSAO.test(corpo.versao ?? '')) throw erro(400, 'Versão inválida.')
    const st = storage(env, fetchImpl)
    if (corpo.parte !== undefined) {
      if (!PARTE.test(corpo.parte) || typeof corpo.dados !== 'string' || corpo.dados.length > 4_400_000) throw erro(400, 'Parte inválida.')
      const gz = Buffer.from(corpo.dados, 'base64')
      let dados
      try { dados = JSON.parse((await gunzip(gz, { maxOutputLength: 48 * 1024 * 1024 })).toString('utf8')) } catch { throw erro(400, 'Parte ilegível.') }
      if (!parteValida(dados, corpo.parte)) throw erro(422, `Parte ${corpo.parte} fora do formato.`)
      await st.gravar(`v/${corpo.versao}/${corpo.parte}.json.gz`, gz, 'application/gzip')
      return res.json({ ok: true, parte: corpo.parte, empresas: Object.keys(dados).length })
    }
    if (corpo.concluir !== true || !manifestoValido(corpo.manifesto)) throw erro(400, 'Manifesto inválido.')
    const enviadas = new Set(await st.listar(`v/${corpo.versao}`))
    const faltam = Array.from({ length: PARTES }, (_, n) => n.toString(16).padStart(2, '0')).filter((k) => !enviadas.has(`${k}.json.gz`))
    if (faltam.length) throw erro(409, `Faltam ${faltam.length} partes (ex.: ${faltam.slice(0, 5).join(', ')}).`)
    const anterior = await lerAtual(st)
    await st.gravar('atual.json', Buffer.from(JSON.stringify({ versao: corpo.versao, anterior: anterior?.versao ?? null, manifesto: corpo.manifesto })), 'application/json')
    atualCache = undefined
    // Mantém a versão nova e a anterior (para voltar atrás); apaga o resto.
    const manter = new Set([corpo.versao, anterior?.versao].filter(Boolean))
    const velhas = (await st.listar('v')).filter((v) => VERSAO.test(v) && !manter.has(v))
    for (const v of velhas) await st.apagar((await st.listar(`v/${v}`)).map((n) => `v/${v}/${n}`))
    return res.json({ ok: true, versao: corpo.versao, apagadas: velhas })
  } catch (e) {
    return res.status(e.status ?? 500).json({ error: e.status ? e.message : 'Falha na carga.' })
  }
}

// ---------- consulta ----------
let atualCache
async function lerAtual(st) {
  const b = await st.ler('atual.json')
  if (!b) return null
  const a = JSON.parse(b.toString('utf8'))
  if (!VERSAO.test(a?.versao ?? '') || !manifestoValido(a.manifesto)) throw erro(503, 'Base de derrotas indisponível no momento.')
  return a
}
export function limparCacheDerrotas() { atualCache = undefined }

export async function consultarDerrotasEmpresa(cnpj, de, ate, { env = process.env, fetchImpl = fetch, agora = Date.now() } = {}) {
  if (!/^\d{14}$/.test(cnpj) || !DIA.test(de ?? '') || !DIA.test(ate ?? '') || de > ate) throw erro(400, 'Informe um CNPJ válido e um período correto.')
  const st = storage(env, fetchImpl)
  if (!atualCache || atualCache.ate < agora) {
    const p = lerAtual(st)
    atualCache = { ate: agora + 10 * 60_000, p }
    p.catch(() => { atualCache = undefined })
  }
  const atual = await atualCache.p
  if (!atual) return { cnpj, de, ate, estado: 'indisponivel' }
  const m = atual.manifesto
  const alcance = { de: m.de, ate: m.ate, atualizadoEm: m.gerado_em ?? null, mesesRivais: m.meses_rivais ?? 24 }
  const chave = chaveDerrotas(cnpj)
  const parte = await emCache('derrotas-parte', `${atual.versao}/${chave}`, 30 * 60_000, async () => {
    const gz = await st.ler(`v/${atual.versao}/${chave}.json.gz`)
    if (!gz) throw erro(503, 'Base de derrotas incompleta no momento.')
    return JSON.parse((await gunzip(gz, { maxOutputLength: 48 * 1024 * 1024 })).toString('utf8'))
  }, 12)
  const e = Object.hasOwn(parte, cnpj) ? parte[cnpj] : null
  if (!e) return { cnpj, de, ate, alcance, estado: 'sem_registros' }
  if (!empresaValida(e)) throw erro(503, 'Base de derrotas indisponível no momento.')
  const [mDe, mAte] = [de.slice(0, 7), ate.slice(0, 7)]
  const meses = e.m.filter((x) => x[0] >= mDe && x[0] <= mAte)
    .map(([mes, itens, vitorias, derrotas, valorVencido, valorConcorrentes]) => ({ mes, itens, vitorias, derrotas, valorVencido, valorConcorrentes }))
  const totais = meses.reduce((t, x) => {
    for (const k of ['itens', 'vitorias', 'derrotas', 'valorVencido', 'valorConcorrentes']) t[k] += x[k]
    return t
  }, { itens: 0, vitorias: 0, derrotas: 0, valorVencido: 0, valorConcorrentes: 0 })
  const derrotas = e.d.filter((d) => d[0] >= de && d[0] <= ate).map((d) => ({
    dia: d[0], controle: d[1], item: d[2], descricao: d[3], unidade: d[4], quantidade: d[5], valorProposta: d[6], posicao: d[7],
    vencedor: { cnpj: d[8] || null, nome: d[9] }, valorVencedor: d[10], uasg: d[11],
    diferenca: d[10] > 0 && d[6] > 0 ? Math.round(((d[6] - d[10]) / d[10]) * 1000) / 10 : null,
  }))
  const rivais = e.r.map(([c, nome, vezes, valor]) => ({ cnpj: c || null, nome, vezes, valor }))
  return {
    cnpj, de, ate, alcance, nome: e.n, estado: totais.itens ? 'identificadas' : 'sem_registros_periodo', totais, meses, rivais, derrotas,
    derrotasGuardadas: e.d.length,
  }
}
