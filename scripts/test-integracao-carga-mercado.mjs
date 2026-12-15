import {test} from 'node:test'
import assert from 'node:assert/strict'
import { lerArtefatosLocais, validarEAplicarCarga } from './integracao-carga-mercado.mjs'
import { conectarCargaMercado } from './consumir-carga-mercado.mjs'
import { lerSnapshotDinamicoMercado } from '../server/mercado-snapshot-dinamico.js'
import { limparProtecoes } from '../server/protecao.js'
import { coletorComPrazo } from '../server/mercado-carga-http.js'

const coletar=()=>lerArtefatosLocais('homologadas','src/data')
function mocked(initial=null){
  let ref=initial
  let chamadas=[]
  return { rpc:async (name,p)=>{
    chamadas.push([name,p]);
    if(name.endsWith('proxima'))return {id:'pedido',reserva:'lease'}
    if(name.endsWith('snapshot'))return ref
    if(p.p_snapshot)ref={snapshot:JSON.parse(p.p_snapshot),versao:'a'.repeat(64),linhas:p.p_linhas}
    return true
  }, snapshot:()=>ref, chamadas }
}

test('promove par real, confirma rodadas idênticas sem inventar última carga e serve com cache',async()=>{
  const ctx=mocked()
  const published=await coletar()
  const candidate=Object.fromEntries(Object.entries(published).map(([k,v])=>[k,Buffer.from(JSON.stringify(JSON.parse(v)))]))
  const o=await validarEAplicarCarga({base:'homologadas',rpc:ctx.rpc,coletar:async()=>candidate,basePublicada:coletar})
  assert.deepEqual(o,{estado:'sem_alteracao',base:'homologadas'})
  assert.equal(ctx.snapshot(),null)
  assert.equal(ctx.chamadas.at(-1)[1].p_versao_esperada,null)
  const novo=Object.fromEntries(Object.entries(candidate).map(([k,v])=>{
    const doc=JSON.parse(v); doc.dias.push({...doc.dias.at(-1),day:'2026-11-21'});return [k,Buffer.from(JSON.stringify(doc))]
  }))
  const carregar=()=>validarEAplicarCarga({base:'homologadas',rpc:ctx.rpc,coletar:async()=>novo,basePublicada:coletar})
  const seguinte=await carregar()
  assert.equal(seguinte.estado,'concluida')
  assert.equal(seguinte.ate,'2026-11-21')
  assert(seguinte.linhas>22543)
  const outro=await carregar()
  assert.deepEqual(outro,{estado:'sem_alteracao',base:'homologadas'})
  assert.equal(ctx.chamadas.at(-1)[1].p_sem_alteracao,true)
  assert.equal(ctx.chamadas.at(-1)[1].p_snapshot,undefined)
  limparProtecoes()
  let requests=0
  const env={MERCADO_CARGA_DINAMICA:'1',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'local-test-stub'.repeat(3)}
  const get=()=>lerSnapshotDinamicoMercado('homologadas',env,async(url,opts)=>{
    requests++;assert.equal(url,'https://fixture.supabase.co/rest/v1/rpc/svc_dados_mercado_snapshot')
    assert.deepEqual(JSON.parse(opts.body),{p_base:'homologadas'});return Response.json(ctx.snapshot())
  })
  const [a,b]=await Promise.all([get(),get()])
  assert(cargaTemPar(a));assert.deepEqual(a,b);assert.equal(requests,1)
  limparProtecoes()
  const alterado=structuredClone(ctx.snapshot());alterado.snapshot.digestDoAcervo='0'.repeat(64)
  assert.equal(await lerSnapshotDinamicoMercado('homologadas',env,async()=>Response.json(alterado)),null)
})

test('não substitui a base publicada por cobertura menor nem mantém queda como sucesso',async()=>{
  const ctx=mocked()
  const files=await coletar()
  const pequenos=Object.fromEntries(Object.entries(files).map(([k,v])=>{
    const doc=JSON.parse(v);doc.dias=doc.dias.slice(0,1);return [k,Buffer.from(JSON.stringify(doc))]
  }))
  const r=await validarEAplicarCarga({base:'homologadas',rpc:ctx.rpc,coletar:async()=>pequenos,basePublicada:coletar})
  assert.equal(r.estado,'mantida');assert.equal(ctx.snapshot(),null)
  assert.equal(ctx.chamadas.at(-1)[1].p_motivo,'validacao')
  const r2=await validarEAplicarCarga({base:'homologadas',rpc:ctx.rpc,coletar:async()=>{throw Error('timeout')},basePublicada:coletar})
  assert.equal(r2.estado,'mantida');assert.equal(ctx.chamadas.at(-1)[1].p_motivo,'fonte')
})

test('sem configuração ou redirecionamento, não transmite dados fora do destino',async()=>{
  let chamadas=0
  assert.equal(await lerSnapshotDinamicoMercado('pca',{},async()=>{chamadas++;return Response.json({})}),null)
  assert.equal(chamadas,0)
  assert.throws(()=>conectarCargaMercado({url:'https://externo.example',key:'chave-teste-ficticia'.repeat(3)}),/não configurados/)
  const op=conectarCargaMercado({url:'https://fixture.supabase.co',key:'chave-teste-ficticia'.repeat(3),fetcher:async(_,opts)=>{
    assert.equal(opts.redirect,'error');return Response.json(null)
  }})
  await assert.rejects(op('admin_coleta_editais_pedir',{}),/RPC de carga inválida/)
  assert.equal(await op('svc_dados_mercado_proxima',{p_base:'pca'}),null)
})

function cargaTemPar(s){return s?.panorama?.dias.length>0&&s?.panorama?.dias.length===s?.indicadores?.dias.length}

test('fonte pendurada encerra a reserva e uma resposta tardia não promove dados',async()=>{
  const ctx=mocked()
  let liberar, sinal
  const pendurada=new Promise(resolve=>{liberar=resolve})
  const coletarLimitado=coletorComPrazo((_b,_ativos,abort)=>{sinal=abort;return pendurada},Date.now()+15)
  const r=await validarEAplicarCarga({base:'homologadas',rpc:ctx.rpc,coletar:coletarLimitado,basePublicada:coletar})
  assert.equal(r.estado,'mantida')
  assert.equal(sinal.aborted,true)
  assert.equal(ctx.chamadas.at(-1)[1].p_motivo,'fonte')
  const n=ctx.chamadas.length
  liberar(await coletar())
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(ctx.chamadas.length,n)
  assert.equal(ctx.snapshot(),null)
})

test('planeja só partições consecutivas sem inventar cobertura do mês intermediário',async()=>{
  const {janelaArquivosMercado}=await import('./rodar-mercado-independente.mjs')
  assert.deepEqual(janelaArquivosMercado({dias:[{day:'2026-11-01'}]},'2026-12-10'),{
    inicio:'2026-11-01',hoje:'2026-12-10',meses:['2026-11','2026-12'],
  })
  assert.throws(()=>janelaArquivosMercado({dias:[{day:'2026-11-30'}]},'2027-01-01'),/intermediárias/)
})

test('recusa na confirmação libera só a reserva ainda ativa e preserva a falha',async()=>{
  const files=await coletar()
  const candidato=Object.fromEntries(Object.entries(files).map(([k,v])=>{
    const doc=JSON.parse(v);doc.dias.push({...doc.dias.at(-1),day:'2026-11-21'})
    return [k,Buffer.from(JSON.stringify(doc))]
  }))
  const chamadas=[]
  const falha=Object.assign(new Error('confirmação recusada'),{rpc:'svc_dados_mercado_concluir',status:503})
  const rpc=async(name,p)=>{
    chamadas.push([name,p])
    if(name.endsWith('proxima'))return {id:'pedido',reserva:'lease'}
    if(name.endsWith('snapshot'))return null
    if(p.p_snapshot)throw falha
    return true
  }
  await assert.rejects(validarEAplicarCarga({base:'homologadas',rpc,coletar:async()=>candidato,basePublicada:coletar}),e=>e===falha)
  assert.deepEqual(chamadas.at(-1),['svc_dados_mercado_concluir',{p_id:'pedido',p_reserva:'lease',p_motivo:'validacao'}])
  // Se o servidor gravou mas a resposta se perdeu, a reserva já foi consumida.
  // A limpeza retorna false e não repete a promoção nem tenta restaurar dados.
  const perdido=async(name,p)=>name.endsWith('concluir')&&!p.p_snapshot?false:rpc(name,p)
  await assert.rejects(validarEAplicarCarga({base:'homologadas',rpc:perdido,coletar:async()=>candidato,basePublicada:coletar}),e=>e===falha)
  assert.equal(chamadas.filter(([,p])=>p.p_snapshot).length,2)
})

test('falha HTTP identifica apenas RPC e status sem copiar a resposta sensível',async()=>{
  const rpc=conectarCargaMercado({url:'https://fixture.supabase.co',key:'chave-teste-ficticia'.repeat(3),
    fetcher:async()=>new Response('conteúdo que não deve chegar ao log',{status:503})})
  await assert.rejects(rpc('svc_dados_mercado_snapshot',{p_base:'pca'}),e=>{
    assert.equal(e.rpc,'svc_dados_mercado_snapshot');assert.equal(e.status,503)
    assert(!JSON.stringify(e).includes('conteúdo'))
    return true
  })
})
