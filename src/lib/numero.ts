/**
 * Número digitado no formato brasileiro ou já gravado → número.
 * "1.234,56" → 1234.56 · "1234,56" → 1234.56 · "1234.56" → 1234.56 · "1.500" → 1500 · "R$ 2.000" → 2000.
 * Vazio → null; texto que não é número → NaN (quem chama decide o que fazer).
 */
export function lerNumeroBR(texto: string | null | undefined): number | null {
  let t = (texto ?? '').replace(/R\$|\s/g, '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if ((t.match(/\./g) ?? []).length > 1 || /^-?\d{1,3}\.\d{3}$/.test(t)) t = t.replace(/\./g, '')
  return /^-?\d*\.?\d+$/.test(t) ? Number(t) : NaN
}
