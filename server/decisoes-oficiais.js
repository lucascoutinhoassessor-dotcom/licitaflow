// Índice pequeno e opcional. O runtime não baixa nem segue URLs de registros.
const TIPOS = ['desclassificacao', 'inabilitacao', 'recusa']
const MAX_INDICE = 55_000
const resumo = (valor) => String(valor ?? '').replace(/\s+/g, ' ').trim()
const so = (valor) => resumo(valor).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function urlRelatorioOficial(valor) {
  try {
    const url = new URL(valor)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !/(^|\.)gov\.br$/i.test(url.hostname)) return null
    if (!/\.pdf(?:\/(?:@@display-file\/file|@@download\/file|view))?$/i.test(decodeURIComponent(url.pathname))) return null
    url.hash = ''
    return url.href
  } catch { return null }
}

function dataIso(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor ?? '')) return false
  const d = new Date(valor + 'T00:00:00Z')
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === valor
}

/** Só confia em eventos explícitos e datados, dentro da tabela de eventos do item/grupo. */
export function extrairDecisoesOficiais(texto, { idCompra, fonte, titulo, sha256 }) {
  const url = urlRelatorioOficial(fonte)
  if (!url || !/^\d{17}$/.test(idCompra) || !/^[a-f0-9]{64}$/.test(sha256 ?? '') || !resumo(titulo)) throw new Error('Confirme a identificação, a fonte oficial e o hash do relatório.')
  // O número do documento não basta: unidades distintas publicam o mesmo número de edital.
  const cabecalho = String(texto).slice(0, 2100)
  const uasg = /\bUASG\s+(\d{6})\b/i.exec(cabecalho)?.[1]
  const dadosCompra = /^\s*(DISPENSA(?: ELETR[ÔO]NICA)?|PREG[ÃA]O(?: ELETR[ÔO]NICO)?)\s+(?:N[º°O.]?\s*)?(\d{1,5})\s*\/\s*(\d{4})\b/mi.exec(cabecalho)
  if (!uasg || !dadosCompra || uasg + (so(dadosCompra[1]).startsWith('dispensa') ? '06' : '05') + dadosCompra[2].padStart(5, '0') + dadosCompra[3] !== idCompra) {
    throw new Error('O cabeçalho não identifica esta compra pela UASG, modalidade, número e ano.')
  }

  const saida = new Map()
  let blocoItem = null
  for (const [indicePagina, pagina] of String(texto).split('\f').slice(0, 100).entries()) {
    for (const bloco of pagina.split(/\r?\n[ \t]*\r?\n/)) {
      const linha = resumo(bloco)
      const evento = /^Eventos\s+d[oa]\s+(Item|Grupo|Lote)\s+(\d{1,4})\b/i.exec(linha)
      if (evento) {
        blocoItem = { tipo: so(evento[1]), numero: Number(evento[2]) }
        continue
      }
      if (/^(?:Eventos\s+da\s+Compra|Mensagens\s+do\s+chat|(?:Item|Grupo|Lote)\s+\d+\s*[-–:]|Propostas|Lances|Hist[oó]rico)\b/i.test(linha)) {
        blocoItem = null
        continue
      }
      if (!blocoItem || !blocoItem.numero) continue
      const datas = [...bloco.matchAll(/^[ \t]*(\d{2})\/(\d{2})\/(\d{4})\s+(?:às\s+)?(\d{2}:\d{2}:\d{2})\b/gmi)]
      if (datas.length !== 1) continue
      const [trecho, dia, mes, ano, hora] = datas[0]
      const data = ano + '-' + mes + '-' + dia
      if (!dataIso(data)) continue
      const descricao = resumo(bloco.replace(trecho, ' '))
      const fornecedor = /^Fornecedor\s+(.{2,150}?),\s*CNPJ\s+(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})[,\s]+(.+)$/i.exec(descricao)
      if (!fornecedor) continue
      const empresa = fornecedor[1]
      const cnpj = fornecedor[2].replace(/\D/g, '')
      const acao = so(fornecedor[3])
      const tipo = /^(?:teve (?:a|sua) proposta desclassificada|foi desclassificad[oa])\b/.test(acao) ? 'desclassificacao'
        : /^foi inabilitad[oa]\b/.test(acao) ? 'inabilitacao'
        : /^teve (?:a|sua) proposta recusada\b/.test(acao) ? 'recusa' : null
      if (!tipo) continue
      const motivo = /\bMotivo\s*:\s*(.+)/i.exec(fornecedor[3])?.[1].slice(0, 450) ?? null
      const { tipo: escopo, numero } = blocoItem
      const chave = [cnpj, idCompra, escopo, numero, tipo, data, hora].join(':')
      saida.set(chave, { cnpj, empresa, idCompra, escopo, numero, tipo, data, hora, motivo, documento: resumo(titulo).slice(0, 180), url, pagina: indicePagina + 1, sha256 })
    }
  }
  return [...saida.values()]
}

export function consultarDecisoesOficiais(raw, { cnpj, de, ate }) {
  const resposta = (estado, ocorrencias = []) => ({ estado, ocorrencias })
  if (!raw) return resposta('desativado')
  if (!dataIso(de) || !dataIso(ate) || de > ate) return resposta('sem_periodo')
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_INDICE) return resposta('indisponivel')
  try {
    const registros = JSON.parse(raw)
    if (!Array.isArray(registros) || registros.length > 300) return resposta('indisponivel')
    const ocorrencias = []
    for (const r of registros) {
      if (r?.cnpj !== cnpj || !dataIso(r.data) || r.data < de || r.data > ate || !TIPOS.includes(r.tipo) || !/^\d{17}$/.test(r.idCompra ?? '')
          || !['item', 'grupo', 'lote'].includes(r.escopo) || !Number.isInteger(r.numero) || r.numero < 1 || r.numero > 9999
          || !Number.isInteger(r.pagina) || r.pagina < 1 || r.pagina > 100 || !/^[a-f0-9]{64}$/.test(r.sha256 ?? '')) continue
      const fonte = urlRelatorioOficial(r.url)
      if (!fonte || !resumo(r.documento)) continue
      const rotulo = { item: 'Item', grupo: 'Grupo', lote: 'Lote' }[r.escopo]
      ocorrencias.push({
        tipo: r.tipo, cnpj, empresa: resumo(r.empresa).slice(0, 150) || null, idCompra: r.idCompra,
        itens: rotulo + ' ' + r.numero, numeroItem: r.escopo === 'item' ? r.numero : null, numeroItemPortal: r.escopo === 'item',
        data: r.data.split('-').reverse().join('/') + (/^\d{2}:\d{2}:\d{2}$/.test(r.hora) ? ' ' + r.hora : ''),
        motivo: resumo(r.motivo).slice(0, 450), documento: resumo(r.documento).slice(0, 180), url: fonte + '#page=' + r.pagina,
      })
    }
    return resposta('consultado', ocorrencias)
  } catch { return resposta('indisponivel') }
}
