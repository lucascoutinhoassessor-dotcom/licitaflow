import { expect, it, vi } from 'vitest'
import { buscarPdfComOcr } from './pdfBuscaOcr'
const item = (texto:string) => ({texto,confianca:90,limitado:false})
const executar=(textos:string[],cache=new Map<number,ReturnType<typeof item>>(), sinal=new AbortController().signal)=>{
 const reconhecer=vi.fn(async (ns:number[])=>new Map(ns.map(p=>{const r=item('Edital OCR');cache.set(p,r);return [p,r] as const})))
 return {r:buscarPdfComOcr({total:textos.length,termo:'edital',sinal,lerTexto:async p=>textos[p-1],cache,progresso:()=>{},reconhecer}),reconhecer}
}
it('combina texto nativo e imagem, só roda OCR para a página sem camada de texto',async()=>{
 const {r,reconhecer}=executar(['','Edital nativo',''])
 const x=await r
 expect(x.lista.map(s=>[s.pagina,s.ocr===true])).toEqual([[1,true],[2,false],[3,true]])
 expect(reconhecer.mock.calls).toEqual([[[1,3],expect.any(AbortSignal)]])
 expect(x.pendentes).toBe(0)
})
it('reaproveita o OCR e só processa 8 páginas por lote',async()=>{
 const cache=new Map([[1,item('Edital existente')]])
 const t=Array.from({length:11},()=> '')
 const parcial=executar(t,cache)
 expect((await parcial.r).pendentes).toBe(2)
 expect(parcial.reconhecer.mock.calls[0][0]).toEqual([2,3,4,5,6,7,8,9])
 const outro=executar(t,cache)
 expect((await outro.r).lista).toHaveLength(11)
 expect(outro.reconhecer.mock.calls[0][0]).toEqual([10,11])
 expect(executar(['Edital nativo']).reconhecer).not.toHaveBeenCalled()
})
it('preserva resultado nativo quando o OCR não puder completar',async()=>{
 const r=await buscarPdfComOcr({total:2,termo:'edital',sinal:new AbortController().signal,lerTexto:async p=>p===2?'Edital nativo':'',cache:new Map(),progresso:()=>{},reconhecer:async()=>new Map()})
 expect(r.lista[0].pagina).toBe(2); expect(r.pendentes).toBe(1)
})
it('cancelar antes de ler páginas não inicia OCR',async()=>{
 const c=new AbortController();c.abort()
 const a=executar([''],new Map(),c.signal)
 expect((await a.r).lista).toEqual([])
 expect(a.reconhecer).not.toHaveBeenCalled()
})
