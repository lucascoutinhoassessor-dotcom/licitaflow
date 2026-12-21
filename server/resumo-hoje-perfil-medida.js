/** Telemetria restrita ao perfil do painel. Não recebe consulta, identidade nem erros brutos no log. */
const inteiro = (v,max=Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v>=0 && v<=max ? v : undefined
const milissegundos = (v) => Number.isFinite(v) ? Math.max(0,Math.round(v)) : 0

export async function medirExecucaoPerfil(ler, comPrazo, orcamentoMs, {
  agora = () => performance.now(), aleatorio = Math.random,
  registrar = (evento) => console.info('[turso-resumo-hoje-perfil-medida]', evento),
} = {}) {
  const inicio=agora()
  let expirou=false
  const emitir=(estado,resultado)=>{
    const evento={estado,orcamentoMs:milissegundos(orcamentoMs),duracaoMs:milissegundos(agora()-inicio)}
    const lidas=inteiro(resultado?.linhasLidas)
    const http=inteiro(resultado?.http,599)
    if (lidas!==undefined) evento.linhasLidas=lidas
    if (http!==undefined&&http>=100) evento.http=http
    // A observabilidade nunca deve alterar disponibilidade ou o resultado do painel.
    try { registrar(evento) } catch {}
  }
  try {
    return await comPrazo(async()=>{
      const resultado=await ler()
      // "resposta_tardia" mede a resposta do pipeline, não o tempo de SQL no servidor.
      if (!resultado?.erro && (expirou||agora()-inicio>=orcamentoMs)) emitir('resposta_tardia',resultado)
      else if (!resultado?.erro && aleatorio()<0.01) emitir('amostra',resultado)
      return resultado
    },orcamentoMs)
  } catch(e) {
    if (e?.name==='TimeoutError'||e?.name==='AbortError') {
      expirou=true
      emitir('prazo')
    }
    throw e
  }
}
