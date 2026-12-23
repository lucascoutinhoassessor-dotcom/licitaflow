import test from 'node:test'
import assert from 'node:assert/strict'
// Fixture configurada antes de importar a ponte. Não lê ambiente de produção.
process.env.CONSULTORA_TOKEN='2'.repeat(64)
const {criarRelayCentral,selecionarEventoConsultora}=await import('./consultora-docker.mjs')
const grupo='12345678901234@g.us', outro='32145678901234@g.us', autor='5521990000001', servico='5521990000002'
const jid=n=>n+'@s.whatsapp.net'
const now=1800000000000
const m=(phone,extra={})=>({id:jid(phone),...extra})
function ev(text='Central: buscar oportunidades de mouse em RJ hoje', opts={}){
 return {instance:'licitaforce',event:'messages.upsert',data:{messageTimestamp:now/1000,message:{conversation:text},key:
 {remoteJid:grupo,id:'id-evento-1',fromMe:false,participant:'a1@lid',participantAlt:jid(autor),...opts}}}
}
function fixture(op={}){
 const eventos=[],envios=[],salas=[]
 const padrao={id:grupo,size:2,participants:[m(autor,{lid:'a1@lid'}),m(servico)]}
 const relay=criarRelayCentral({grupo,servico,recibosIndividuais:true,conversaLivre:op.conversaLivre,proprioNumero:op.proprioNumero,token:'1'.repeat(64),agora:()=>now,
  diagnosticar:op.diagnosticar,
  identidade:async()=>jid(op.conta??servico),
  consultar:async()=>{salas.push(true);return op.grupos?.[salas.length-1]??padrao},
  chamar:async(b,token)=>{
   assert.equal(token,'1'.repeat(64)); eventos.push(b)
   return op.responder?.(b)??({acesso:{central:true,numeros:[autor],audiencia_protocolo:'completa-v1'},
    pergunta:{texto:'fixture'},validar_envio:{ok:true},recibo:{ok:true}}[b.tipo])
  },
  enviar:async(...x)=>{envios.push(x);if(op.falha)throw Error('timeout');return {key:{remoteJid:grupo,fromMe:true,id:'id-aceito-42'}}},
 })
 const executar=async evento=>selecionarEventoConsultora(evento,relay)?.executar(()=>assert.fail('fallback legado'))
 return {relay,executar,eventos,envios,salas,padrao}
}
test('desligado tem exatamente o fluxo legado; outras mensagens e grupos nunca são capturados',async()=>{
 assert.equal(selecionarEventoConsultora(ev(),null),null)
 const f=fixture()
 for(const mensagem of [ev('LicitaForce: status'),ev('LicitaForce: status',{remoteJid:outro})]){
  let legado=0
  mensagem.data.messageTimestamp=Date.now()/1000
  await selecionarEventoConsultora(mensagem,f.relay).executar(d=>{legado++;assert.equal(d.pergunta,'status')})
  assert.equal(legado,1)
 }
 assert.equal(selecionarEventoConsultora(ev(undefined,{remoteJid:outro}),f.relay),null)
 assert.deepEqual(f.eventos,[])
})
test('conversa livre atende qualquer texto do cliente só no grupo exato, sem eco nem captura da Consultora',async()=>{
 const f=fixture({conversaLivre:true})
 assert.equal(await f.executar(ev('oi, tem algo de cadeira em MG?')),'aceito')
 assert.equal(f.eventos.find(x=>x.tipo==='pergunta').pergunta,'oi, tem algo de cadeira em MG?')
 for(const e of [ev('resposta do próprio assistente',{fromMe:true}),ev('oi',{remoteJid:outro}),ev('   '),ev('LicitaForce: status'),ev('IA, prazos')])
  assert.equal(f.relay.reservar(e),false)
 const padrao=fixture()
 assert.equal(padrao.relay.reservar(ev('oi, tem algo de cadeira em MG?')),false)
})
test('número conectado: só o digitado no celular vira pergunta; eco, avisos, Web e terceiros não',async()=>{
 const android='A'.repeat(32), iphone='3A'+'0'.repeat(18), api='3EB0'+'A'.repeat(18), sinais=[]
 const eu=(texto,id=android,op={})=>ev(texto,{fromMe:true,participant:jid(servico),participantAlt:undefined,id,...op})
 const f=fixture({conversaLivre:true,proprioNumero:true,diagnosticar:(...a)=>sinais.push(a[0])})
 assert.equal(await f.executar(eu('Oi')),'aceito')
 assert.equal(await f.executar(eu('Oi')),false)
 assert.equal(await f.executar(eu('e em MG?',iphone)),'aceito')
 assert.equal(f.envios.length,2)
 for(const x of f.eventos.slice(1,4)){assert.equal(x.autor,'552190000001');assert.deepEqual(x.presentes,['552190000001'])}
 assert.deepEqual(sinais,[])
 assert.equal(f.relay.reservar(eu('fixture','B'.repeat(32))),false) // eco do texto já enviado
 for(const id of [api,'3EB0'+'A'.repeat(28)])assert.equal(f.relay.reservar(eu('Aviso automático',id)),false)
 assert.equal(f.relay.reservar(eu('Oi',android,{remoteJid:outro})),false)
 assert.equal(f.relay.reservar(eu('LicitaForce: status')),false)
 assert.deepEqual(sinais,['ignorada_automatica_ou_whatsapp_web','ignorada_automatica_ou_whatsapp_web'])
 const p=f.padrao
 const tres=fixture({conversaLivre:true,proprioNumero:true,grupos:[{...p,size:3,participants:[...p.participants,m('5521990000003')]}]})
 assert.equal(await tres.executar(eu('Oi')),false);assert.deepEqual(tres.eventos,[])
 const desligado=fixture({conversaLivre:true,diagnosticar:(...a)=>sinais.push(a[0])})
 assert.equal(desligado.relay.reservar(eu('Oi')),false)
 assert.equal(sinais.at(-1),'ignorada_numero_do_assistente')
})
test('valida audiência completa duas vezes e mantém serviço separado sem omitir a lista',async()=>{
 const f=fixture()
 assert.equal(await f.executar(ev()),'aceito')
 assert.equal(await f.executar(ev()),false)
 assert.equal(f.salas.length,2)
 assert.equal(f.envios.length,1)
 assert.deepEqual(f.eventos.map(x=>x.tipo),['acesso','pergunta','validar_envio','resultado'])
 for(const x of f.eventos.slice(1)){
  assert.equal(x.autor,'552190000001');assert.equal(x.numero_servico,'552190000002')
  assert.deepEqual(x.presentes,['552190000001']);assert.deepEqual(x.audiencia_grupo,['552190000001','552190000002'])
 }
})
test('falha fechada diante de terceiro, serviço não confirmado, lista truncada, fromMe e autoria cruzada',async()=>{
 const p=fixture().padrao
 for(const [op,e] of [[{grupos:[{...p,size:3}]},ev()],[{grupos:[{...p,size:3,participants:[...p.participants,m('5521990000003')]}]},ev()],
  [{conta:autor},ev()],[{},ev(undefined,{fromMe:true})],[{},ev(undefined,{participant:jid(servico)})]]){
  const f=fixture(op)
  assert.equal(await f.executar(e),false)
  assert.deepEqual(f.eventos,[])
 }
})
test('receptor antigo, mudança na composição ou revogação nunca chama legado nem envia',async()=>{
 const p=fixture().padrao
 const antigo=fixture({responder:b=>b.tipo==='acesso'?{central:true,numeros:[autor]}:null})
 assert.equal(await antigo.executar(ev()),false)
 assert.deepEqual(antigo.eventos.map(x=>x.tipo),['acesso'])
 const mudou=fixture({grupos:[p,{...p,size:3}]})
 const revogou=fixture({responder:b=>b.tipo==='validar_envio'?{ok:false}:null})
 for(const f of [mudou,revogou]){assert.equal(await f.executar(ev()),false);assert.equal(f.envios.length,0)}
})
test('timeout sem retry; recibo só após evento de entrega correlacionado e deduplicado',async()=>{
 const incerto=fixture({falha:true})
 assert.equal(await incerto.executar(ev()),'desconhecido')
 assert.equal(await incerto.executar(ev()),false)
 assert.equal(incerto.envios.length,1)
 assert.equal(incerto.eventos.at(-1).enviada,false)
 const f=fixture()
 const update=(status,id='id-aceito-42',participant=jid(autor))=>({instance:'licitaforce',event:'messages.update',data:{key:{remoteJid:grupo,fromMe:true,id},update:{status,participant}}})
 assert.equal(await f.executar(update('DELIVERY_ACK')),false) // antes do aceite e sem correlação
 await f.executar(ev())
 assert.equal(await f.executar(update('SERVER_ACK')),false)
 assert.equal(await f.executar(update('DELIVERY_ACK','id-de-outra-msg')),false)
 assert.equal(await f.executar(update('DELIVERY_ACK','id-aceito-42',jid(servico))),false)
 assert.equal(await f.executar(update('DELIVERY_ACK','id-aceito-42',null)),false)
 assert.equal(await f.executar(update('DELIVERY_ACK')),true)
 assert.equal(await f.executar(update('DELIVERY_ACK')),false)
 assert.equal(f.eventos.filter(x=>x.tipo==='recibo').length,1)
 assert.equal(f.eventos.at(-1).estado,'entrega')
})

test('diagnostico registra etapa e codigo HTTP sem dados identificaveis, sem reenvio',async()=>{
 const sinais=[]
 const f=fixture({diagnosticar:(...args)=>sinais.push(args),responder:()=>{throw Error('HTTP 404')}})
 assert.equal(await f.executar(ev()),false)
 assert.equal(await f.executar(ev()),false)
 assert.deepEqual(sinais,[['acesso_http','404']])
 assert.equal(f.envios.length,0)

 const privado=fixture({diagnosticar:(...args)=>sinais.push(args),responder:()=>{throw Error('segredo-ficticio')}})
 assert.equal(await privado.executar(ev()),false)
 assert.deepEqual(sinais.at(-1),['acesso_http',undefined])
 assert.equal(privado.envios.length,0)
})
