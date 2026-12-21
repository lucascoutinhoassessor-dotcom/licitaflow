import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {db} from './consultora-banco-teste.mjs'
test('os RPCs de cota são do servidor e rejeitam vínculo inválido',async()=>{
 try {
  for(const sig of [
   'public.central_modelos_gratuitos(text,uuid,text)',
   'public.central_reservar_cota_gratuita(text,uuid,text,text,int,int)',
   'public.central_finalizar_cota_gratuita(text,uuid,uuid,int,int)',
  ]){
   const {rows:[r]}=await db.query("select has_function_privilege('service_role',$1,'execute') servidor,has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') cliente",[sig])
   assert.deepEqual(r,{servidor:true,anon:false,cliente:false})
  }
  await db.transaction(async tx=>{
   await tx.exec('set local role service_role')
   const args=['token-invalido',randomUUID(),'fixture-projeto-gratuito']
   const {rows:[r]}=await tx.query('select public.central_modelos_gratuitos($1,$2,$3) modelos',args)
   assert.deepEqual(r.modelos,[])
  })
 }finally{await db.close()}
})
