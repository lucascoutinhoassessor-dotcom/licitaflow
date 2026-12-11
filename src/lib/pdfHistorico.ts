import type { AnotacaoPdf } from './pdfLeitor'

export type AlteracaoPdf = { id: string; anotacao: AnotacaoPdf | null }
export interface PassoPdf { voltar: AlteracaoPdf[]; avancar: AlteracaoPdf[] }
export interface HistoricoPdf { anteriores: PassoPdf[]; proximos: PassoPdf[] }
export const historicoVazio = (): HistoricoPdf => ({ anteriores: [], proximos: [] })

export function registrarPasso(h: HistoricoPdf, passo: PassoPdf): HistoricoPdf {
 return { anteriores: [...h.anteriores.slice(-49), passo], proximos: [] }
}

export function moverHistorico(h: HistoricoPdf, direcao: 'desfazer' | 'refazer') {
 if(direcao==='desfazer'){
  const passo=h.anteriores.at(-1)
  return passo && { alteracoes: passo.voltar, historico: { anteriores:h.anteriores.slice(0,-1), proximos:[...h.proximos,passo] } }
 }
 const passo=h.proximos.at(-1)
 return passo && { alteracoes: passo.avancar, historico: { anteriores:[...h.anteriores,passo], proximos:h.proximos.slice(0,-1) } }
}

export function passoDeAnotacoes(ids: readonly AlteracaoPdf[], atuais: readonly AnotacaoPdf[]): PassoPdf {
 const porId=new Map(atuais.map(a=>[a.id,a]))
 return { voltar:ids.map(({id})=>({id,anotacao:porId.get(id)??null})), avancar:[...ids] }
}

export function enfileirarAlteracoes(fila: readonly AlteracaoPdf[], alteracoes: readonly AlteracaoPdf[]): AlteracaoPdf[] {
 const porId=new Map(fila.map(o=>[o.id,o]))
 for(const o of alteracoes)porId.set(o.id,o)
 return [...porId.values()]
}

/** Uma escrita antiga não confirma outra edição do mesmo ID feita enquanto aguardávamos a rede. */
export function confirmarAlteracoes(fila: readonly AlteracaoPdf[], enviadas: readonly AlteracaoPdf[]): AlteracaoPdf[] {
 const confirmadas=new Set(enviadas)
 return fila.filter(o=>!confirmadas.has(o))
}

export function comAlteracoes(base: readonly AnotacaoPdf[], alteracoes: readonly AlteracaoPdf[]): AnotacaoPdf[] {
 const porId=new Map(base.map(a=>[a.id,a]))
 for(const o of alteracoes){if(o.anotacao)porId.set(o.id,o.anotacao);else porId.delete(o.id)}
 return [...porId.values()]
}
