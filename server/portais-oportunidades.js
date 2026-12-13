import { emCache } from './protecao.js'
import { IDS_PORTAIS } from './turso-regras.js'

export function filtrarPortaisDaBusca(filtros, estados) {
  const liberados = IDS_PORTAIS.filter(id => (estados[`portal-oportunidades-${id}`] ?? (id === 'caixa' ? 'oculto' : 'liberado')) === 'liberado')
  const pedidos = Array.isArray(filtros.portais) && filtros.portais.length ? filtros.portais : liberados
  return { ...filtros, portais: [...new Set(pedidos.filter(id => liberados.includes(id)))], excluirOrgaoCaixa: !liberados.includes('caixa') }
}
export async function portaisDaOrganizacao({base, anon, token, org, fetcher}) {
  if (org != null && (typeof org !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(org))) {
    throw Object.assign(new Error('Organização inválida.'), {status:400})
  }
  return emCache('portais-oportunidades-org', JSON.stringify([base,token,org]), 15_000, async () => {
    const res = await fetcher(`${base}/rest/v1/rpc/modulos_da_org`, {
      method:'POST', headers:{apikey:anon,Authorization:token,'Content-Type':'application/json'},
      body:JSON.stringify({p_org:org??null}), signal:AbortSignal.timeout(3500),
    }).catch(() => null)
    if ([400,401,403].includes(res?.status)) throw Object.assign(new Error('Não foi possível confirmar o acesso à organização.'), {status:403})
    const dados = res?.ok ? await res.json().catch(()=>null) : null
    if (!dados || Array.isArray(dados) || typeof dados !== 'object') throw Object.assign(new Error('Não foi possível verificar os portais liberados. Tente novamente.'), {status:503,codigo:'portais_indisponiveis'})
    return dados
  }, 500)
}
