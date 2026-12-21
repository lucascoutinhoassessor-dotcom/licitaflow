import { setTimeout as esperar } from 'node:timers/promises'
import { writeFileSync } from 'node:fs'
import { portalDe, tempo } from '../server/turso-regras.js'

const inicio = '2026-12-20T03:00:00.000Z'
const fim = '2027-01-04T03:00:00.000Z'
const em = new Date().toISOString()
const rel = { em, inicio, fim, consultas: [], recortes: [], casos: {} }
const parados = new Set()
async function obter(url) {
  const host = new URL(url).host
  if (parados.has(host)) return null
  const chamada = { url }
  rel.consultas.push(chamada)
  await esperar(3500)
  try {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(25000) })
    chamada.status = r.status
    if (r.status === 429) parados.add(host)
    if (r.status === 204) return []
    return r.ok ? await r.json() : null
  } catch (e) {
    chamada.erro = e.cause?.code ?? e.name
    return null
  }
}

const base = 'https://pncp.gov.br/api/pncp/v1/orgaos'
const contrato = await obter(base+'/00531640000128/contratos/2023/92')
if (contrato) rel.casos.stf = {
  controle: contrato.numeroControlePNCP, compra: contrato.numeroControlePncpCompra,
  numero: contrato.numeroContratoEmpenho, objeto: contrato.objetoContrato,
  assinatura: contrato.dataAssinatura, fim: contrato.dataVigenciaFim, fonte: contrato.usuarioNome,
}
const caturai = await obter(base+'/04815319000126/compras/2026/14/itens?pagina=1&tamanhoPagina=25')
if (Array.isArray(caturai)) rel.casos.caturai = caturai.map(i => ({ item:i.numeroItem, tipo:i.materialOuServico, descricao:i.descricao }))
const rotas = [[6,'AC'], [8,'AC'], [4,'AC'], [12,'AC'], [6,null], [8,null], [4,null], [12,null]]
for (const [modalidade, uf] of rotas) {
  const mapa = new Map()
  let paginasLidas = 0
  let totalAPI = null
  let paginasAPI = null
  let duplicados = 0
  const limite = uf ? 4 : 1
  for (let pagina=1; pagina<=limite; pagina++) {
    const params = new URLSearchParams({ dataFinal:'20270103', codigoModalidadeContratacao:String(modalidade), pagina:String(pagina), tamanhoPagina:'50' })
    if (uf) params.set('uf',uf)
    const resposta = await obter('https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?'+params)
    if (!resposta) break
    const dados = resposta.data ?? resposta
    if (!Array.isArray(dados)) break
    paginasLidas++
    if (pagina===1) {
      totalAPI = resposta.totalRegistros ?? dados.length
      paginasAPI = resposta.totalPaginas ?? (dados.length ? 1 : 0)
    }
    for (const c of dados) {
      if (!c.numeroControlePNCP) continue
      if (mapa.has(c.numeroControlePNCP)) duplicados++
      mapa.set(c.numeroControlePNCP, {
        id:c.numeroControlePNCP, porto:portalDe(c), origem:c.linkSistemaOrigem, publicador:c.usuarioNome,
        uf:c.unidadeOrgao?.ufSigla, unidade:c.unidadeOrgao?.codigoUnidade, esfera:c.orgaoEntidade?.esferaId,
        situacao:c.situacaoCompraId, abertura:tempo(c.dataAberturaProposta), prazo:tempo(c.dataEncerramentoProposta),
      })
    }
    if (pagina>=paginasAPI) break
  }
  const itens=[...mapa.values()]
  const naJanela=(d)=>d && d>=inicio && d<fim
  rel.recortes.push({ uf, modalidade, totalAPI, paginasAPI, paginasLidas, duplicados,
    completo:paginasAPI!==null && paginasLidas>=paginasAPI && itens.length===totalAPI,
    prazo:itens.filter(i=>naJanela(i.prazo)&&i.situacao===1).length,
    abertura:itens.filter(i=>naJanela(i.abertura)&&i.situacao===1).length, itens })
}
writeFileSync(process.argv[2] ?? '../evidencias-auditoria/portais-oficiais.json',JSON.stringify(rel,null,2))
console.log(rel.recortes.map(({itens,...r})=>({...r,comprasnet:itens.filter(i=>i.porto==='comprasnet').length})))
