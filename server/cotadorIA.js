// Cotador com IA: casa descrições difíceis com o catálogo do Compras.gov (CATMAT/CATSER) quando a busca por palavras falha.
// POST /api/agentes?agente=cotador-ia&org=…   corpo: { itens: [{ id, descricao, unidade?, tipo? }] } (até 10)
// 1. A IA lê a descrição e propõe até 4 termos no jeito do catálogo ("cloreto de sódio 0,9%" → "SORO FISIOLÓGICO").
// 2. O servidor pesquisa cada termo no catálogo (buscar_catalogo, com o login do cliente) e junta os candidatos.
// 3. A IA escolhe o candidato que corresponde ao item (ou nenhum) e diz o porquê. Só valem códigos da lista.
// Uso limitado por plano: chave "cotador-ia" em limites_ia, em itens por mês (Master → Planos). Detalhes em docs/cotador.md.
import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'

export const AGENTE_COTADOR_IA = 'cotador-ia'
export const MAX_ITENS_IA = 10
const MAX_TERMOS = 4
const MAX_CANDIDATOS = 25
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const limpar = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status })

/** Itens do pedido, validados (id do item do processo e descrição), até 10 e sem repetir. */
export function lerItensIA(lista) {
  if (!Array.isArray(lista)) return []
  const vistos = new Set(), saida = []
  for (const i of lista.slice(0, 40)) {
    const id = String(i?.id ?? '')
    const descricao = limpar(i?.descricao, 600)
    if (!UUID.test(id) || descricao.length < 3 || vistos.has(id)) continue
    vistos.add(id)
    saida.push({ id, descricao, unidade: limpar(i?.unidade, 40) || null, tipo: i?.tipo === 'M' || i?.tipo === 'S' ? i.tipo : null })
    if (saida.length >= MAX_ITENS_IA) break
  }
  return saida
}

const ESQUEMA_TERMOS = {
  type: 'object', additionalProperties: false, required: ['itens'],
  properties: { itens: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'tipo', 'termos'], properties: {
    id: { type: 'string' },
    tipo: { type: 'string', enum: ['M', 'S'], description: 'M = material, S = serviço' },
    termos: { type: 'array', items: { type: 'string' }, description: 'Até 4 termos curtos (1 a 3 palavras) como o catálogo nomeia o item, do mais provável ao mais amplo.' },
  } } } },
}
const SISTEMA_TERMOS = `Você ajuda a encontrar itens de editais no catálogo de compras do governo federal (CATMAT para materiais, CATSER para serviços).
Os nomes do catálogo são curtos e genéricos, em maiúsculas e no singular, com o nome técnico do produto: "SORO FISIOLÓGICO" e não "cloreto de sódio 0,9% bolsa 500ml", "PAPEL A4" e não "resma de papel sulfite", "SERVIÇO DE MANUTENÇÃO PREDIAL".
Para cada item, diga se é material (M) ou serviço (S) e proponha até 4 termos de busca de 1 a 3 palavras, sem medidas, marcas ou quantidades: primeiro o nome técnico mais provável, depois sinônimos e, por último, a categoria mais ampla.
Responda para todos os itens, usando o mesmo id recebido.`

const ESQUEMA_ESCOLHA = {
  type: 'object', additionalProperties: false, required: ['itens'],
  properties: { itens: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'codigo', 'confianca', 'motivo'], properties: {
    id: { type: 'string' },
    codigo: { type: ['integer', 'null'], description: 'Código do candidato escolhido, ou null se nenhum corresponde.' },
    confianca: { type: 'integer', description: '0 a 100' },
    motivo: { type: 'string', description: 'Uma frase curta explicando a escolha (ou por que nenhum serve).' },
  } } } },
}
const SISTEMA_ESCOLHA = `Você escolhe, para cada item de edital, qual candidato do catálogo de compras do governo (CATMAT/CATSER) é o mesmo produto ou serviço.
Escolha só entre os candidatos listados para aquele item. O candidato precisa ser o mesmo tipo de produto (não um acessório, uma peça ou um produto parecido); a família pode ser mais ampla que o item (ex.: "CANETA ESFEROGRÁFICA" serve para "caneta esferográfica azul ponta 1.0mm").
Se nenhum candidato corresponde, responda codigo null. Confiança: 90+ quando é claramente o mesmo item; 60 a 89 quando é a família certa mas a descrição é ampla; abaixo de 60, prefira null.
Responda para todos os itens, usando o mesmo id recebido.`

function custo(resposta, modelo) {
  const u = resposta.usage ?? {}
  const entrada = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
  const saida = u.output_tokens ?? 0
  return { tokensEntrada: entrada, tokensSaida: saida, usd: (entrada * modelo.entrada + saida * modelo.saida) / 1e6 }
}

async function perguntar(claude, modelo, sistema, esquema, pedido) {
  const resposta = await claude.beta.messages.parse({
    model: modelo.modelo, max_tokens: 3000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { format: jsonSchemaOutputFormat(esquema) }, system: sistema, messages: [{ role: 'user', content: pedido }],
  })
  if (resposta.stop_reason === 'refusal' || !resposta.parsed_output) throw erro(502, 'A IA não conseguiu analisar os itens agora.')
  return { dados: resposta.parsed_output, modelo: resposta.model ?? modelo.modelo, ...custo(resposta, modelo) }
}

/** Termos válidos da IA para um item: curtos, sem repetir, até 4. */
export function termosValidos(termos) {
  const vistos = new Set()
  return (Array.isArray(termos) ? termos : []).map((t) => limpar(t, 60)).filter((t) => {
    const k = t.toLowerCase()
    if (t.length < 3 || vistos.has(k)) return false
    vistos.add(k)
    return true
  }).slice(0, MAX_TERMOS)
}

/** Pesquisa os termos no catálogo e junta os candidatos (sem repetir), até 25 por item. */
export async function candidatosDoCatalogo(termos, tipo, buscar) {
  const mapa = new Map()
  for (const termo of termos) {
    const r = await buscar(termo, tipo ?? '').catch(() => [])
    for (const c of r) {
      const k = `${c.tipo}${c.codigo}`
      if (!mapa.has(k) && (c.tipo === 'M' || c.tipo === 'S') && Number.isInteger(c.codigo)) mapa.set(k, { tipo: c.tipo, codigo: c.codigo, nome: limpar(c.nome, 200), classe: limpar(c.classe, 200) })
      if (mapa.size >= MAX_CANDIDATOS) return [...mapa.values()]
    }
  }
  return [...mapa.values()]
}

/** Junta a escolha da IA com os candidatos: só vale código que estava na lista do item. */
export function aplicarEscolha(itens, candidatosPorItem, escolhas) {
  const porId = new Map((escolhas ?? []).map((e) => [String(e.id), e]))
  return itens.map((i) => {
    const e = porId.get(i.id)
    const candidatos = candidatosPorItem.get(i.id) ?? []
    const escolhido = e && Number.isInteger(e.codigo) ? candidatos.find((c) => c.codigo === e.codigo) ?? null : null
    const confianca = Math.max(0, Math.min(100, Math.round(Number(e?.confianca) || 0)))
    return {
      id: i.id,
      escolha: escolhido && confianca >= 60 ? escolhido : null,
      confianca: escolhido ? confianca : 0,
      motivo: limpar(e?.motivo, 300) || (candidatos.length ? 'Nenhum item do catálogo corresponde com segurança.' : 'O catálogo não trouxe itens para os termos sugeridos.'),
      candidatos: candidatos.length,
    }
  })
}

/**
 * Atende POST /api/agentes?agente=cotador-ia&org=…
 * buscarCatalogo(termo, tipo) → [{tipo,codigo,nome,classe}] usa o login do cliente (RPC buscar_catalogo).
 */
export async function atenderCotadorIA({ req, res, org, usuario, banco, comoUsuario, env, cliente, modelo, propria = null, excedeuLimite }) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' })
  const corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body ?? {})
  let itens = lerItensIA(corpo.itens)
  if (!itens.length) return res.status(400).json({ error: 'Envie ao menos um item com descrição.' })
  if (excedeuLimite(AGENTE_COTADOR_IA, usuario, 10, 5 * 60_000)) return res.status(429).json({ error: 'Muitas consultas em pouco tempo. Aguarde alguns minutos.' })
  if (!(propria || env.ANTHROPIC_API_KEY || cliente)) return res.status(503).json({ error: 'A IA não está ativa no servidor.' })

  // Limite do plano (itens por mês). Só conta o que usa a IA do LicitaForce; com a IA do cliente, não conta.
  const uso = await (await banco('rpc/ia_limite_e_uso', { metodo: 'POST', corpo: { p_org: org, p_agente: AGENTE_COTADOR_IA } })).json()
  const contaLimite = !propria || ['plataforma', 'agentes'].includes(propria.origem)
  if (contaLimite && uso?.limite === 0) return res.status(403).json({ error: 'O seu plano não inclui o Cotador com IA. Fale com o atendimento para incluir.', uso })
  const restam = contaLimite && uso?.limite != null ? Math.max(0, Number(uso.limite) - Number(uso.usadas ?? 0)) : Infinity
  if (!restam) return res.status(429).json({ error: `A sua organização já usou os ${uso.limite} itens do Cotador com IA deste mês. O limite renova no dia 1º.`, uso })
  const cortados = itens.length > restam ? itens.length - restam : 0
  itens = itens.slice(0, restam)

  // Reserva o uso (um registro por item) antes de chamar a IA; devolve se falhar.
  const reservas = !contaLimite ? [] : await (await banco('ia_uso?select=id', { metodo: 'POST', prefer: 'return=representation', corpo: itens.map((i) => ({
    org_id: org, user_id: usuario, agente: AGENTE_COTADOR_IA, referencia: i.id, nova: true, provedor: 'licitaforce',
  })) })).json().catch(() => [])
  const ids = (Array.isArray(reservas) ? reservas : []).map((r) => r.id)
  try {
    const claude = cliente ?? new Anthropic({ timeout: 90_000, maxRetries: 1 })
    const t = await perguntar(claude, modelo, SISTEMA_TERMOS, ESQUEMA_TERMOS,
      itens.map((i) => `id: ${i.id}\ndescrição: ${i.descricao}${i.unidade ? `\nunidade: ${i.unidade}` : ''}${i.tipo ? `\ntipo informado: ${i.tipo}` : ''}`).join('\n\n'))
    const termosPorId = new Map((t.dados?.itens ?? []).map((x) => [String(x.id), x]))
    const buscar = async (termo, tipo) => {
      const r = await comoUsuario('rpc/buscar_catalogo', { metodo: 'POST', corpo: { p_termo: termo, p_tipo: tipo } })
      const j = await r.json().catch(() => null)
      return r.ok && Array.isArray(j?.data) ? j.data : []
    }
    const candidatosPorItem = new Map(), termosUsados = new Map()
    for (const i of itens) {
      const x = termosPorId.get(i.id)
      const termos = termosValidos(x?.termos)
      termosUsados.set(i.id, termos)
      candidatosPorItem.set(i.id, await candidatosDoCatalogo(termos, i.tipo ?? (x?.tipo === 'S' || x?.tipo === 'M' ? x.tipo : ''), buscar))
    }
    const comCandidatos = itens.filter((i) => candidatosPorItem.get(i.id).length)
    let e = null
    if (comCandidatos.length) {
      const pedido = comCandidatos.map((i) => `id: ${i.id}\ndescrição: ${i.descricao}${i.unidade ? ` (unidade: ${i.unidade})` : ''}\ncandidatos:\n${
        candidatosPorItem.get(i.id).map((c) => `- ${c.codigo} [${c.tipo === 'M' ? 'material' : 'serviço'}] ${c.nome}${c.classe ? ` — classe: ${c.classe}` : ''}`).join('\n')}`).join('\n\n')
      e = await perguntar(claude, modelo, SISTEMA_ESCOLHA, ESQUEMA_ESCOLHA, pedido)
    }
    const resultados = aplicarEscolha(itens, candidatosPorItem, e?.dados?.itens).map((r) => ({ ...r, termos: termosUsados.get(r.id) ?? [] }))
    if (ids[0]) {
      await banco(`ia_uso?id=eq.${ids[0]}`, { metodo: 'PATCH', prefer: 'return=minimal', corpo: {
        tokens_entrada: t.tokensEntrada + (e?.tokensEntrada ?? 0), tokens_saida: t.tokensSaida + (e?.tokensSaida ?? 0),
        custo_usd: Math.round((t.usd + (e?.usd ?? 0)) * 10000) / 10000,
      } }).catch(() => null)
    }
    const avisos = cortados ? [`${cortados} item(ns) ficaram de fora: o limite do mês acabou.`] : []
    return res.status(200).json({ resultados, avisos, uso: uso ? { ...uso, usadas: Number(uso.usadas ?? 0) + (contaLimite ? itens.length : 0) } : null })
  } catch (err) {
    if (ids.length) await banco(`ia_uso?id=in.(${ids.join(',')})`, { metodo: 'DELETE', prefer: 'return=minimal' }).catch(() => null)
    if (err instanceof Anthropic.APIError) throw erro(502, 'A IA não respondeu agora. Tente de novo em instantes; o uso não foi contado.')
    throw err
  }
}
