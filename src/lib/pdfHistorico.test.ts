import {describe,expect,it} from 'vitest'
import type {AnotacaoPdf} from './pdfLeitor'
import {comAlteracoes,confirmarAlteracoes,enfileirarAlteracoes,historicoVazio,moverHistorico,passoDeAnotacoes,registrarPasso} from './pdfHistorico'

const marca=(id:string,texto=id):AnotacaoPdf=>({id,org_id:'org',usuario_id:'user',documento_chave:'pdf',tipo:'nota',cor:'#facc15',pagina:1,texto,nota:'',retangulos:[]})
const alterar=(id:string,anotacao:AnotacaoPdf|null)=>({id,anotacao})

describe('histórico de anotações do leitor',()=>{
 it('desfaz e refaz uma criação conservando a anotação',()=>{
  const nota=marca('nota')
  const h=registrarPasso(historicoVazio(),passoDeAnotacoes([alterar(nota.id,nota)],[]))
  const voltar=moverHistorico(h,'desfazer')!
  expect(comAlteracoes([nota],voltar.alteracoes)).toEqual([])
  expect(comAlteracoes([],moverHistorico(voltar.historico,'refazer')!.alteracoes)).toEqual([nota])
 })
 it('restaura todas em um passo sem afetar anotações que não faziam parte da restauração',()=>{
  const a=marca('a'),b=marca('b'),nova=marca('nova')
  const ids=[alterar('a',null),alterar('b',null)]
  const h=registrarPasso(historicoVazio(),passoDeAnotacoes(ids,[a,b]))
  expect(comAlteracoes([a,b,nova],ids)).toEqual([nova])
  const voltar=moverHistorico(h,'desfazer')!
  expect(comAlteracoes([nova],voltar.alteracoes)).toEqual([nova,a,b])
  expect(comAlteracoes([nova,a,b],moverHistorico(voltar.historico,'refazer')!.alteracoes)).toEqual([nova])
 })
 it('nova edição após desfazer descarta o refazer',()=>{
  const a=marca('a'),b=marca('b')
  const h=registrarPasso(historicoVazio(),passoDeAnotacoes([alterar('a',a)],[]))
  const voltar=moverHistorico(h,'desfazer')!
  expect(moverHistorico(registrarPasso(voltar.historico,passoDeAnotacoes([alterar('b',b)],[])),'refazer')).toBeUndefined()
 })
 it('não perde o desfazer durante um salvamento nem o refazer durante uma exclusão',()=>{
  const a=marca('a'),criar=alterar('a',a),excluir=alterar('a',null)
  const fila=enfileirarAlteracoes([criar],[excluir])
  expect(confirmarAlteracoes(fila,[criar])).toEqual([excluir])
  expect(comAlteracoes([a],fila)).toEqual([])
  const refazer=alterar('a',a)
  expect(confirmarAlteracoes(enfileirarAlteracoes(fila,[refazer]),[excluir])).toEqual([refazer])
 })
 it('lembra a anotação antes da exclusão individual',()=>{
  const a=marca('a')
  const passo=passoDeAnotacoes([alterar('a',null)],[a])
  expect(passo.voltar).toEqual([alterar('a',a)])
 })
})
