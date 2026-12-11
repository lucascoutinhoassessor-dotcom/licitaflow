/// <reference types="vite/client" />

/** Datas das bases que acompanham o build (ver basesEstaticas em vite.config.ts). */
declare const __BASES_ESTATICAS__: {
  mercado: { ate: string; meses: string[] } | null
  pca: { coletado_em: string | null; planos: number; itens: number } | null
  empresas: { de: string; ate: string; meses: number } | null
}
