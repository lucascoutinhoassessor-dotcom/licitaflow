const MINUTO = 60_000
const COM_PROPOSTAS = 6 * 60 * MINUTO
const SEM_PROPOSTAS = 15 * MINUTO
const FALHA = MINUTO

/** Um único recheck por compra ao vencer a janela, sem gravar nem disparar coleta global. */
export function criarCacheAtasNaVisita(ler, agora = Date.now) {
  const cache = new Map()
  const emCurso = new Map()
  return async function naVisita(controle) {
    // Formatos com mais ou menos zeros apontam para a mesma compra oficial.
    const m = /^(\d{14})-1-0*(\d+)\/(\d{4})$/.exec(controle)
    if (!m || Number(m[2]) <= 0) throw Object.assign(new Error('Número de controle inválido.'), {status:400})
    const chave = `${m[1]}-1-${m[2]}/${m[3]}`
    let registro = cache.get(chave)
    if (!registro || registro.vence <= agora()) {
      let pendente = emCurso.get(chave)
      if (!pendente) {
        if (emCurso.size >= 40) throw Object.assign(new Error('Muitas compras estão sendo verificadas. Tente daqui a pouco.'), {status:503})
        pendente = Promise.resolve().then(async () => {
          let proximo
          try {
            const dados = await ler(chave)
            const encontrouMaisDeUm = dados.itens?.some(i => new Set((i.empresas ?? []).map(e=>e.cnpj).filter(Boolean)).size > 1)
            const encontrouDecisao = dados.decisoes?.length > 0
            const temporaria = dados.documentos?.some(d=>d.novaTentativa)
            const janela = temporaria ? FALHA : encontrouMaisDeUm || encontrouDecisao ? COM_PROPOSTAS : SEM_PROPOSTAS
            proximo = {dados,vence:agora()+janela,janela}
          } catch (erro) { proximo = {erro,vence:agora()+FALHA,janela:FALHA} }
          cache.delete(chave);cache.set(chave,proximo)
          if(cache.size>500)cache.delete(cache.keys().next().value)
          return proximo
        }).finally(()=>emCurso.delete(chave))
        emCurso.set(chave,pendente)
      }
      registro = await pendente
    }
    if(registro.erro)throw registro.erro
    return {dados:{...registro.dados,controle},segundos:Math.min(300,Math.max(0,Math.floor((registro.vence-agora())/1000)))}
  }
}
