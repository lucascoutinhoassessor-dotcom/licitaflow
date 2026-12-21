import { CAMPOS_RESUMO, motivoResumo } from './turso.js'

const metadados=['atualizadoEm','cargaCompleta','pausadoAte']
const campos=[...CAMPOS_RESUMO,...metadados]
const limitePorCampo = (nome) => nome==='abremHoje' ? 5*60_000 : 30*60_000
const faltam = (dados) => CAMPOS_RESUMO.filter(nome => !Object.hasOwn(dados,nome))

/** Só números públicos. Nenhuma sessão, consulta de perfil ou termos entra neste cache. */
export function criarCacheResumoHoje({ capacidade=30, agoraMs=Date.now }={}) {
  const chaves=new Map()
  const emAndamento=new Map()
  function montar(data, e) {
    const dados={data}
    let menor=Infinity, cacheAtrasado=false, n=0
    const agora=agoraMs()
    for (const campo of campos) {
      const valor=e.campos.get(campo)
      if (!valor || agora-valor.em>=limitePorCampo(campo)) continue
      dados[campo]=valor.valor
      if (CAMPOS_RESUMO.includes(campo)) {
        n++
        menor=Math.min(menor,valor.em)
      }
      if (valor.em<e.em) cacheAtrasado=true
    }
    const indisponiveis=faltam(dados)
    if (indisponiveis.length) dados.indisponiveis=indisponiveis
    if (n) dados.consultadoEm=new Date(menor).toISOString()
    if (cacheAtrasado) dados.cacheAtrasado=true
    return dados
  }
  return async (base, data, recorte, ler) => {
    const chave=JSON.stringify([base,data,recorte.mods,recorte.portais,recorte.excluirOrgaoCaixa])
    const atual=chaves.get(chave)
    if (atual?.expira>agoraMs()) return montar(data,atual)
    if (emAndamento.has(chave)) return emAndamento.get(chave)
    const trabalho=(async()=>{
      let resultado
      try { resultado=await ler() } catch(e) { resultado={dados:{data},falhas:[{etapa:'painel',motivo:motivoResumo(e)}]} }
      const em=agoraMs()
      const medidos=new Map(atual?.campos??[])
      const novos=resultado?.dados?.data===data ? resultado.dados : {}
      const falhas=Array.isArray(resultado?.falhas)?resultado.falhas:[{etapa:'painel',motivo:'formato'}]
      for(const campo of campos) if(Object.hasOwn(novos,campo)) medidos.set(campo,{valor:novos[campo],em})
      const entrada={campos:medidos,em,expira:em+(faltam(novos).length||falhas.length?60_000:5*60_000)}
      chaves.delete(chave)
      chaves.set(chave,entrada)
      if(chaves.size>capacidade)chaves.delete(chaves.keys().next().value)
      const dados=montar(data,entrada)
      if (falhas.length) console.warn('[turso-resumo-hoje]', { etapas:falhas, indisponiveis:dados.indisponiveis?.length??0 })
      return dados
    })()
    emAndamento.set(chave,trabalho)
    try { return await trabalho } finally { emAndamento.delete(chave) }
  }
}
