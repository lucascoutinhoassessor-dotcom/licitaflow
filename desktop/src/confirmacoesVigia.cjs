// O heartbeat de presença não comprova leitura do portal. Esta fila só aceita a data real do chat
// lido; falhas de rede mantêm a confirmação até o prazo, sem rejuvenescer a leitura no retry.
const VALIDADE_MS = 180_000
function criarConfirmacoesVigia({ agora = Date.now, monotono = () => performance.now(), validadeMs = VALIDADE_MS } = {}) {
  const fila = new Map()
  let geracao = 0, ocupada = false

  function viva(item) {
    const idade = agora() - item.lidaEm
    return idade >= 0 && idade < validadeMs && monotono() < item.venceEm
  }

  function marcar(id, lidaEm) {
    const idade = agora() - lidaEm
    if (!id || !Number.isFinite(lidaEm) || idade < 0 || idade >= validadeMs || fila.get(id)?.lidaEm >= lidaEm) return
    fila.set(id, { lidaEm, venceEm: monotono() + validadeMs - idade })
  }

  async function enviar({ vigente, permitido, gravar }) {
    if (ocupada || !vigente()) return 0
    const anterior = geracao
    const ativa = () => anterior === geracao && vigente()
    ocupada = true
    let confirmadas = 0
    try {
      // Snapshot para não transformar uma leitura que chegou durante este heartbeat em trabalho ilimitado.
      for (const [id, item] of [...fila]) {
        if (!ativa()) break
        if (fila.get(id) !== item) continue
        if (!viva(item)) { fila.delete(id); continue }
        if (!permitido(id)) continue
        // Rejeição/timeout não apaga o item; o próximo heartbeat pode tentar a mesma data.
        const gravou = await gravar(id, new Date(item.lidaEm).toISOString())
        if (!ativa()) break
        // Sucesso ou zero linhas é resposta terminal *para esta tentativa*; leitura mais nova fica na fila.
        if (fila.get(id) === item) fila.delete(id)
        if (gravou) confirmadas++
      }
      return confirmadas
    } finally { ocupada = false }
  }

  function limpar() { geracao++; fila.clear() }
  return { marcar, enviar, limpar }
}
module.exports = { criarConfirmacoesVigia }
