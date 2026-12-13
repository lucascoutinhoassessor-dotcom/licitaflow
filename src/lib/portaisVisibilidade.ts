import type { EstadoModulo, Estados } from './modulos'
import { PORTAIS, portalCompra } from './portais'
import type { CompraPNCP } from './pncp'

export const CATALOGO_PORTAIS = PORTAIS.map(([codigo, rotulo]) => ({id: `portal-oportunidades-${codigo}`, codigo, rotulo}))
export function padraoPortalPorId(id: string): EstadoModulo | undefined {
  const p = CATALOGO_PORTAIS.find(v => v.id === id)
  return p ? p.codigo === 'caixa' ? 'oculto' : 'liberado' : undefined
}
export function estadoPortal(estados: Estados, codigo: string): EstadoModulo {
  if (estados === null) return 'oculto'
  const id = `portal-oportunidades-${codigo}`, estado = estados?.[id] ?? padraoPortalPorId(id)
  return estado === 'liberado' || estado === 'em_breve' ? estado : 'oculto'
}
export function portaisLiberados(estados: Estados): string[] {
  return CATALOGO_PORTAIS.filter(p => estadoPortal(estados, p.codigo) === 'liberado').map(p => p.codigo)
}
export function compraEmPortalLiberado(compra: CompraPNCP, estados: Estados) {
  if (estados == null) return false
  const caixa = compra.orgaoEntidade?.cnpj?.replace(/\D/g, '')?.slice(0,8) === '00360305'
  return (!caixa || estadoPortal(estados, 'caixa') === 'liberado') && estadoPortal(estados, portalCompra(compra)[0]) === 'liberado'
}
