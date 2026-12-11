// Extract decisions, not mentions of a company elsewhere in the PDF.
// Compras.gov PDFs have a separate dated "Eventos do Item/Grupo" section.
export function decisoesComprasGov(textoBruto, validarCnpj) {
  let t = textoBruto.replace(/\s+/g, ' ').trim()
  // A dispensa eletrônica publica o mesmo quadro de decisões sob outro título oficial.
  const cabecalho = t.slice(0, 1800)
  const termo = /\bTERMO DE JULGAMENTO\b/i.test(t) && /\bUASG\s+\d{6}\b/i.test(t)
  const relatorio = /\bRELAT[ÓO]RIO DA DISPENSA\b/i.test(cabecalho) && /\bUASG\s+\d{6}\b/i.test(cabecalho)
  if (!termo && !relatorio) return []
  const SECOES = /\b(?:Eventos|Lances|Mensagens do chat|Recursos|Inten[çc][õo]es de recurso|Fornecedores|Propostas)\s+d[oe]\s+(Item|Grupo|Lote)\s+(G?\d{1,5})\b|\bMensagens do chat da compra\b/gi
  const uasg = /\bUASG\s+(\d{6})\b/i.exec(cabecalho)?.[1]
  const dispensa = /\bDISPENSA\s+(\d{1,6}\/\d{4})\b/i.exec(cabecalho)?.[1]
  if (uasg && dispensa && relatorio) {
    // O PDF repete a identidade da mesma compra antes de continuar a tabela (sem repetir "Eventos do Item N").
    // Só atravessa a quebra com a mesma UASG/dispensa e o cabeçalho da tabela de eventos, nunca uma compra distinta.
    const continuacao = new RegExp(String.raw`(?:\b\d{1,3}\s+de\s+\d{1,3}\s+\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2}\s+)?\bUASG\s+${uasg}\s+DISPENSA\s+${dispensa}\s+Data\s*/\s*Hora\s+Descri[çc][ãa]o\b`, 'gi')
    const titulos = [...t.matchAll(SECOES)]
    t = t.replace(continuacao, (_c, pos) => {
      const indice = titulos.findLastIndex(h => h.index < pos)
      const antes = titulos[indice], eventos = titulos[indice - 1]
      // Em algumas páginas o PDF exporta o chat do próprio item entre o título de eventos
      // e a tabela oficial. Retoma a tabela só com seção anterior e chat do mesmo item.
      if (!/^Mensagens do chat/i.test(antes?.[0] ?? '') || !/^Eventos/i.test(eventos?.[0] ?? '') ||
          antes[1]?.toLowerCase() !== eventos[1]?.toLowerCase() || antes[2]?.toLowerCase() !== eventos[2]?.toLowerCase()) return ' '
      return ` ${eventos[0]} `
    })
  }
  const secoes = [...t.matchAll(SECOES)]
  const vistos = new Set()
  const saida = []
  secoes.forEach((h, i) => {
    if (!/^Eventos/i.test(h[0])) return
    const tipo = /^item$/i.test(h[1]) && !/^g/i.test(h[2]) ? 'item' : 'grupo'
    const numero = Number(h[2].replace(/^g/i, ''))
    if (!numero) return
    const trecho = t.slice(h.index + h[0].length, secoes[i + 1]?.index ?? t.length)
      .split(/\b(?:Termo de Julgamento Comprasnet|UASG\s+\d{6}|PREG[ÃA]O\s+\d+\/\d{4})\b/i, 1)[0]
      const eventos = [...trecho.matchAll(/\b(\d{2}\/\d{2}\/\d{4})\s+(?:às\s+)?(\d{2}:\d{2}:\d{2})\s*(?:\|\s*)?(?:Descri[çc][ãa]o\s*)?\bFornecedor\s+((?:(?!,\s*CNPJ|\b\d{2}\/\d{2}\/\d{4}\b).){1,180}?),\s*CNPJ\s+(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})\s+(teve a proposta desclassificad[ao]|foi inabilitad[ao]|teve a proposta recusad[ao])(?=\s|[.,;:]|$)/gi)]
      for (const e of eventos) {
        const cnpj = e[4].replace(/\D/g, '')
        if (!validarCnpj(cnpj)) continue
        const fim = e.index + e[0].length
        const restante = trecho.slice(fim, fim + 800).split(/\b(?:Data\/Hora|Respons[áa]vel|Termo de Julgamento)\b|\b\d{2}\/\d{2}\/\d{4}\s+(?:às\s+)?\d{2}:\d{2}:\d{2}\b|---/i)[0]
        const motivo = /^(?:[\s.,;:-]*|\s*,?\s*melhor lance\s*:\s*R\$\s*[\d.,]+\s*[.,;]?\s*)Motivo\s*:\s*(.+)$/i.exec(restante)?.[1]
          ?.replace(/\s+\d{1,3}\s+de\s+\d{1,3}\s*$/, '').replace(/\.{2,}\s*$/, '.').trim().slice(0, 650) || null
        const situacao = /inabilit/i.test(e[5]) ? 'inabilitacao' : /recus/i.test(e[5]) ? 'recusa' : 'desclassificacao'
        const data = e[1] + ' ' + e[2]
        const chave = [tipo, numero, cnpj, situacao, data, motivo].join('|')
        if (vistos.has(chave)) continue
        vistos.add(chave)
        saida.push({ tipo, numero, cnpj, nome: e[3].trim(), situacao, motivo, data })
      }
  })
  return saida.slice(0, 4000)
}
