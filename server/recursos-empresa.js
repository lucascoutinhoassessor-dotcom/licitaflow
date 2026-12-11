// Os novos recursos só funcionam na organização selecionada e com liberação efetiva pelo Master.
const RECURSOS = new Set([
  'recurso-analise-participacoes-empresa',
  'recurso-analise-detalhes-empresa',
])

export async function estadosEmpresa({ base, anon, token, org, fetcher = fetch }) {
  if (!base || !anon || typeof token !== 'string' || !/^Bearer \S+$/i.test(token)
    || typeof org !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(org)) return null
  try {
    const r = await fetcher(`${base}/rest/v1/rpc/modulos_da_org`, {
      method: 'POST', body: JSON.stringify({p_org:org}),
      headers:{apikey:anon, Authorization:token, 'Content-Type':'application/json'}, signal:AbortSignal.timeout(2500),
    })
    if (!r.ok) return null
    const estados = await r.json()
    return estados && typeof estados==='object' && !Array.isArray(estados) && estados['analise-empresas']==='liberado' ? estados : null
  } catch { return null }
}
export function recursoEmpresaNosEstados(estados, recurso) {
  if(!RECURSOS.has(recurso)||!estados) return false
  if(recurso==='recurso-analise-detalhes-empresa'&&!Object.hasOwn(estados,recurso))return true
  return estados[recurso]==='liberado'
}
export async function recursoEmpresaLiberado({ recurso, ...ctx }) {
  return RECURSOS.has(recurso) && recursoEmpresaNosEstados(await estadosEmpresa(ctx),recurso)
}
export const TODAS_MODALIDADES_EMPRESA=Array.from({length:13},(_,i)=>i+1)
export function modalidadesEmpresaLiberadas(estados) {
  if(!estados || estados['analise-empresas']!=='liberado')return []
  if(!Object.keys(estados).some(k=>k.startsWith('modalidade-')))return [...TODAS_MODALIDADES_EMPRESA]
  return TODAS_MODALIDADES_EMPRESA.filter(id=>estados[`modalidade-${id}`]==='liberado')
}
