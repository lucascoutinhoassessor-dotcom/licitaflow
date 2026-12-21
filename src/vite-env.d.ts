/// <reference types="vite/client" />

/** Datas das bases que acompanham o build (ver basesEstaticas em vite.config.ts). */
declare const __BASES_ESTATICAS__: {
  mercado: { ate: string; meses: string[]; totais?: {mes:string; dias:number; resultados:number}[] } | null
  pca: { coletado_em: string | null; planos: number; itens: number; anuais?: {ano:string; itens:number|null; planos:number|null}[] } | null
  empresas: { de: string; ate: string; meses: number } | null
}
