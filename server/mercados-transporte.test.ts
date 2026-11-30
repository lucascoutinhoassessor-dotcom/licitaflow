import {EventEmitter} from 'node:events'
import {describe,it,expect,vi} from 'vitest'
import {lerFeedPublico,coletarMercados} from './mercados.js'

const destinos=[{address:'8.8.8.8',family:4}]
function transporte(statusCode=200){
 const req=Object.assign(new EventEmitter(),{destroy:vi.fn()})
 const resposta=Object.assign(new EventEmitter(),{statusCode,resume:vi.fn()})
 let opcoes:Record<string,unknown>={}
 const solicitar=vi.fn((_url:unknown,op:Record<string,unknown>,receber:(r:typeof resposta)=>void)=>{opcoes=op;queueMicrotask(()=>{receber(resposta);if(statusCode===200){resposta.emit('data',Buffer.from('arquivo'));resposta.emit('end')}});return req})
 return {solicitar,resposta,opcoes:()=>opcoes}
}
describe('transporte público dos mercados',()=>{
 it('fixa DNS público e atende aos dois contratos de callback do Node',async()=>{
  const t=transporte()
  expect((await lerFeedPublico('https://fonte.com/catalogo',{resolver:async()=>destinos,solicitar:t.solicitar})).toString()).toBe('arquivo')
  const lookup=t.opcoes().lookup as (h:string,op:{all?:boolean},cb:ReturnType<typeof vi.fn>)=>void
  const unico=vi.fn(),todos=vi.fn();lookup('fonte.com',{},unico);lookup('fonte.com',{all:true},todos)
  expect(unico).toHaveBeenCalledWith(null,'8.8.8.8',4);expect(todos).toHaveBeenCalledWith(null,destinos)
  expect(t.opcoes()).toMatchObject({family:4,autoSelectFamily:false})
 })
 it('recusa DNS privado antes de abrir a conexão e não segue redirects',async()=>{
  const t=transporte(302)
  await expect(lerFeedPublico('https://fonte.com/catalogo',{resolver:async()=>[{address:'127.0.0.1',family:4}],solicitar:t.solicitar})).rejects.toThrow('rede privada')
  expect(t.solicitar).not.toHaveBeenCalled()
  await expect(lerFeedPublico('https://fonte.com/catalogo',{resolver:async()=>destinos,solicitar:t.solicitar})).rejects.toMatchObject({fonteStatus:302})
  expect(t.solicitar).toHaveBeenCalledTimes(1)
 })
 it('expõe etapa e código seguro sem copiar mensagem ou segredo da exceção',async()=>{
  const banco=vi.fn().mockResolvedValueOnce({id:'caixa-sp',modulo:'imoveis',tipo:'caixa',url:'https://fonte.com/catalogo'}).mockResolvedValue(null)
  const r=await coletarMercados(banco,{ler:async()=>{throw Object.assign(Error('segredo-interno'),{code:'ENOTFOUND'})}})
  expect(r).toMatchObject({erro:true,etapa:'leitura',codigo:'ENOTFOUND'})
  expect(JSON.stringify(banco.mock.calls)).not.toContain('segredo-interno');expect(JSON.stringify(r)).not.toContain('segredo-interno')
 })
})
