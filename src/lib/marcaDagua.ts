// Marca secreta do LicitaForce: prova de que um site clonado veio daqui.
// Fica em três lugares, para sobreviver a quem limpar um deles:
//  1. No código publicado (window.__lf, string que a minificação mantém).
//  2. No HTML (comentário inserido no build, vite.config.ts).
//  3. Invisível no texto do rodapé da landing (caracteres de largura zero): quem copiar o texto leva a marca.
// Para conferir uma cópia: node scripts/verificar-copia.mjs <endereço ou arquivo>.
// NÃO troque o identificador: ele precisa ser o mesmo em todas as versões para valer como prova.

export const MARCA_ID = 'LF-00e1b8ca2d65'

const ZERO = '\u200B' // espaço de largura zero: bit 0
const UM = '\u200C' // não-junção de largura zero: bit 1
const BORDA = '\u2060' // junção de palavras: início e fim da marca

/** Codifica `texto` em caracteres invisíveis (8 bits por caractere ASCII). */
export function marcaInvisivel(texto = MARCA_ID): string {
  let bits = ''
  for (const c of texto) bits += c.charCodeAt(0).toString(2).padStart(8, '0')
  return BORDA + [...bits].map((b) => (b === '1' ? UM : ZERO)).join('') + BORDA
}

/** Lê as marcas invisíveis escondidas em `texto` (vazio quando não há). */
export function lerMarcasInvisiveis(texto: string): string[] {
  const achadas: string[] = []
  for (const m of texto.matchAll(/\u2060([\u200B\u200C]+)\u2060/g)) {
    const bits = [...m[1]].map((c) => (c === UM ? '1' : '0')).join('')
    let s = ''
    for (let i = 0; i + 8 <= bits.length; i += 8) s += String.fromCharCode(parseInt(bits.slice(i, i + 8), 2))
    achadas.push(s)
  }
  return achadas
}

/** Deixa a marca no código que roda no navegador. */
export function instalarMarca() {
  try { Object.defineProperty(window, '__lf', { value: MARCA_ID, enumerable: false }) } catch { /* já instalada */ }
}
