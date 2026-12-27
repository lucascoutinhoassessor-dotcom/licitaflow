// Leitura de salas que respondem em HTML (BLL e BNC mandam { modal, html } com pedaços de página).
// Só usa tabelas com cabeçalho reconhecível: sem ele, um número solto poderia virar "melhor lance" por engano.
'use strict'

const ENTIDADES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', ordm: 'º', ordf: 'ª' }
const decodificar = (s) => String(s ?? '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&([a-z]+);/gi, (t, n) => ENTIDADES[n.toLowerCase()] ?? t)
const texto = (html) => decodificar(String(html ?? '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const COLUNAS = [
  ['numeroItem', /^(n[.ºo°]*\s*(do\s+)?)?(item|lote)$|^(numero|n[.ºo°]+)$/],
  ['meuLance', /^(meu|seu)\b.*(lance|valor|oferta)/],
  ['melhorLance', /(melhor|menor)\s+(lance|valor|oferta)|(lance|valor|oferta)\s+atual/],
  ['posicao', /posicao|colocacao|classificacao|ranking/],
  ['situacao', /situacao|fase|status|etapa/],
  ['mensagem', /^(mensagem|mensagens|texto)$/],
  ['dataHora', /^(data|hora|horario|data\s*\/?\s*(e\s+)?hora|enviad[oa]\s+em)$/],
  ['remetente', /^(autor|remetente|usuario|enviad[oa]\s+por|origem|de)$/],
  ['descricao', /descricao|objeto|titulo/],
]
const colunaDe = (t) => COLUNAS.find(([, re]) => re.test(semAcento(t).replace(/[:*]+$/, '').trim()))?.[0]
const DINHEIRO = new Set(['meuLance', 'melhorLance'])

/** Valor da célula: o texto, ou o campo de formulário que está nela. */
const celula = (html) => texto(html) || decodificar((html.match(/<input\b[^>]*\bvalue="([^"]*)"/i) ?? [])[1] ?? '')

/** Linhas das tabelas com item (e lance, posição ou situação) ou com mensagem, já com os nomes que o leitor entende. */
function lerTabelas(html) {
  const linhas = []
  for (const [, corpo] of String(html ?? '').matchAll(/<table\b[^>]*>((?:(?!<table\b)[\s\S])*?)<\/table>/gi)) {
    let colunas = null
    for (const [, linha] of corpo.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const celulas = [...linha.matchAll(/<t([hd])\b[^>]*>([\s\S]*?)<\/t\1>/gi)].map((m) => ({ cab: m[1].toLowerCase() === 'h', html: m[2] }))
      if (!celulas.length) continue
      if (!colunas) {
        const nomes = celulas.map((c) => colunaDe(texto(c.html)))
        const repetida = nomes.some((n, i) => n && nomes.indexOf(n) !== i)
        const util = nomes.includes('mensagem') || (nomes.includes('numeroItem') && ['melhorLance', 'meuLance', 'posicao', 'situacao'].some((n) => nomes.includes(n)))
        if (util && !repetida) colunas = nomes
        continue
      }
      if (celulas.length !== colunas.length) continue // linha de detalhe ou célula unida: a coluna não é confiável
      const o = {}
      colunas.forEach((n, i) => {
        if (!n) return
        let v = celula(celulas[i].html)
        if (DINHEIRO.has(n)) v = v.replace(/^R\$\s*/, '')
        if (n === 'posicao') v = v.replace(/\s*[ºo°ª]$/, '')
        if (n === 'numeroItem') v = v.replace(/^(item|lote)\s*/i, '').replace(/^0+(?=\d)/, '')
        if (v) o[n] = v
      })
      if (Object.keys(o).length) linhas.push(o)
    }
  }
  return linhas
}

/** Resposta { modal, html } da BLL/BNC, às vezes com o JSON dentro de um texto. null = não é desse tipo. */
function abrirEmbrulho(corpo) {
  let j = corpo
  try { for (let i = 0; i < 2 && typeof j === 'string'; i++) j = JSON.parse(j) } catch { return null }
  return j && typeof j === 'object' && typeof j.html === 'string' ? { modal: String(j.modal ?? ''), html: j.html } : null
}

module.exports = { lerTabelas, abrirEmbrulho, texto, decodificar }
