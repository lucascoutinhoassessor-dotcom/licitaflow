// Histórico de vitórias de cada empresa (jan/2024 em diante), montado pela carga diária da Análise de mercado
// (scripts/mercado_api.py → publicar_empresas). Um arquivo por mês e parte (primeiro hex do sha256 do CNPJ); a consulta lê
// só a parte do CNPJ em cada mês do período, sem chamar a API do governo.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

export const PASTA_EMPRESAS = join(process.cwd(), 'server', 'dados-empresas-mercado')
const DATA = /^\d{4}-\d{2}-\d{2}$/
const MES = /^\d{4}-\d{2}$/
const partes = new Map()
let listaMeses = null

/** Códigos de modalidade do PNCP (os mesmos que o Master libera por organização). */
const MODALIDADE_ID = {
  leilaoeletronico: 1, dialogocompetitivo: 2, concurso: 3, concorrenciaeletronica: 4, concorrenciapresencial: 5,
  pregaoeletronico: 6, pregaopresencial: 7, dispensa: 8, dispensadelicitacao: 8, inexigibilidade: 9,
  manifestacaodeinteresse: 10, prequalificacao: 11, credenciamento: 12, leilaopresencial: 13,
}
export function idModalidade(nome) {
  const k = String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/internacional/g, '').replace(/[^a-z]/g, '')
  return MODALIDADE_ID[k] ?? null
}

export function mesesEmpresas(pasta = PASTA_EMPRESAS) {
  if (pasta === PASTA_EMPRESAS && listaMeses) return listaMeses
  let r = []
  try { r = readdirSync(pasta).filter(m => MES.test(m)).sort() } catch { /* sem publicação */ }
  if (pasta === PASTA_EMPRESAS) listaMeses = r
  return r
}

export const parteDoCnpj = (cnpj) => createHash('sha256').update(cnpj).digest('hex')[0]

function lerParte(mes, parte, pasta) {
  const chave = `${pasta}|${mes}|${parte}`
  if (partes.has(chave)) return partes.get(chave)
  let j = null
  try { j = JSON.parse(gunzipSync(readFileSync(join(pasta, mes, `${parte}.json.gz`))).toString('utf8')) } catch { /* mês sem esta parte */ }
  const r = j?.versao === 1 && j.mes === mes && Array.isArray(j.orgaos) && Array.isArray(j.modalidades) && j.empresas && typeof j.empresas === 'object' ? j : null
  if (partes.size > 400) partes.delete(partes.keys().next().value)
  partes.set(chave, r)
  return r
}

/**
 * Resumo das vitórias da empresa no período: itens, valor, compras e órgãos distintos, por mês, por UF, por órgão e por
 * modalidade. `liberadas` (códigos 1–13) restringe às modalidades da organização; null = todas. Compras acima de R$ 1 bi
 * (valor null no arquivo) contam nos itens, mas não no valor.
 */
export function resumirEmpresa({ cnpj, de, ate, liberadas = null }, pasta = PASTA_EMPRESAS) {
  if (!/^\d{14}$/.test(cnpj) || !DATA.test(de) || !DATA.test(ate) || ate < de) throw Object.assign(new Error('Consulta inválida.'), { status: 400 })
  const todos = mesesEmpresas(pasta)
  if (!todos.length) return null
  const cobertura = { de: `${todos[0]}-01`, ate: `${todos.at(-1)}-31` }
  const permitidas = liberadas ? new Set(liberadas) : null
  const parte = parteDoCnpj(cnpj)
  let nome = null, porte = null, itens = 0, valor = 0
  const compras = new Set(), porMes = new Map(), porUf = new Map(), porOrgao = new Map(), porModalidade = new Map()
  const descartadas = { compras: 0, itens: 0 }
  let foraDoEscopo = 0
  const somar = (mapa, k, n, v) => { const x = mapa.get(k) ?? { itens: 0, valor: 0, compras: new Set() }; x.itens += n; x.valor += v; mapa.set(k, x); return x }
  for (const mes of todos) {
    if (mes < de.slice(0, 7) || mes > ate.slice(0, 7)) continue
    const p = lerParte(mes, parte, pasta)
    const e = p?.empresas?.[cnpj]
    if (!e || !Array.isArray(e.c)) continue
    nome = e.n || nome; porte = e.p || porte
    for (const c of e.c) {
      if (!Array.isArray(c) || c.length !== 7) continue
      const [d, oi, uf, mi, n, v, controle] = c
      const dia = `${mes}-${String(d).padStart(2, '0')}`
      if (dia < de || dia > ate) continue
      const modalidade = p.modalidades[mi] ?? ''
      if (permitidas && !permitidas.has(idModalidade(modalidade))) { foraDoEscopo += 1; continue }
      const qtd = Number(n) || 0, val = typeof v === 'number' && Number.isFinite(v) ? v : 0
      if (v === null) { descartadas.compras += 1; descartadas.itens += qtd }
      itens += qtd; valor += val; compras.add(controle)
      const orgao = p.orgaos[oi] ?? ''
      somar(porMes, mes, qtd, val).compras.add(controle)
      somar(porUf, uf, qtd, val).compras.add(controle)
      somar(porOrgao, orgao, qtd, val).compras.add(controle)
      somar(porModalidade, modalidade || 'Não identificada', qtd, val).compras.add(controle)
    }
  }
  const lista = (mapa, chave) => [...mapa].map(([k, x]) => ({ [chave]: k, itens: x.itens, valor: x.valor, compras: x.compras.size }))
  return {
    cnpj, de, ate, cobertura, nome, porte, itens, valor, compras: compras.size, orgaos: porOrgao.size,
    porMes: lista(porMes, 'mes').sort((a, b) => a.mes.localeCompare(b.mes)),
    porUf: lista(porUf, 'uf').sort((a, b) => b.valor - a.valor || b.itens - a.itens),
    principaisOrgaos: lista(porOrgao, 'cnpj').sort((a, b) => b.valor - a.valor || b.itens - a.itens).slice(0, 20),
    modalidades: lista(porModalidade, 'modalidade').sort((a, b) => b.valor - a.valor || b.itens - a.itens),
    descartadas, foraDoEscopo,
  }
}
