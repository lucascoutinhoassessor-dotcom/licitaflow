// Confere se um site ou arquivo carrega a marca secreta do LicitaForce (src/lib/marcaDagua.ts).
// Uso: node scripts/verificar-copia.mjs https://site-suspeito.com.br   (ou um arquivo .html/.js salvo)
// Procura o identificador no HTML, nos scripts que o HTML carrega e as marcas invisíveis no texto.
import fs from 'node:fs'

const MARCA_ID = fs.readFileSync(new URL('../src/lib/marcaDagua.ts', import.meta.url), 'utf8').match(/MARCA_ID = '([^']+)'/)[1]

const lerMarcasInvisiveis = (texto) => [...texto.matchAll(/\u2060([\u200B\u200C]+)\u2060/g)].map((m) => {
  const bits = [...m[1]].map((c) => (c === '\u200C' ? '1' : '0')).join('')
  let s = ''
  for (let i = 0; i + 8 <= bits.length; i += 8) s += String.fromCharCode(parseInt(bits.slice(i, i + 8), 2))
  return s
})

const alvo = process.argv[2]
if (!alvo) { console.error('Uso: node scripts/verificar-copia.mjs <endereço ou arquivo>'); process.exit(2) }

const baixar = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); return r.ok ? r.text() : '' }
const ehUrl = /^https?:\/\//.test(alvo)
const html = ehUrl ? await baixar(alvo) : fs.readFileSync(alvo, 'utf8')
const fontes = [['página', html]]
if (ehUrl) {
  for (const [, src] of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    try { fontes.push([src, await baixar(new URL(src, alvo).href)]) } catch { /* script fora do ar */ }
  }
}

let achou = false
for (const [onde, texto] of fontes) {
  if (texto.includes(MARCA_ID)) { console.log(`✔ identificador ${MARCA_ID} encontrado em: ${onde}`); achou = true }
  if (lerMarcasInvisiveis(texto).includes(MARCA_ID)) { console.log(`✔ marca invisível encontrada em: ${onde}`); achou = true }
}
if (!achou) console.log('Nenhuma marca do LicitaForce encontrada. O rodapé com a marca invisível só aparece depois que a landing renderiza: copie o texto do rodapé do site suspeito para um arquivo e rode de novo nele.')
process.exit(achou ? 0 : 1)
