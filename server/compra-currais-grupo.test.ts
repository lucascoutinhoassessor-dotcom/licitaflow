import {it,expect} from 'vitest'
import {carregarDetalheCompra} from './compra.js'
const id='98166105900192026'
const controle='08109126000100-1-000286/2026'
const item=(n:number,g?:number)=>({numeroItemPncp:n,numeroItemCompra:n,numeroGrupo:g,descricaoResumida:n===6?'NOTEBOOK':'Outro item'})
const r={numeroItemPncp:6,niFornecedor:'02596872000190',quantidadeHomologada:200,valorUnitarioHomologado:4100,ordemClassificacaoSrp:10}
it('preserva o grupo oficial e só suplementa o lote de Currais Novos verificado',async()=>{
 const ler=async (_:string,k:string)=>({contratacao:[{idCompra:id,numeroControlePNCP:controle}],itens:[item(1),item(6),item(7,3)],resultados:[r]})[k]??[]
 const c=await carregarDetalheCompra(id,ler)
 expect(c.itens.map(i=>[i.numero,i.grupo])).toEqual([[1,null],[6,2],[7,3]])
 expect(c.itens.find(i=>i.numero===6)?.resultados[0].ordem).toBe(10)
 const outro=await carregarDetalheCompra('98166105900182026',ler)
 expect(outro.itens.find(i=>i.numero===6)?.grupo).toBeNull()
})
it('fallback por resultado precisa conferir compra, fornecedor, quantidade e valor',async()=>{
 const ler=async (_:string,k:string)=>({contratacao:[],itens:[],resultados:[{...r,idContratacaoPNCP:controle},{...r,numeroItemPncp:7,idContratacaoPNCP:controle,valorUnitarioHomologado:999}]})[k]??[]
 const c=await carregarDetalheCompra(id,ler)
 expect(c.itens.map(i=>[i.numero,i.grupo])).toEqual([[6,2],[7,null]])
})
