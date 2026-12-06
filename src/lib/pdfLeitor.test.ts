import {describe,it,expect} from 'vitest'
import {ocorrenciasTexto,retanguloPdf,retanguloTela,validosRetangulos,paginaValida} from './pdfLeitor'
import { caixaTexto, simplificarTraco, validosTracos, IMAGEM_PDF_OK } from './pdfLeitor'
describe('leitor PDF',()=>{
 it('localiza palavras com e sem acento sem deslocar o texto original',()=>{expect(ocorrenciasTexto('Licitação e LICITACAO','licitacao',2)).toEqual([{pagina:2,inicio:0,fim:9},{pagina:2,inicio:12,fim:21}]);expect(ocorrenciasTexto('microcomputador e computador','computador',1)).toHaveLength(2)})
 it('preserva marcação ao mudar escala e rotação',()=>{const p={width:100,height:200,convertToPdfPoint:(x:number,y:number)=>[x,200-y],convertToViewportPoint:(x:number,y:number)=>[x*2,(200-y)*2]};const r=retanguloPdf(p,10,20,40,30);expect(r).toEqual([10,170,40,180]);expect(retanguloTela(p,r)).toEqual({left:20,top:40,width:60,height:20})})
 it('rejeita geometrias não finitas e mantém a navegação dentro do documento',()=>{expect(validosRetangulos([[0,0,10,10]])).toBe(true);expect(validosRetangulos([[0,0,Infinity,10]])).toBe(false);expect(paginaValida(100,3)).toBe(3);expect(paginaValida(NaN,3)).toBe(1)})
})

describe('ferramentas do leitor', () => {
  it('texto livre ganha uma caixa a partir do ponto tocado, do tamanho do texto', () => {
    const [x1, y1, x2, y2] = caixaTexto(100, 700, 'Atenção ao prazo\nsegunda linha')
    expect(x1).toBe(100)
    expect(y2).toBe(700)
    expect(y1).toBeLessThan(700 - 20) // duas linhas
    expect(x2).toBeGreaterThan(150)
  })
  it('traço da caneta descarta pontos repetidos e calcula a caixa', () => {
    const r = simplificarTraco([[10, 10], [10.2, 10.1], [20, 20], [30, 15]])!
    expect(r.traco).toEqual([10, 10, 20, 20, 30, 15])
    expect(r.caixa).toEqual([7, 7, 33, 23])
    expect(simplificarTraco([[1, 1], [1.1, 1]])).toBeNull()
  })
  it('valida traços e imagens antes de guardar', () => {
    expect(validosTracos([[1, 2, 3, 4]])).toBe(true)
    expect(validosTracos([[1, 2, 3]])).toBe(false)
    expect(validosTracos([[1, 2, 3, Number.NaN]])).toBe(false)
    expect(IMAGEM_PDF_OK.test('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(IMAGEM_PDF_OK.test('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
  })
})
