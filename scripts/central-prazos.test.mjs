import test from 'node:test'
import assert from 'node:assert/strict'
import {consultarOportunidadesWhatsApp} from '../server/centralFiltrosCatalogo.mjs'

const agora=new Date('2026-12-23T12:00:00Z')
const edital=(n,horas)=>({numeroControlePNCP:'12345678000190-1-00000'+n+'/2026',objetoCompra:'Item '+n,
 dataEncerramentoProposta:new Date(agora.getTime()+horas*3600_000).toISOString()})
const pagina=(data,total=data.length)=>({data,totalPaginas:Math.max(1,Math.ceil(total/20)),totalRegistros:total})
const ids=r=>r.lista.map(x=>Number(x.controle.slice(17,23)))

test('sem período, mostra primeiro o que dá tempo e mantém o total',async()=>{
 const pedidos=[]
 const r=await consultarOportunidadesWhatsApp({termo:'cadeira'},async f=>{pedidos.push(f.aberturaDe)
  return f.aberturaDe?pagina([edital(7,80),edital(8,90),edital(9,100)],50):pagina([edital(1,0.2),edital(2,1),edital(3,60)],142)},agora)
 assert.deepEqual(pedidos,['','2026-12-26']);assert.equal(r.total,142);assert.equal(r.priorizouPrazo,true)
 assert.deepEqual(ids(r).slice(0,3),[3,7,8])
})
test('com período pedido, ou quando todos têm folga, nada muda',async()=>{
 let n=0
 const ler=async()=>{n++;return pagina([edital(1,1),edital(2,2),edital(3,3)])}
 const hoje=await consultarOportunidadesWhatsApp({termo:'x',dia:0},ler,agora)
 assert.deepEqual(ids(hoje),[1,2,3]);assert.equal(n,1);assert.equal(hoje.priorizouPrazo,undefined)
 const folga=await consultarOportunidadesWhatsApp({termo:'x'},async()=>{n++;return pagina([edital(1,50),edital(2,60),edital(3,70)],99)},agora)
 assert.deepEqual(ids(folga),[1,2,3]);assert.equal(n,2)
})
test('falha na segunda leitura não derruba a resposta',async()=>{
 const r=await consultarOportunidadesWhatsApp({termo:'x'},async f=>{if(f.aberturaDe)throw Error('fora');return pagina([edital(1,1),edital(2,2)],30)},agora)
 assert.deepEqual(ids(r),[1,2]);assert.equal(r.total,30)
})
