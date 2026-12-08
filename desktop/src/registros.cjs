const fs = require('node:fs')
const path = require('node:path')

// A identidade é fixada quando o evento acontece, nunca quando a conexão volta.
function criarFilaRegistros(arquivo) {
  let linhas = []
  try { const v = JSON.parse(fs.readFileSync(arquivo, 'utf8')); if (Array.isArray(v)) linhas = v } catch { /* primeira execução */ }
  const persistir = () => {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true })
    fs.writeFileSync(arquivo + '.tmp', JSON.stringify(linhas))
    fs.renameSync(arquivo + '.tmp', arquivo)
  }
  return {
    adicionar(registro, conta) {
      if (!conta?.org_id || !conta?.user_id) return false
      linhas.push({ ...registro, org_id: conta.org_id, user_id: conta.user_id, computador_id: conta.computador_id ?? null })
      persistir()
      return true
    },
    lote(conta, limite = 200) { return linhas.filter((r) => r.org_id === conta?.org_id && r.user_id === conta?.user_id).slice(0, limite) },
    confirmar(lote) {
      const ids = new Set(lote.map((r) => `${r.org_id}:${r.user_id}:${r.impressao}`))
      linhas = linhas.filter((r) => !ids.has(`${r.org_id}:${r.user_id}:${r.impressao}`))
      persistir()
    },
    tamanho(conta) { return linhas.filter((r) => r.org_id === conta?.org_id && r.user_id === conta?.user_id).length },
  }
}
module.exports = { criarFilaRegistros }
