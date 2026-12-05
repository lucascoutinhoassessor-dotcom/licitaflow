// Som do aviso: o mesmo do site. Se o master enviou um áudio em /master/som-aviso (bucket público "site",
// caminho sons/aviso), o programa usa ele; sem áudio lá, fica o som padrão que vem no programa
// (ui/sons/aviso.mp3, a vinheta "licitaforce!"). Guarda uma cópia no computador para tocar sem internet.
const fs = require('node:fs')
const path = require('node:path')

const LIMITE_BYTES = 1024 * 1024

function criarSom({ supabaseUrl, pasta, aoMudar, buscar = globalThis.fetch }) {
  const arq = path.join(pasta, 'som-aviso.json')
  let atual = null // data: URL do áudio do master, ou null = som padrão
  try { atual = JSON.parse(fs.readFileSync(arq, 'utf8')).url ?? null } catch { /* sem cópia */ }

  function guardar(url) {
    if (url === atual) return
    atual = url
    try { fs.mkdirSync(pasta, { recursive: true }); fs.writeFileSync(arq, JSON.stringify({ url })) } catch { /* sem disco */ }
    aoMudar?.(atual)
  }

  async function atualizar() {
    if (!supabaseUrl) return atual
    try {
      const r = await buscar(`${supabaseUrl}/storage/v1/object/public/site/sons/aviso?v=${Math.floor(Date.now() / 300_000)}`, { cache: 'no-cache' })
      const tipo = (r.headers.get('content-type') ?? '').split(';')[0].trim()
      if (r.ok && tipo.startsWith('audio/')) {
        const dados = Buffer.from(await r.arrayBuffer())
        if (dados.length > 0 && dados.length <= LIMITE_BYTES) guardar(`data:${tipo};base64,${dados.toString('base64')}`)
      } else if (r.status === 400 || r.status === 404) {
        guardar(null) // o master tirou o áudio: volta ao padrão
      }
    } catch { /* sem internet: fica com a cópia guardada */ }
    return atual
  }

  return { get atual() { return atual }, atualizar }
}

module.exports = { criarSom }
