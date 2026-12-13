const termoDeDecisao = /\b(?:desclassific|inabilit)[a-z]*\b/

export function indiciosNaPagina(texto: string, cnpj: string) {
  const alvo = cnpj.replace(/\D/g, '')
  // Reconheça apenas o CNPJ exato, sem trocar O por 0 ou procurar pelo nome.
  // Não junte dígitos dispersos de itens/valores da página.
  const temCnpj = alvo.length === 14 && [...texto.matchAll(/(?<!\d)\d{2}\s*\.?\s*\d{3}\s*\.?\s*\d{3}\s*\/?\s*\d{4}\s*-?\s*\d{2}(?!\d)/g)]
    .some(([valor]) => valor.replace(/\D/g, '') === alvo)
  const textoNormalizado = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/-\s*\r?\n\s*/g, '')
  return { temCnpj, temTermo: termoDeDecisao.test(textoNormalizado) }
}
