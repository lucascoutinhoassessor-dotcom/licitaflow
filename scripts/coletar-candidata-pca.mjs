import { consultarCsvPca } from './coletar-pca-csv.mjs'
import { consultarOrgaoPca } from '../server/mercado-pca.js'
import { validarSnapshotMercado } from './validar-snapshot-mercado.mjs'
import { isDeepStrictEqual } from 'node:util'

const MAX_ALVOS = 3
const MAX_REQUISICOES = 51 // três alvos: até 7 JSON + 10 CSV/metadados cada
const MAX_ITENS = 25_000
const BRASILIA = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone:'America/Sao_Paulo' })
const ALVO = /^(\d{14})\/(20[2-9]\d)$/
const DESTINO = /^\/api\/pncp\/v1\/orgaos\/(\d{14})\/pca\/(20[2-9]\d)\/(?:csv|consolidado\/unidades|[1-9]\d{0,11}\/(?:consolidado|itens))$/
const chave = ({ cnpj, ano }) => `${cnpj}/${ano}`
const fromKey = key => { const [, cnpj, ano] = ALVO.exec(key); return { cnpj, ano:Number(ano) } }

// PNCP manual, sections 9.4 and 9.9: the endpoint is scoped to a single
// known public agency and year. Even all pages within these caps are not national coverage.
// https://pncp.gov.br/manual/pt-br/latest/singlehtml/
// O modo completo pode confirmar que não houve mudança. Uma leitura só parcial
// só avança se cresceu com itens verificados; não equivale a "sem dados novos".
export function artefatoPcaConfirmado(resultado) {
  const c = resultado?.coleta
  const alterados = (c?.novosItens ?? 0) + (c?.itensAtualizados ?? 0)
  if (!c || (c.itensRecusados > 0 && !alterados) ||
      (!c.consultados && !(c.parciais > 0 && alterados > 0))) {
    const erro=new Error('O PNCP não confirmou uma consulta completa nem itens novos verificáveis do PCA.')
    erro.diagnosticoFonte=c?.limiteAtingido?'pca_limite':'pca_sem_confirmacao'
    throw erro
  }
  return { indice: resultado.indice }
}

// Duas revisitas e uma descoberta por janela nos mesmos três alvos.
// O índice antigo nunca descobriria um exercício ausente do próprio índice.
export function alvosDaRodada(conhecidos, agora) {
  if (!conhecidos.length) return []
  const local = new Date(+agora - 10800000)
  const janela = Math.floor(+local / 86400000) * 5 + Math.min(4, Math.max(0, Math.floor((local.getUTCHours()-7)/3)))
  const orgaos = [...new Set(conhecidos.map(k => k.split('/')[0]))]
  const ano = local.getUTCFullYear()
  const anos = [ano+1, ano, ano+2, ...Array.from({length:ano-2020}, (_,i)=>ano-1-i)]
  const novos = anos.map(a => orgaos[janela % orgaos.length]+'/'+a).filter(k=>!conhecidos.includes(k))
  const destino = novos[Math.floor(janela / orgaos.length) % novos.length]
  const alvos = Array.from({length:Math.min(destino ? 2 : 3, conhecidos.length)}, (_,i)=>conhecidos[(janela*2+i)%conhecidos.length])
  if (destino) alvos.push(destino)
  return alvos.map(fromKey)
}

export async function coletarCandidataPca(indiceBuffer, { alvos, fetcher = fetch, agora = new Date(), sinal } = {}) {
  const activeFiles = { indice: indiceBuffer }
  const active = validarSnapshotMercado('pca', activeFiles)
  if (active.decision !== 'accept') throw new Error('Base ativa PCA inválida.')
  const raw = JSON.parse(indiceBuffer.toString('utf8'))
  if (raw.escopoBusca) throw new Error('O índice de categoria não é a base geral de PCA.')
  if (!(agora instanceof Date) || !Number.isFinite(agora.getTime())) throw new Error('Data de coleta inválida.')
  if (alvos !== undefined && (!Array.isArray(alvos) || alvos.length > MAX_ALVOS ||
     alvos.some(a => !a || typeof a.cnpj !== 'string' || !Number.isInteger(a.ano) || !ALVO.test(chave(a))))) {
    throw new Error('Configure até três CNPJs públicos exatos, com ano.')
  }
  const conhecidos = [...new Set(raw.planos.map(p => p.id.split('/').slice(0,2).join('/')))].sort()
  const rodada = conhecidos.length < MAX_ALVOS ? conhecidos.map(fromKey) : alvosDaRodada(conhecidos, agora)
  const alvosUnicos = [...new Set((alvos ?? rodada).map(chave))].map(fromKey)
  const coleta = { tentados:0, consultados:0, parciais:0, semPlanosRetornados:0, alternativasConfirmadas:0,
    indisponiveis:0, requisicoes:0, novosPlanos:0, novosItens:0, itensAtualizados:0, itensRecusados:0, limiteAtingido:false }
  const primario = AbortSignal.timeout(16_000)
  const signal = sinal ? AbortSignal.any([sinal, primario]) : primario
  signal.throwIfAborted()
  const plans = new Map(raw.planos.map(p => [p.id, p]))
  const items = new Map(raw.itens.map(i => [i.id, i]))
  const resultados = await Promise.all(alvosUnicos.map(async ({ cnpj, ano }) => {
    coleta.tentados++
    const boundedFetcher = (input, init) => {
      sinal?.throwIfAborted()
      const url = new URL(input)
      const endpoint = DESTINO.exec(url.pathname)
      if (url.origin !== 'https://pncp.gov.br' || url.username || url.password ||
          endpoint?.[1] !== cnpj || Number(endpoint?.[2]) !== ano ||
          (init?.method && init.method !== 'GET') || init?.redirect !== 'error' ||
          coleta.requisicoes >= MAX_REQUISICOES) {
        throw new Error('A consulta excedeu os limites da fonte autorizada.')
      }
      coleta.requisicoes++
      return fetcher(url.href, init)
    }
    const json = await consultarOrgaoPca(cnpj, ano, { fetcher: boundedFetcher, sinal: signal,
      consultarUf:true, maxUnidades:2, maxPaginasItens:2 })
    if (json.estado === 'consultado') return json
    sinal?.throwIfAborted()
    const reserva = AbortSignal.timeout(46_000)
    try {
      const csv = await consultarCsvPca(cnpj, ano, {fetcher:boundedFetcher,
        sinal:sinal ? AbortSignal.any([sinal,reserva]) : reserva})
      coleta.alternativasConfirmadas++
      return csv
    } catch {
      if (reserva.aborted) coleta.limiteAtingido = true
      return json
    }
  }))
  for (const result of resultados) {
    const { cnpj } = result
    if (result.estado === 'consultado') coleta.consultados++
    else if (result.estado === 'parcial') coleta.parciais++
    else if (result.estado === 'sem_plano_retornado') { coleta.semPlanosRetornados++; continue }
    else { coleta.indisponiveis++; continue }
    const verified = new Map((result.planosVerificados ?? []).map(p => [p.id,p]))
    for (const item of result.itens) {
      const anterior = items.get(item.id)
      const planId = item.id.slice(0, item.id.lastIndexOf('/'))
      const plan = verified.get(planId)
      if (!plan || !plan.uf || !plan.esfera || plan.orgao === cnpj ||
          plan.orgao !== item.orgao || plan.uf !== item.uf || plan.esfera !== item.esfera) {
        coleta.itensRecusados++; continue
      }
      const existing = plans.get(planId)
      if (existing && (existing.orgao !== plan.orgao || existing.uf !== plan.uf || existing.esfera !== plan.esfera)) {
        coleta.itensRecusados++; continue
      }
      if (anterior) {
        // Uma resposta incompleta não apaga campos já verificados. A linha inteira
        // só é substituída quando conserva identidade e completude anteriores.
        if (anterior.orgao !== item.orgao || anterior.uf !== item.uf || anterior.esfera !== item.esfera ||
            (anterior.dataDesejada && !item.dataDesejada) ||
            (anterior.valorEstimado !== null && item.valorEstimado === null)) continue
        if (!isDeepStrictEqual(anterior, item)) {
          items.set(item.id, item)
          coleta.itensAtualizados++
        }
        continue
      }
      if (items.size >= MAX_ITENS || (!existing && plans.size >= MAX_ITENS)) {
        coleta.limiteAtingido = true
        coleta.itensRecusados++
        continue
      }
      if (!existing) plans.set(planId, plan)
      items.set(item.id, item)
    }
  }
  // On a caller cancellation never return an artifact for promotion.
  sinal?.throwIfAborted()
  if (primario.aborted) coleta.limiteAtingido = true
  if (plans.size === raw.planos.length && items.size === raw.itens.length && !coleta.itensAtualizados) return { indice:indiceBuffer, coleta }

  const time = Object.fromEntries(BRASILIA.formatToParts(agora).map(({ type, value }) => [type,value]))
  const dataColeta = [time.year, time.month, time.day].join('-')
  const indice = Buffer.from(JSON.stringify({ ...raw, dataColeta,
    planos:[...plans.values()].sort((a,b) => a.id.localeCompare(b.id)),
    itens:[...items.values()].sort((a,b) => a.id.localeCompare(b.id)),
  }))
  if (indice.length > 12 * 1024 * 1024) {
    coleta.limiteAtingido = true
    coleta.itensRecusados += items.size - raw.itens.length
    throw new Error('Índice PCA excedeu o limite de armazenamento. A versão anterior foi preservada.')
  }
  const validated = validarSnapshotMercado('pca', { indice }, { files:activeFiles, digest:active.metadata.digest })
  if (validated.decision !== 'accept') throw new Error('A candidata PCA não passou pela validação de cobertura.')
  coleta.novosPlanos = plans.size - raw.planos.length
  coleta.novosItens = items.size - raw.itens.length
  return { indice, coleta }
}
