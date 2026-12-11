// Vigia dos itens monitorados: para cada item que o cliente marcou no LicitaForce (pav_sessoes.itens_monitorados),
// lê no Compras.gov.br, com a sessão logada do próprio usuário, as propostas do item (classificação e situação de
// cada empresa) e as intenções de recurso. Mudança na posição ou na situação da empresa do cliente, novo primeiro
// colocado e nova intenção de recurso viram aviso. O token nunca sai da página: só o corpo das respostas volta.
const crypto = require('node:crypto')
const { limpar } = require('./conectores/comum.cjs')

const HOST_PORTAL = /^https:\/\/[a-z0-9.-]+\.(serpro\.gov\.br|compras\.gov\.br|comprasnet\.gov\.br)$/
const URL_ITEM = /^https:\/\/[a-z0-9.-]+\.(serpro\.gov\.br|compras\.gov\.br|comprasnet\.gov\.br)\/comprasnet-fase-externa\/api\/v1\/compras\/(\d{17})\/itens\/(\d{1,5})\/(propostas|intencoes-recurso)$/
const MIN = 60_000
/** Itens mudam mais que o quadro (julgamento, recursos): no máximo uma leitura a cada 5 minutos por compra. */
const INTERVALO_MIN = 5 * MIN
const MAX_ITENS = 20
// Códigos de situação da proposta no portal (os mesmos de server/atas.js, SITUACAO_PORTAL).
const DESCLASSIFICADA = new Set([1, 2, 9])
const INABILITADA = 5
const ADJUDICADA = 6

/** Itens válidos escolhidos pelo cliente (sem repetidos, no máximo 20). */
function itensValidos(lista) {
  return [...new Set((Array.isArray(lista) ? lista : []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 100000))].sort((a, b) => a - b).slice(0, MAX_ITENS)
}

function itensDevidos(anterior, agora = new Date()) {
  return !anterior?.itensLidoEm || agora.getTime() - anterior.itensLidoEm >= INTERVALO_MIN
}

/** Dois endereços por item: propostas e intenções de recurso. */
function urlsItens(origem, chave, itens) {
  if (!HOST_PORTAL.test(String(origem)) || !/^\d{17}$/.test(String(chave ?? ''))) return []
  return itensValidos(itens).flatMap((n) => ['propostas', 'intencoes-recurso'].map((r) => `${origem}/comprasnet-fase-externa/api/v1/compras/${chave}/itens/${n}/${r}`))
}

/** Código executado DENTRO da página logada: pede as respostas com o token da própria página. */
function codigoLerItens(urls) {
  const lista = urls.filter((u) => URL_ITEM.test(u)).slice(0, MAX_ITENS * 2)
  if (!lista.length) throw new Error('Endereço do item inválido')
  return `(async () => {
    const t = sessionStorage.getItem('accessToken');
    if (!t) return [{ url: null, ok: false, status: 0, sessao: false }];
    const saida = [];
    for (const url of ${JSON.stringify(lista)}) {
      try {
        const r = await fetch(url, { headers: { Authorization: 'Bearer ' + t, Accept: 'application/json' }, cache: 'no-store' });
        const corpo = r.ok ? await r.text() : '';
        saida.push({ url, ok: r.ok, status: r.status, corpo: corpo.length > 1500000 ? '' : corpo });
      } catch (e) { saida.push({ url, ok: false, status: 0, erro: String((e && e.message) || e).slice(0, 200) }); }
    }
    return saida;
  })()`
}

const json = (corpo) => { try { return typeof corpo === 'string' ? JSON.parse(corpo) : corpo } catch { return undefined } }
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '')

/**
 * Resumo de um item a partir das respostas: posição e situação da empresa do cliente, primeiro colocado e
 * quantidade de intenções de recurso. `null` quando as propostas não vieram (não conta como leitura).
 * Recurso em formato desconhecido fica `null` e não gera aviso.
 */
function resumoItem(corpoPropostas, corpoRecursos, cnpjs = []) {
  const p = json(corpoPropostas)
  if (!p || !Array.isArray(p.propostasItem)) return null
  const meus = new Set(cnpjs.map(soDigitos).filter((c) => c.length === 14))
  const propostas = p.propostasItem.map((x) => ({
    c: soDigitos(x?.participante?.identificacao), nm: limpar(x?.participante?.nome, 120) || null,
    cl: Number.isInteger(x?.classificacao) ? x.classificacao : null, st: Number.isFinite(Number(x?.situacao)) ? Number(x.situacao) : null,
    mo: Object.keys(x ?? {}).filter((k) => /^(motivo|justificativa)/i.test(k) && typeof x[k] === 'string' && x[k].trim()).map((k) => limpar(x[k], 300))[0] ?? null,
  }))
  const minha = propostas.filter((x) => meus.has(x.c)).sort((a, b) => (a.cl ?? 1e9) - (b.cl ?? 1e9))[0] ?? null
  const lider = propostas.find((x) => x.cl === 1) ?? null
  const r = json(corpoRecursos)
  const listaRecursos = Array.isArray(r) ? r : r && typeof r === 'object' ? Object.values(r).find(Array.isArray) : null
  return {
    descricao: limpar(p.descricao, 120) || null,
    participantes: propostas.length,
    minha: minha ? { cl: minha.cl, st: minha.st, mo: minha.mo } : null,
    lider: lider ? { c: lider.c, nm: lider.nm, minha: meus.has(lider.c) } : null,
    recursos: listaRecursos ? listaRecursos.length : null,
  }
}

/** Respostas do portal → { numero: resumo } (só itens com as propostas lidas). */
function lerItens(respostas, cnpjs) {
  const porItem = {}
  for (const x of respostas ?? []) {
    const m = URL_ITEM.exec(String(x?.url ?? ''))
    if (!m) continue
    porItem[m[3]] ??= {}
    if (x.ok) porItem[m[3]][m[4]] = x.corpo
  }
  const saida = {}
  for (const [n, r] of Object.entries(porItem)) {
    const resumo = resumoItem(r.propostas, r['intencoes-recurso'], cnpjs)
    if (resumo) saida[n] = resumo
  }
  return saida
}

const situacaoTexto = (st) => (DESCLASSIFICADA.has(st) ? 'desclassificada' : st === INABILITADA ? 'inabilitada' : st === ADJUDICADA ? 'adjudicada' : null)
const impressao = (...partes) => crypto.createHash('sha1').update(partes.map((p) => String(p ?? '')).join('|')).digest('hex')

/**
 * Compara a leitura com a anterior e devolve os eventos (pav_eventos, tipo 'aviso', dados.fonte = 'item').
 * Primeira leitura de um item: só guarda a referência (sem evento). Cada mudança gera um evento com impressão
 * própria (a mesma mudança lida duas vezes não duplica).
 */
function eventosItens(atuais, anteriores = {}, { agora = new Date(), chave = '' } = {}) {
  const eventos = []
  const quando = agora.toISOString()
  const ev = (n, evento, texto, extra = {}) => eventos.push({
    tipo: 'aviso', item: String(n), autor: 'Itens monitorados', texto: limpar(texto, 4000), prazo: null, quando,
    cita_cliente: false, impressao: impressao('item', chave, n, evento, texto), dados: { fonte: 'item', evento, ...extra },
  })
  for (const [n, a] of Object.entries(atuais)) {
    const antes = anteriores[n]
    if (!antes) continue
    const rotulo = `Item ${n}${a.descricao ? ` (${a.descricao})` : ''}`
    const sitAntes = situacaoTexto(antes.minha?.st), sitAgora = situacaoTexto(a.minha?.st)
    if (a.minha && sitAgora && sitAgora !== sitAntes) {
      ev(n, sitAgora, `${rotulo}: a proposta da sua empresa foi ${sitAgora}.${a.minha.mo ? ` Motivo: ${a.minha.mo}` : ''}`, { nivel: 'alto' })
    } else if (a.minha?.cl && a.minha.cl !== antes.minha?.cl) {
      ev(n, 'posicao', `${rotulo}: sua empresa ${antes.minha?.cl ? `passou do ${antes.minha.cl}º para o ${a.minha.cl}º lugar` : `está em ${a.minha.cl}º lugar`}.`, { nivel: a.minha.cl === 1 || (antes.minha?.cl ?? 1e9) < a.minha.cl ? 'alto' : 'medio' })
    }
    if (a.lider && !a.lider.minha && a.lider.c && a.lider.c !== antes.lider?.c && antes.lider) {
      ev(n, 'lider', `${rotulo}: ${a.lider.nm ?? 'outra empresa'} passou a ser a primeira colocada.`, { nivel: 'medio' })
    }
    if (a.recursos != null && antes.recursos != null && a.recursos > antes.recursos) {
      const novos = a.recursos - antes.recursos
      ev(n, 'recurso', `${rotulo}: ${novos === 1 ? 'nova intenção de recurso registrada' : `${novos} novas intenções de recurso registradas`} (total ${a.recursos}).`, { nivel: 'alto' })
    }
  }
  return eventos
}

module.exports = { itensValidos, itensDevidos, urlsItens, codigoLerItens, resumoItem, lerItens, eventosItens, INTERVALO_MIN, MAX_ITENS }
