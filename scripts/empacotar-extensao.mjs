// Gera o ZIP no build. Chrome e Edge procuram o manifest.json na própria pasta selecionada ao instalar.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { zipSync } from 'fflate'

const arquivos = {}
for (const nome of readdirSync('extensao').sort()) {
  if (/\.test\.|\.md$/.test(nome)) continue
  arquivos[nome] = [new Uint8Array(readFileSync(`extensao/${nome}`)), { mtime: new Date(2026, 0, 1) }]
}
const zip = zipSync(arquivos, { level: 9 })
writeFileSync('public/licitaforce-extensao.zip', zip)
console.log(`public/licitaforce-extensao.zip: ${Object.keys(arquivos).length} arquivos, ${zip.length} bytes`)
