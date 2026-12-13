import panorama from '@/data/mercado-panorama-historico.json'
import indicadores from '@/data/mercado-indicadores-historico.json'

/**
 * The pair is reconciled from both archive months in one pass, so its IDs are
 * comparable within the pair. The live collector's IDs belong to a different
 * snapshot. Never merge the two namespaces or sum the two published groups.
 */
export const MERCADO_HISTORICO_VERIFICADO = { panorama, indicadores }
export type FontePanoramaMercado = 'historico' | 'coleta'
type ParPanorama = {
  panorama: NonNullable<Parameters<typeof import('./mercadoPanorama').resumirPanoramaAmostra>[1]>
  indicadores: NonNullable<Parameters<typeof import('./mercadoPanoramaIndicadores').resumirIndicadoresPanorama>[1]>
}

export function selecionarPanoramaMercado(fonte: FontePanoramaMercado, coleta?: ParPanorama | null): ParPanorama | undefined {
  return fonte === 'historico' ? MERCADO_HISTORICO_VERIFICADO : (coleta ?? undefined)
}
