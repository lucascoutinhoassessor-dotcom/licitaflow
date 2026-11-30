import {describe,it,expect} from 'vitest'
import {ocorrenciasTexto,retanguloPdf,retanguloTela,validosRetangulos,paginaValida} from './pdfLeitor'
describe('leitor PDF',()=>{
 it('localiza palavras com e sem acento sem deslocar o texto original',()=>{expect(ocorrenciasTexto('Licitação e LICITACAO','licitacao',2)).toEqual([{pagina:2,inicio:0,fim:9},{pagina:2,inicio:12,fim:21}]);expect(ocorrenciasTexto('microcomputador e computador','computador',1)).toHaveLength(2)})
 it('preserva marcação ao mudar escala e rotação',()=>{const p={width:100,height:200,convertToPdfPoint:(x:number,y:number)=>[x,200-y],convertToViewportPoint:(x:number,y:number)=>[x*2,(200-y)*2]};const r=retanguloPdf(p,10,20,40,30);expect(r).toEqual([10,170,40,180]);expect(retanguloTela(p,r)).toEqual({left:20,top:40,width:60,height:20})})
 it('rejeita geometrias não finitas e mantém a navegação dentro do documento',()=>{expect(validosRetangulos([[0,0,10,10]])).toBe(true);expect(validosRetangulos([[0,0,Infinity,10]])).toBe(false);expect(paginaValida(100,3)).toBe(3);expect(paginaValida(NaN,3)).toBe(1)})
})
