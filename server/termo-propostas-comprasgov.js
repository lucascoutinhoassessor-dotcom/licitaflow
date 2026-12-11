// Somente a tabela de propostas do termo; não confunde palavras do chat com a situação.
export function propostasNoTermoComprasGov(paginas, cnpjOk, idCompra) {
  const cab = paginas[0]?.slice(0, 18).map(i => i.str).join(' ') ?? ''
  const uasg = /\bUASG\s+(\d{6})\b/i.exec(cab)?.[1]
  const compra = /\b(PREGÃO(?: ELETRÔNICO)?|DISPENSA(?: ELETRÔNICA)?)\s+(\d{1,5})\/(\d{4})\b/i.exec(cab)
  if (!uasg || !compra || !/\bTERMO DE JULGAMENTO\b/i.test(cab)) return null
  const codigo = uasg + (/^preg/i.test(compra[1]) ? '05' : '06') + compra[2].padStart(5, '0') + compra[3]
  if (idCompra && codigo !== idCompra) throw Object.assign(new Error('O termo pertence a outra compra. Confira a UASG, a modalidade e o número.'), { status: 422 })
  let sec = null, atual = null, coluna = null, nomeAberto = false
  const secoes = new Map()
  for (const pagina of paginas) {
    for (const i of pagina) {
      const s = i.str, x = i.x
      const titulo = /^Propostas d[oe] (Item|Grupo|Lote)\s+(?:G\s*)?(\d+)$/i.exec(s)
      if (titulo && x < 50) {
        const tipo = /^item$/i.test(titulo[1]) ? 'item' : 'grupo'
        const numero = Number(titulo[2]), chave = tipo + numero
        if (!secoes.has(chave)) secoes.set(chave, { tipo, numero, fonte: 'termo-comprasgov', empresas: new Map() })
        sec = secoes.get(chave); atual = null; coluna = null; nomeAberto = false; continue
      }
      if (!sec) continue
      if (x < 50 && /^(?:Lances|Mensagens|Eventos)\b/i.test(s)) {
        sec = null; atual = null; continue
      }
      if (s === 'Situação' && x > 450) { coluna = x - 25; continue }
      const fornecedor = x < 50 && /^(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\s*[-–]\s*(.*)$/.exec(s)
      if (fornecedor) {
        const cnpj = fornecedor[1].replace(/\D/g, '')
        atual = coluna != null && cnpjOk(cnpj) ? { cnpj, nome: fornecedor[2] || null, situacao: 'participou', motivo: null, valor: null } : null
        if (atual && !sec.empresas.has(cnpj)) sec.empresas.set(cnpj, atual)
        else atual = null
        nomeAberto = true; continue
      }
      if (!atual) continue
      if (nomeAberto && x < 50) {
        if (/^(Benefício|Equidade|Programa|UF endereço|Fornecedor|Marca|Modelo|Valor|\d{2}\/\d{2}\/\d{4})/i.test(s)) nomeAberto = false
        else if (/^[A-ZÀ-Ü0-9&][A-ZÀ-Ü0-9&.,' /-]*$/.test(s)) atual.nome = [atual.nome,s].filter(Boolean).join(' ').slice(0,200)
      }
      if (coluna != null && x >= coluna) {
        if (/^desclassificad[ao]$/i.test(s)) atual.situacao = 'desclassificacao'
        else if (/^inabilitad[ao]$/i.test(s)) atual.situacao = 'inabilitacao'
        else if (/^(?:(?:proposta|fornecedor) )?(?:aceit[ao]|habilitad[ao]|classificad[ao])$/i.test(s) && atual.situacao === 'participou') atual.situacao = 'classificada'
      }
      const valor = x > 350 && x < 490 && /^R\$\s*([\d.]+,\d{2,4})\s+\((unitário|total)\)$/i.exec(s)
      if (valor) {
        const k = valor[2] === 'total' ? 'valorTotal' : 'valor'
        atual[k] ??= Number(valor[1].replaceAll('.', '').replace(',', '.'))
      }
    }
  }
  const itens = [...secoes.values()].filter(s => s.empresas.size).map(s => ({ ...s, empresas: [...s.empresas.values()] }))
  return itens.length ? itens : null
}
