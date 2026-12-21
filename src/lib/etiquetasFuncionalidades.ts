import type { Estados } from './modulos'

export type EtiquetaFuncionalidade = 'beta' | 'novo'
export const TEXTO_ETIQUETA = { beta: 'Beta', novo: 'Novo' } as const

export function etiquetaValida(valor: unknown): valor is EtiquetaFuncionalidade {
  return valor === 'beta' || valor === 'novo'
}

/** Rótulo editorial, nunca origem de permissão. Sem estado explícito/servidor confirmado, não mostra. */
export function etiquetaLiberada(mapa: unknown, estados: Estados, id: string | null | undefined) {
  if (!id || estados?.[id] !== 'liberado' || !mapa || typeof mapa !== 'object') return undefined
  const valor = (mapa as Record<string, unknown>)[id]
  return etiquetaValida(valor) ? valor : undefined
}
