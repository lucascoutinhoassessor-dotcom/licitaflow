import {ferramentaDm,codigoVinculoDm} from './centralDmResumo.mjs'
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

import { assinaturaProxy, rotaCentral as ROTA } from '../scripts/central-envelopes.mjs'
export { assinaturaProxy }
const LIMITE = 16_384
const JANELA = 300_000
const ID = /^[A-Za-z0-9_-]{4,128}$/
const HASH = /^[a-f0-9]{64}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const confere = (regex, valor) => typeof valor === 'string' && regex.test(valor)
const DATA = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/

// Contrato interno v1: não é o webhook nem o formato de assinatura da Evolution.
// Cada canal tem um namespace autenticado independente. A assinatura vincula método,
// caminho, chave/canal, timestamp e bytes exatos, antes do parsing.
function unico(req, nome) {
  const lista = req.headersDistinct[nome]
  return lista?.length === 1 ? lista[0] : null
}

async function corpo(req) {
  const tamanho = Number(req.headers['content-length'] ?? 0)
  if (tamanho > LIMITE) return null
  const partes = []
  let total = 0
  for await (const bloco of req.iterator({ destroyOnReturn: false })) {
    total += bloco.length
    if (total > LIMITE) return null
    partes.push(bloco)
  }
  return Buffer.concat(partes, total)
}

function dadosAceitos(d, escopo, motor) {
  if (!d || Array.isArray(d) || d.grupo !== escopo.grupo || d.instancia !== escopo.instancia || !confere(ID, d.evento)) return false
  if (d.tipo === 'mensagem') return d.de_mim === false && confere(HASH, d.ator) &&
    (motor || ['oportunidades', 'precos'].includes(d.ferramenta)) && typeof d.pergunta === 'string' &&
    d.pergunta.trim().length > 0 && d.pergunta.length <= 1500
  if (d.tipo === 'dm_mensagem') return escopo.dmAtivado === true && escopo.dmOrigemVerificada === true &&
    d.tipo_canal === 'individual' && d.de_mim === false && confere(HASH, d.remetente_hash) &&
    Boolean(ferramentaDm(d)||codigoVinculoDm(d)) &&
    Object.keys(d).every(k => ['tipo','grupo','instancia','evento','tipo_canal','de_mim','remetente_hash','ferramenta','pergunta'].includes(k))
  if(d.tipo==='dm_pareamento')return escopo.dmAtivado===true&&escopo.dmOrigemVerificada===true&&d.tipo_canal==='individual'&&d.de_mim===false
    &&confere(UUID,d.codigo)&&confere(HASH,d.remetente_hash)
    &&Object.keys(d).every(k=>['tipo','grupo','instancia','evento','tipo_canal','de_mim','codigo','remetente_hash'].includes(k))
  if (d.tipo === 'sinal') return ['processo','whatsapp','conectividade','painel','autenticacao','versao','versao_assistente','rota','provedor'].includes(d.sinal) &&
    ['ok','falha'].includes(d.estado) && !Object.keys(d).some(k=>!['tipo','grupo','instancia','evento','sinal','estado','motivo','versao'].includes(k)) &&
    (d.motivo==null || confere(/^[a-z_]{2,30}$/,d.motivo)) && (d.versao==null || confere(/^[0-9][A-Za-z0-9._-]{0,30}$/,d.versao))
  if (d.tipo === 'recibo') return confere(ID, d.externo) && confere(HASH, d.destino) &&
    ['entrega', 'leitura'].includes(d.estado) && confere(DATA, d.em) && Number.isFinite(Date.parse(d.em))
  return false
}

function res(status, resposta, extra = {}) {
  if (status === 204) return resposta.writeHead(204, { 'Cache-Control': 'no-store', ...extra }).end()
  const code = ({ 400: 'evento_invalido', 401: 'nao_autorizado', 404: 'indisponivel', 413: 'limite', 503: 'temporariamente_indisponivel' })[status]
  return resposta.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra }).end(JSON.stringify({ code }))
}

export function criarCallback({
  enabled = false, resolverCanal, rpc, consultar, motor, enviar, dmResponder, dmReceber, agora = Date.now, timeoutMs = 5000,
} = {}) {
  if (enabled && [resolverCanal, rpc, motor ?? consultar, enviar].some(x => typeof x !== 'function')) throw new TypeError('Dependência do callback ausente')
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (req, resposta) => {
    const retry = () => res(503, resposta, { 'Retry-After': '5' })
    try {
      if (!enabled || req.url !== ROTA || req.method !== 'POST') return res(404, resposta)
      if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(unico(req, 'content-type') ?? '')) return res(400, resposta)
      const canal = unico(req, 'x-central-channel')
      const ts = unico(req, 'x-central-timestamp')
      const assinatura = unico(req, 'x-central-signature')
      if (!ID.test(canal ?? '') || !/^\d{13}$/.test(ts ?? '') || !HASH.test(assinatura ?? '') || Math.abs(agora() - Number(ts)) > JANELA)
        return res(401, resposta)
      const escopo = await resolverCanal(canal)
      if (!escopo || !Buffer.isBuffer(escopo.chaveProxy) || escopo.chaveProxy.length < 32 ||
          !confere(HASH, escopo.token) || !escopo.grupo || !escopo.instancia) return res(401, resposta)
      const bytes = await corpo(req)
      if (!bytes) return res(413, resposta, { Connection: 'close' })
      if (!timingSafeEqual(Buffer.from(assinatura, 'hex'), Buffer.from(assinaturaProxy(escopo.chaveProxy, canal, ts, bytes), 'hex')))
        return res(401, resposta)
      // UTC window must still hold after reading streaming request.
      if (Math.abs(agora() - Number(ts)) > JANELA) return res(401, resposta)
      let d
      try { d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return res(400, resposta) }
      if (!dadosAceitos(d, escopo, motor)) return res(400, resposta)
      const signal = AbortSignal.timeout(timeoutMs)
      const chamar = (nome, dados) => { signal.throwIfAborted(); return rpc(nome, { p_token: escopo.token, ...dados }, { signal }) }

      if (d.tipo === 'sinal') {
        await chamar('central_registrar_sinal',{p_grupo:d.grupo,p_instancia:d.instancia,p_sinal:d.sinal,p_estado:d.estado,p_motivo:d.motivo??null,p_versao:d.versao??null,p_observado:new Date(Number(ts)).toISOString()})
        return res(204,resposta)
      }
      const codigoVinculo=d.tipo==='dm_mensagem'?codigoVinculoDm(d):null
      if (d.tipo === 'dm_mensagem'&&!codigoVinculo) {
        const ferramenta = ferramentaDm(d)
        if (typeof dmReceber !== 'function') return res(404, resposta)
        const interacao = await chamar('central_dm_reservar_mensagem', {p_evento:d.evento,p_remetente_hash:d.remetente_hash,p_ferramenta:ferramenta,p_instancia:d.instancia})
        if (interacao === null) return res(204, resposta)
        if (!confere(UUID, interacao)) return retry()
        const revalidar = async () => await chamar('central_dm_revalidar_mensagem', {p_interacao:interacao}) === true
        if (!await revalidar()) return res(204, resposta)
        signal.throwIfAborted()
        const resumo = async () => {
          if (!await revalidar()) return null
          const dado = await chamar('central_dm_resumo_mensagem', {p_interacao:interacao})
          if (!dado || dado.estado !== 'consultado' || dado.ferramenta !== ferramenta || !await revalidar()) return null
          return dado
        }
        await dmReceber({interacao, ferramenta, remetenteHash:d.remetente_hash, revalidar, resumo}, {signal})
        return res(204, resposta)
      }
      if(d.tipo==='dm_pareamento'||codigoVinculo){
        if(typeof dmResponder!=='function')return res(404,resposta)
        const prova=await chamar('central_dm_observar',{p_codigo:codigoVinculo??d.codigo,p_remetente_hash:d.remetente_hash,p_evento:d.evento,p_tipo_canal:'individual'})
        if(prova===null)return res(204,resposta)
        if(!confere(UUID,prova))return retry()
        signal.throwIfAborted()
        // O transporte confiável resolve o destinatário pelo mesmo remetente
        // observado. Nunca recebe instruções do modelo nem um número digitado.
        const confirmado=await dmResponder({evento:d.evento,canal,instancia:escopo.instancia,remetenteHash:d.remetente_hash,codigoRetorno:prova},{signal})
        // Resultado incerto não reemite a mesma prova; novo pedido parte do painel.
        return confirmado===true?res(204,resposta):retry()
      }
      if (d.tipo === 'recibo') {
        await chamar('central_registrar_recibo', { p_externo: d.externo, p_evento: d.evento, p_destino: d.destino, p_tipo: d.estado, p_em: d.em })
        return res(204, resposta)
      }
      if (motor) {
        const r = await motor({entrada:d,canal,chamar,signal})
        if (!r) return res(204,resposta)
        if (!await r.validar() || !await r.marco('resposta_gerada') ||
            !await r.marco('envio_solicitado') || !await r.validar()) return res(204,resposta)
        signal.throwIfAborted()
        const enviado=await enviar({interacao:r.interacao,canal,instancia:escopo.instancia,grupo:escopo.grupo,texto:r.texto},{signal})
        if (enviado?.rejeitado===true && enviado.id==null) {
          await r.marco('falha_envio')
          return retry()
        }
        if (!confere(ID,enviado?.id) || !await r.marco('envio_aceito',enviado.id)) return retry()
        await r.confirmarMemoria()
        return res(204,resposta)
      }
      const interacao = await chamar('central_reservar_interacao', { p_evento: d.evento, p_ator: d.ator, p_ferramenta: d.ferramenta })
      if (interacao === null) return res(204, resposta) // Denied, over quota or duplicate: no observable distinction.
      if (typeof interacao !== 'string' || !UUID.test(interacao)) return retry()
      const alvo = { p_interacao: interacao }
      const valida = async () => await chamar('central_revalidar_interacao', alvo) === true
      const marco = async (p_fase, p_externo = null) => await chamar('central_marco_interacao', { ...alvo, p_fase, p_externo }) === true

      if (!await valida() || !await marco('processada')) return res(204, resposta)
      let texto
      try {
        signal.throwIfAborted()
        // Implementação real do catálogo é uma dependência futura e deve selecionar
        // acesso via identidade da interação, não via empresa/usuário do payload.
        texto = await consultar({ interacao, canal, ferramenta: d.ferramenta, pergunta: d.pergunta }, { signal })
        if (typeof texto !== 'string' || !texto.trim() || texto.length > 4000) throw new Error()
      } catch {
        await marco('falha_processamento').catch(() => false)
        return retry()
      }
      if (!await marco('consulta_executada') || !await marco('resposta_gerada')) return res(204, resposta)
      if (!await valida() || !await marco('envio_solicitado') || !await valida()) return res(204, resposta)

      try {
        // Sem nova tentativa em aplicação: não é possível distinguir timeout
        // após aceitação do provedor de uma não entrega. A reserva evita duplicação.
        signal.throwIfAborted()
        const enviado = await enviar({ interacao, canal, instancia: escopo.instancia, grupo: escopo.grupo, texto }, { signal })
        if (enviado?.rejeitado === true && enviado.id == null) {
          await marco('falha_envio')
          return retry()
        }
        if (!confere(ID, enviado?.id) || !await marco('envio_aceito', enviado.id)) return retry()
      } catch {
        // Timeout, perda de resposta ou falha ao persistir o ID são inconclusivos.
        return retry()
      }
      return res(204, resposta)
    } catch { return retry() }
  })
  // Abort the socket if a stalled client stops sending body bytes. No callback data in logs.
  server.setTimeout(12_000)
  return server
}

// RPC adapter for an isolated PostgREST-compatible target. Use a publishable key, not service/admin credentials.
// On ambiguous response throw and do not retry inside this transport.
export function criarRpcCentral({ origem, chavePublica, fetcher = fetch }) {
  const url = new URL(origem)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new TypeError('Origem RPC inválida')
  if (typeof chavePublica !== 'string' || !chavePublica.startsWith('sb_publishable_')) throw new TypeError('Chave pública de API ausente')
  const permitidas = new Set(['central_reservar_interacao','central_revalidar_interacao','central_marco_interacao','central_registrar_recibo','central_abrir_turno','central_selar_leituras','central_revalidar_leitura','central_registrar_sinal','central_modelo_utilizado','central_reservar_modelo','central_dm_observar','central_modelo_transporte','central_dm_reservar_mensagem','central_dm_revalidar_mensagem','central_dm_resumo_mensagem','central_modelos_gratuitos','central_reservar_cota_gratuita','central_finalizar_cota_gratuita'])
  return async (nome, dados, { signal } = {}) => {
    if (!permitidas.has(nome)) throw new Error('Operação não permitida')
    const r = await fetcher(new URL(`/rest/v1/rpc/${nome}`, url), {
      method: 'POST', redirect: 'error', cache: 'no-store', headers: { 'Content-Type': 'application/json', apikey: chavePublica },
      body: JSON.stringify(dados), signal,
    })
    if (!r.ok) throw new Error('RPC indisponível')
    const data = await r.json()
    if (nome === 'central_modelos_gratuitos' ? !Array.isArray(data) : ['central_dm_resumo_mensagem','central_reservar_cota_gratuita'].includes(nome) ? data !== null && (typeof data !== 'object' || Array.isArray(data)) : nome === 'central_abrir_turno' ? data !== null && !(UUID.test(data?.interacao ?? '') && UUID.test(data?.org ?? '') && UUID.test(data?.empresa ?? '')) : ['central_reservar_interacao','central_dm_observar','central_dm_reservar_mensagem'].includes(nome) ? data !== null && (typeof data !== 'string' || !UUID.test(data)) : typeof data !== 'boolean')
      throw new Error('Resposta RPC inválida')
    return data
  }
}
