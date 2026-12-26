import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {db,prepararBanco} from './consultora-banco-teste.mjs'
import {criarHandler} from '../server/push.js'
process.env.CONSULTORA_TOKEN='a'.repeat(64)
const {criarRelayCentral,selecionarEventoConsultora}=await import('./consultora-docker.mjs')

const grupo='12036300012121@g.us', alheio='12036300012122@g.us', instancia='licitaforce', numero='5511999002222'
const numeroServico='5511999004444'
const bancoLegado={consultoraLegada:true}
const a=await prepararBanco(grupo,numeroServico,numero,false,bancoLegado), outro=await prepararBanco(alheio,numeroServico,'5511999000333',false,bancoLegado)
const q=a.q
const chave='d'.repeat(64), servico='fixture-sem-segredo-real'
const env={VERCEL_ENV:'production',LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO:'1',
 LF_CENTRAL_FREE_PILOT_ORG:a.org,LF_CENTRAL_WHATSAPP_PILOTO_EMPRESA:a.empresa,LF_CENTRAL_WHATSAPP_PILOTO_USUARIO:a.uid,
 LF_CENTRAL_GRUPO_PILOTO:grupo,LF_CENTRAL_WHATSAPP_PILOTO_INSTANCIA:instancia,
 LF_CENTRAL_WHATSAPP_PILOTO_NUMERO_SERVICO:numeroServico,
 LF_CENTRAL_PILOT_TOKEN_SHA256:createHash('sha256').update(chave).digest('hex')}
const base={grupo,instancia,org:a.org,empresa:a.empresa,usuario:a.uid}
const cred={auth:true,role:'authenticated'}
// Uma conexão só: chamadas em paralelo entram em fila para não trocar o papel (role) uma da outra.
let fila=Promise.resolve()
const honrar=(...x)=>{const r=fila.then(()=>honrarUma(...x));fila=r.catch(()=>{});return r}
const honrarUma=async (path,opt,serv=true)=>{
 if(!serv&&path==='/auth/v1/user')return {id:a.uid}
 if(!serv&&path==='/rest/v1/rpc/is_platform_admin')return cred.auth
 const rpc=path.split('/rpc/')[1]
 if (rpc) await q('set role '+(serv?'service_role':cred.role))
 try{return await a.chamar(path,opt)}catch(e){console.error(rpc,e.message);throw e}
 finally{if(rpc)await q('reset role')}
}
let catalogo=0
const compra={controle:'12345678000190-1-000001/2026',objeto:'Equipamentos de informática',uf:'RJ',orgao:'Ente local',valor:4500}
const buscasLivres=[]
let ligado=false, livre=false, porCanalDireto=null, roteiro=[], erroRoteiro=null, iaFora=false, demora=0, falhas=[], editalPdf=null, envios=null, receberDireto=null
const pedidosIA=[], ambienteIA={CREDENCIAIS_CHAVE:'c'.repeat(64)}
const pesquisarCatalogo=async ({a:acesso,f})=>{
 if(ligado){assert.equal(acesso.org_id,outro.org);assert.equal(acesso.grupo,alheio);return {lista:[compra],total:1,parcial:false,catalogo:true}}
 if(livre){assert.equal(acesso.org_id,a.org);assert.equal(acesso.grupo,grupo);buscasLivres.push(f);return {lista:[compra],total:1,parcial:false,catalogo:true}}
 catalogo++;assert.equal(acesso.org_id,a.org);assert.equal(acesso.grupo,grupo);assert.equal(f.uf,'RJ');assert.equal(f.dia,1)
 assert.equal(f.categoria,'informatica');assert.equal(f.max,catalogo===2?5000:undefined)
 return {lista:[compra],total:1,parcial:false,catalogo:true}
}
const fetcher=async (url,opt)=>{
 const u=new URL(url)
 assert.equal(u.origin,'https://teste.invalid','transporte externo proibido')
 const r=await honrar(u.pathname+u.search,opt,opt.headers.Authorization==='Bearer '+servico)
 return Response.json(r)
}
const handler=criarHandler({fetcher,pesquisarCatalogo})
const ambienteInicial={...process.env}
async function req(acao,b,alterados={}){
 let saida
 const res={setHeader(){},status(c){return {json(j){saida={c,j};return saida}}}}
 Object.assign(process.env,{...env,SUPABASE_URL:'https://teste.invalid',SUPABASE_ANON_KEY:'anon-sintetico',SUPABASE_SERVICE_ROLE_KEY:servico,...alterados})
 try{
  await handler({method:'POST',headers:{'x-central-pilot':chave,authorization:'Bearer fixture'},body:{acao,...b}},res)
  return saida
 }finally{
  for(const k of Object.keys(process.env))if(!Object.hasOwn(ambienteInicial,k))delete process.env[k]
  Object.assign(process.env,ambienteInicial)
 }
}
const master=(operacao,x={})=>req('wpp_central_piloto_individual',{...base,operacao,...x})
const audiencia={autor:numero,numero_servico:numeroServico,presentes:[numero],audiencia_grupo:[numero,numeroServico],audiencia_protocolo:'completa-v1'}
const wa=(tipo,x={},e={})=>req('whatsapp-central-piloto',{tipo,grupo,instancia,protocolo_grupo:'central-piloto-v1',...audiencia,...x},e)
const expira=new Date(Date.now()+45*60_000).toISOString()
const evento=()=>randomUUID()
try{
 await db.exec(readFileSync('docs/candidatos/piloto-whatsapp-individual.sql','utf8'))
 await q("select set_config('request.jwt.sub',$1,false)",[a.uid])
 assert.equal((await wa('acesso',{},{LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO:'0'})).c,404)
 cred.auth=false
 assert.equal((await master('autorizar',{expira})).c,403)
 cred.auth=true
 assert.equal((await master('autorizar',{expira})).c,409) // mesmo se router fosse enganado, RPC Master confirma nível.
 await q('insert into public.platform_admins(user_id) values($1)',[a.uid])
 await q("insert into licitaflow_central.assistentes(org_id,empresa_id,nome,status,ferramentas,limite_diario) values($1,$2,'Piloto','ativo',array['oportunidades'],1)",[a.org,a.empresa])
 assert.equal((await q("select count(*)::int n from licitaflow_central.limite_plano where plano='trial'"))[0].n,0)
 assert.equal((await master('vincular')).c,409)
 for(const mutacao of [{grupo:alheio},{empresa:outro.empresa},{usuario:outro.uid},{org:outro.org}]){
   assert.equal((await master('autorizar',{expira,...mutacao})).c,409)
 }
 assert.equal((await master('autorizar',{expira})).c,200)
 assert.equal((await wa('acesso')).c,404)
 assert.equal((await master('vincular')).c,200)
 assert.equal((await req('wpp_central_canal',{...base,ativa:true},{LF_CENTRAL_WHATSAPP_ATIVO:'1'})).c,409)
 await q("update licitaflow_central.piloto_whatsapp_individual set criado=now()-interval '2 hours',expira=now()-interval '1 hour'")
 assert.equal((await wa('acesso')).c,404)
 await q("update licitaflow_central.piloto_whatsapp_individual set criado=now(),expira=now()+interval '45 minutes'")
 const tela=(operacao)=>req('wpp_central_piloto_individual',{org:a.org,origem:'master_whatsapp',operacao})
 const status=await tela('status'); assert.equal(status.j.estado,'vinculado'); assert.equal(status.j.entregaEm,null)
 assert.deepEqual(Object.keys(status.j).sort(),['assistenteConfigurado','atividadeEm','entregaEm','estado','expiraEm'])
 assert.equal((await tela('pausar')).j.estado,'pausado')
 assert.equal((await q('select consultora_acesso($1) is not null ok',[grupo]))[0].ok,true)
 assert.equal((await wa('acesso')).c,404)
 assert.equal((await tela('retomar')).j.estado,'vinculado')
 const acesso=await wa('acesso')
 assert.equal(acesso.j.central,true)
 assert.equal(acesso.j.audiencia_protocolo,'completa-v1')
 assert.equal((await wa('acesso',{audiencia_grupo:[numero]})).c,404)
 assert.equal((await wa('acesso',{numero_servico:numero})).c,404)
 assert.equal((await wa('acesso',{},{LF_CENTRAL_WHATSAPP_PILOTO_NUMERO_SERVICO:numero})).c,404)
 assert.equal((await wa('acesso',{},{LF_CENTRAL_WHATSAPP_PILOTO_NUMERO_SERVICO:''})).c,404)
 const id=evento(),pergunta='Tem edital de informática no RJ amanhã?'
 for(const x of [{grupo:alheio},{autor:'5511999000333'},{presentes:[numero,'5511999000333']},{protocolo_grupo:'legado'}]){
   const r=await wa('pergunta',{evento:id,autor:numero,pergunta,presentes:[numero],...x})
   assert.ok(r.c===404||r.j.ignorar)
 }
 assert.equal(catalogo,0)
 // Uma leitura privada do painel já consumiu a cota de 1: WhatsApp não chama o catálogo.
 const eventoPrivado=evento()
 await q(`insert into licitaflow_central.leituras_privadas_uso(assistente_id,participante,evento,dia)
  select id,$3,$4,(now() at time zone 'America/Sao_Paulo')::date from licitaflow_central.assistentes
  where org_id=$1 and empresa_id=$2`,[a.org,a.empresa,a.uid,eventoPrivado])
 const comCotaConsumida=await wa('pergunta',{evento:evento(),autor:numero,pergunta,presentes:[numero]})
 assert.ok(comCotaConsumida.c===404||comCotaConsumida.j.ignorar)
 assert.equal(catalogo,0)
 // Limpeza apenas da leitura sintética, para exercitar entrega e cota do fluxo normal abaixo.
 await q('delete from licitaflow_central.leituras_privadas_uso where evento=$1',[eventoPrivado])
 await q('update licitaflow_central.assistentes set limite_diario=3 where empresa_id=$1',[a.empresa])
 const idProvedor=evento(), jid=n=>n+'@s.whatsapp.net'
 let envios=0
 const textos=[]
 const relay=criarRelayCentral({grupo,servico:numeroServico,token:chave,identidade:async()=>jid(numeroServico),
  consultar:async()=>({id:grupo,size:2,participants:[{id:jid(numero)},{id:jid(numeroServico)}]}),
  chamar:async (envelope,token)=>{
   assert.equal(token,chave)
   const {acao,...dados}=envelope
   return (await req(acao,dados)).j
  },
  enviar:async (rota,corpo)=>{
   envios++;assert.equal(rota,'message/sendText/'+instancia);assert.equal(corpo.number,grupo)
   textos.push(corpo.text)
   return {key:{id:envios===1?idProvedor:evento(),remoteJid:grupo,fromMe:true},status:'PENDING'}
  },
 })
 const upsert={instance:instancia,event:'messages.upsert',data:{messageTimestamp:Date.now()/1000,
  key:{remoteJid:grupo,id,fromMe:false,participant:jid(numero)},message:{conversation:pergunta}}}
 assert.equal(await selecionarEventoConsultora(upsert,relay).executar(),'aceito')
 assert.equal(await selecionarEventoConsultora(upsert,relay).executar(),false)
 assert.equal(envios,1);assert.equal(catalogo,1)
 assert.match(textos[0],/informática/i)
 assert.match(textos[0],/Valor estimado: R\$\s4\.500,00/)
 assert.match(textos[0],/licitaforce\.com\.br\/app\/oportunidades\/12345678000190\/2026\/1/)
 assert.doesNotMatch(textos[0],/pncp\.gov/)
 assert.equal((await tela('status')).j.entregaEm,null)
 const valida=()=>wa('validar_envio',{evento:id})
 const enviarRecibo=(autor,extra={},e={})=>wa('recibo',{evento:id,id:idProvedor,autor,estado:'entrega',
   em:new Date().toISOString(),...extra},e)
 const prova={confirmacao_recibo:'destinatario-confirmado-v1',destinatario:numero}
 const recibos={LF_CENTRAL_WHATSAPP_RECIBO_INDIVIDUAL:'1'}
 assert.equal((await enviarRecibo(numero,prova)).c,404) // Evolution 2.3.8 sem recibo individual no runtime.
 assert.equal((await enviarRecibo(numero,{},recibos)).c,404)
 assert.equal((await enviarRecibo('5511999000333',prova,recibos)).c,404)
 assert.equal((await enviarRecibo(numero,{...prova,destinatario:numeroServico},recibos)).c,404)
 assert.equal((await tela('status')).j.entregaEm,null)
 assert.equal((await enviarRecibo(numero,prova,recibos)).j.ok,true) // prova sintética de transporte futuro.
 assert.ok(Date.parse((await tela('status')).j.entregaEm)>0)
 const seguir=conversation=>({...upsert,data:{...upsert.data,key:{...upsert.data.key,id:evento()},message:{conversation}}})
 const seguimento=seguir('E até R$ 5 mil?')
 assert.equal(await selecionarEventoConsultora(seguimento,relay).executar(),'aceito')
 assert.equal(envios,2);assert.equal(catalogo,2)
 assert.match(textos[1],/informática.*RJ.*5\.000,00/)
 assert.equal(await selecionarEventoConsultora(seguir('Central: repita o link oficial da primeira opção'),relay).executar(),'aceito')
 assert.equal(envios,3);assert.equal(catalogo,2)
 assert.match(textos[2],/https:\/\/pncp\.gov\.br\/app\/editais\/12345678000190\/2026\/1/)
 const limite=await wa('pergunta',{evento:evento(),autor:numero,pergunta,presentes:[numero]})
 assert.ok(limite.c===404||limite.j.ignorar);assert.equal(catalogo,2)
 const linhas=async tabela=>(await q('select count(*)::int n from licitaflow_central.'+tabela))[0].n
 const [{id:assistenteOutro}]=await q("insert into licitaflow_central.assistentes(org_id,empresa_id,nome) values($1,$2,'Outros') returning id",[outro.org,outro.empresa])
 const [{id:conectorOutro}]=await q("insert into licitaflow_central.conectores(assistente_id,org_id,empresa_id,instancia,grupo,segredo_sha256,expira_em) values($1,$2,$3,$4,$5,sha256(convert_to('sintetico','UTF8')),now()+interval '1 hour') returning id",[assistenteOutro,outro.org,outro.empresa,instancia,alheio])
 await q("insert into licitaflow_central.contextos(conector_id,usuario,ator,dados,expira) values($1,$2,$3,'{}',now()+interval '1 hour')",[conectorOutro,outro.uid,'a'.repeat(64)])
 assert.equal(await linhas('contextos'),2)
 assert.equal((await master('revogar')).c,200)
 assert.equal((await valida()).c,404)
 assert.equal((await enviarRecibo(numero)).c,404)
 assert.equal(await linhas('contextos'),1)
 assert.equal((await q('select conector_id from licitaflow_central.contextos'))[0].conector_id,conectorOutro)
 assert.equal((await q('select consultora_acesso($1) is not null ok',[alheio]))[0].ok,true)
 assert.equal((await q("select count(*)::int n from licitaflow_central.limite_plano where plano='trial'"))[0].n,0)
 assert.equal((await master('autorizar',{expira})).c,200)
 assert.equal((await master('vincular')).c,200)
 const revisaoNova=await wa('pergunta',{evento:evento(),autor:numero,pergunta,presentes:[numero]})
 assert.ok(revisaoNova.c===404||revisaoNova.j.ignorar)
 assert.equal(catalogo,2)
 // Autorização contínua: só o Master, sem prazo curto, com a cota da empresa e memória do assunto.
 livre=true
 assert.equal((await master('autorizar_continuo')).c,409) // sem a migração candidata, nada muda
 await db.exec(readFileSync('docs/candidatos/whatsapp-autorizacao-continua.sql','utf8'))
 assert.equal((await master('autorizar_continuo')).c,409) // ainda há uma autorização temporária aberta
 assert.equal((await master('revogar')).c,200)
 cred.auth=false
 assert.equal((await master('autorizar_continuo')).c,403)
 cred.auth=true
 assert.equal((await master('autorizar_continuo',{usuario:outro.uid})).c,409)
 assert.equal((await master('autorizar_continuo')).c,200)
 await assert.rejects(q("update licitaflow_central.piloto_whatsapp_individual set expira=criado+interval '30 days'"))
 await q('update licitaflow_central.assistentes set limite_diario=14 where empresa_id=$1',[a.empresa])
 assert.equal((await master('vincular')).c,200)
 const continuo=await tela('status')
 assert.equal(continuo.j.estado,'vinculado')
 assert.ok(Date.parse(continuo.j.expiraEm)>Date.now()+99*365*86400000)
 const conversaLivre=criarRelayCentral({grupo,servico:numeroServico,token:chave,conversaLivre:true,identidade:async()=>jid(numeroServico),
  consultar:async()=>({id:grupo,size:2,participants:[{id:jid(numero)},{id:jid(numeroServico)}]}),
  chamar:async ({acao,...dados})=>(await req(acao,dados)).j,
  enviar:async (_rota,corpo)=>{textos.push(corpo.text);return {key:{id:evento(),remoteJid:grupo,fromMe:true},status:'PENDING'}}})
 const dizer=async frase=>{
  assert.equal(await selecionarEventoConsultora(seguir(frase),conversaLivre).executar(),'aceito',frase)
  return textos.at(-1)
 }
 assert.match(await dizer('Oi, bom dia!'),/Olá!/)
 assert.equal(buscasLivres.length,0)
 assert.match(await dizer('tem alguma licitação de cadeira de escritório em Curitiba essa semana?'),/cadeira de escritório/)
 assert.deepEqual(buscasLivres.at(-1),{termo:'cadeira de escritório',municipio:'Curitiba',uf:'PR',dia:4})
 await dizer('e em MG?')
 assert.deepEqual(buscasLivres.at(-1),{termo:'cadeira de escritório',uf:'MG',dia:4})
 await dizer('acima de 100 mil')
 await dizer('até 20 mil')
 assert.deepEqual(buscasLivres.at(-1),{termo:'cadeira de escritório',uf:'MG',dia:4,max:20000})
 assert.match(await dizer('obrigado'),/Por nada/)
 assert.match(await dizer('me manda o link do primeiro'),/https:\/\/licitaforce\.com\.br\/app\/oportunidades\/12345678000190\/2026\/1/)
 assert.match(await dizer('minhas certidões vencidas'),/licitaforce\.com\.br\/app\/agentes\/whatsapp\?assistente=certidoes/)
 assert.equal(buscasLivres.length,4)
 assert.match(await dizer('qual a previsão do tempo?'),/Não entendi/)
 await dizer('agora só dispensa')
 assert.deepEqual(buscasLivres.at(-1),{termo:'cadeira de escritório',uf:'MG',dia:4,max:20000,modalidade:8})
 assert.equal((await q("select licitaflow_central.filtros_memoria('oportunidades',$1) v",[{termo:'cpf 12345678900',municipio:'<b>x',uf:'MG'}]))[0].v.termo,undefined)
 assert.equal((await q("select licitaflow_central.filtros_memoria('precos',$1) v",[{termo:'mouse'}]))[0].v.termo,undefined)
 // Segmento: palavras-chave da empresa do grupo, nunca de outra; o assunto continua na conversa.
 await q('update licitaflow_central.assistentes set limite_diario=limite_diario+4 where empresa_id=$1',[a.empresa])
 assert.match(await dizer('Quais oportunidades tem para a semana que vem dentro do meu segmento?'),/Ainda não sei o que a sua empresa vende/)
 await q("update public.empresas set palavras_chave=array['toner','papel A4'] where id=$1",[a.empresa])
 await q("update public.empresas set palavras_chave=array['ALHEIA'] where id<>$1",[a.empresa])
 assert.match(await dizer('Quais oportunidades tem para a semana que vem dentro do meu segmento?'),/para seu segmento[^]*palavras-chave da empresa: toner, papel A4\./)
 assert.deepEqual(buscasLivres.at(-1),{termo:'toner; papel A4',dia:2})
 await dizer('e em MG?')
 assert.deepEqual(buscasLivres.at(-1),{termo:'toner; papel A4',dia:2,uf:'MG'})
 await dizer('cadeira de escritório em SP')
 await dizer('e no PR?')
 assert.equal(await selecionarEventoConsultora(seguir('e em SP?'),conversaLivre).executar(),false) // cota do dia: 3 do teste temporário + 11 desta conversa
 // Canal direto: a Evolution hospedada chama /api/push e o site responde, sem ponte.
 {
  const {cifrar}=await import('../server/asaas.js'), {senhaWhatsappDireto}=await import('../server/whatsappDireto.mjs')
  await q("update licitaflow_central.assistentes set limite_diario=limite_diario+3 where empresa_id=$1",[a.empresa])
  const ambiente=ambienteIA
  const linha={ativo:true,url:'https://zap.teste.invalid',instancia,chave_cifrada:cifrar('chave-evolution-teste',{...process.env,...ambiente})}
  const enviados=[];envios=enviados;let membros=[{id:jid(numero)},{id:jid(numeroServico)}]
  const viaEvolution=async (url,opt)=>{
   const u=new URL(url)
   if(u.hostname==='teste.invalid'&&u.pathname==='/rest/v1/whatsapp_config')return Response.json([linha])
   if(u.hostname==='generativelanguage.googleapis.com'){
    assert.equal(opt.headers['x-goog-api-key'],'chave-gemini-de-teste-0001');pedidosIA.push(opt.body)
    if(demora)await new Promise(r=>setTimeout(r,demora))
    if(falhas.length)return falhas.shift()()
    if(iaFora)return Response.json({error:{message:'overloaded'}},{status:503})
    // Cada passo do roteiro é o texto final ou as ferramentas que a IA pediria, vendo o que recebeu.
    let passo=roteiro.shift();try{if(typeof passo==='function')passo=passo(JSON.parse(opt.body))}catch(e){erroRoteiro=e;throw e}
    assert.ok(passo,'IA chamada fora do roteiro')
    return Response.json({modelVersion:'gemini-3.8-flash',candidates:[{finishReason:'STOP',content:{role:'model',parts:typeof passo==='string'?[{text:passo}]:passo.map(([name,args])=>({functionCall:{name,args}}))}}],usageMetadata:{promptTokenCount:50,candidatesTokenCount:20}})
   }
   if(u.hostname.endsWith('pncp.gov.br')&&editalPdf){
    if(u.pathname.endsWith('/arquivos'))return Response.json([{titulo:'Edital',tipoDocumentoNome:'Edital',url:'https://pncp.gov.br/arq/1',statusAtivo:true}])
    if(u.pathname==='/arq/1')return new Response(editalPdf)
    return Response.json({objetoCompra:'x'})
   }
   if(u.hostname!=='zap.teste.invalid')return fetcher(url,opt)
   assert.equal(opt.headers.apikey,'chave-evolution-teste')
   if(ligado){
    if(u.pathname.startsWith('/group/findGroupInfos'))return Response.json({id:alheio,size:2,participants:[{id:jid('5511999000333')},{id:jid(numeroServico)}]})
    if(u.pathname.startsWith('/message/')){const b=JSON.parse(opt.body);assert.equal(b.number,alheio);enviados.push(b.text);return Response.json({key:{id:'3EB0'+randomUUID().replaceAll('-','').toUpperCase().slice(0,18),remoteJid:alheio,fromMe:true},status:'PENDING'})}
   }
   if(u.pathname.startsWith('/group/findGroupInfos'))return Response.json({id:grupo,size:membros.length,participants:membros})
   if(u.pathname.startsWith('/instance/fetchInstances'))return Response.json([{name:instancia,connectionStatus:'open',ownerJid:jid(numeroServico)}])
   assert.ok(u.pathname.startsWith('/message/sendText/'))
   const b=JSON.parse(opt.body);assert.equal(b.number,grupo);enviados.push(b.text)
   return Response.json({key:{id:'3EB0'+randomUUID().replaceAll('-','').toUpperCase().slice(0,18),remoteJid:grupo,fromMe:true},status:'PENDING'})
  }
  const direto=criarHandler({fetcher:viaEvolution,pesquisarCatalogo})
  const receber=async (ev,senha=senhaWhatsappDireto(servico,instancia))=>{
   let saida;const res={setHeader(){},status(c){return {json(j){saida={c,j};return saida}}}}
   Object.assign(process.env,{...env,...ambiente,SUPABASE_URL:'https://teste.invalid',SUPABASE_ANON_KEY:'anon-sintetico',SUPABASE_SERVICE_ROLE_KEY:servico})
   try{await direto({method:'POST',headers:{'x-lf-whatsapp':senha},body:ev},res);return saida}
   finally{for(const k of Object.keys(process.env))if(!Object.hasOwn(ambienteInicial,k))delete process.env[k];Object.assign(process.env,ambienteInicial)}
  }
  assert.equal((await receber(seguir('Oi'),'f'.repeat(64))).c,403)
  assert.equal((await receber(seguir('Oi'),'')).c,403)
  assert.equal((await receber({...seguir('Oi'),instance:'outra'})).c,403)
  assert.equal(enviados.length,0)
  porCanalDireto=async t=>{const r=await receber(seguir(t));if(erroRoteiro)throw erroRoteiro;return {resultado:r.j.resultado,texto:enviados.at(-1)}}
  receberDireto=async ev=>{const n=enviados.length,r=await receber(ev);return {resultado:r.j.resultado,texto:enviados[n]??null}}
  const oi=seguir('Oi')
  assert.equal((await receber(oi)).j.resultado,'respondida');assert.match(enviados.at(-1),/Olá/)
  const doCelular={...seguir('tem edital de cadeira em MG?')}
  doCelular.data={...doCelular.data,key:{...doCelular.data.key,id:'3A'+'B'.repeat(18),fromMe:true,participant:jid(numeroServico)}}
  assert.equal((await receber(doCelular)).j.resultado,'respondida')
  assert.equal(enviados.length,2)
  const eco={...oi,data:{...oi.data,message:{conversation:enviados[0]},key:{...oi.data.key,id:'3EB0'+'A'.repeat(18),fromMe:true}}}
  assert.equal((await receber(eco)).j.resultado,'ignorado')
  const alheia=seguir('Oi');alheia.data={...alheia.data,key:{...alheia.data.key,remoteJid:alheio}}
  assert.equal((await receber(alheia)).j.resultado,'ignorado')
  assert.equal(enviados.length,2)
  membros=[...membros,{id:jid('5511999000333')}]
  assert.equal((await receber(seguir('Oi'))).j.resultado,'audiencia_inicial')
  assert.match(enviados.at(-1),/duas pessoas/)
  membros=membros.slice(0,2)
  assert.equal((await receber(seguir('Oi'))).j.resultado,'respondida')
  const antes=enviados.length
  assert.notEqual((await receber(seguir('Oi'))).j.resultado,'respondida') // cota do dia
  assert.equal(enviados.length,antes+1);assert.match(enviados.at(-1),/limite de perguntas de hoje acabou, ou falta um ajuste/)
  linha.ativo=false
  assert.equal((await receber(seguir('Oi'))).j.resultado,'desligado');assert.equal(enviados.length,antes+1)
  linha.ativo=true
  assert.equal((await tela('pausar')).j.estado,'pausado')
  assert.equal((await receber(seguir('Oi'))).c,200);assert.match(enviados.at(-1),/autorização neste grupo não está ativa/)
  assert.equal((await tela('retomar')).j.estado,'vinculado')
  // A mesma mensagem respondida por outra entrega (ponte ou outra instância do site) não gera aviso de falha.
  await q('update licitaflow_central.assistentes set limite_diario=60 where empresa_id=$1',[a.empresa])
  // O quadro do grupo ajusta o assistente certo e desfaz a configuração que bloqueia as respostas.
  const doGrupo=(x={})=>req('wpp_central_piloto_individual',{org:a.org,origem:'master_whatsapp',operacao:'assistente',...x})
  await q("update licitaflow_central.assistentes set proativas=true,ferramentas=ferramentas||array['notificacao_proativa'] where empresa_id=$1",[a.empresa])
  assert.equal((await receber(seguir('Oi'))).j.resultado,'limite');assert.match(enviados.at(-1),/falta um ajuste/)
  const visto=(await doGrupo()).j
  assert.equal(visto.assistente.proativas,true);assert.equal(visto.assistente.limite,60);assert.ok(visto.assistente.hoje>0)
  assert.equal(visto.piloto.estado,'indisponivel')
  for(const limite of [0,61,'20',1.5])assert.equal((await doGrupo({limite})).c,400)
  cred.auth=false;assert.equal((await doGrupo({limite:50})).c,403);cred.auth=true
  // Outra conta com grupo: só o assistente dela muda. Conta sem grupo continua recusada.
  assert.equal((await doGrupo({limite:50,org:outro.org})).j.assistente.limite,50)
  assert.equal((await q('select limite_diario n from licitaflow_central.assistentes where empresa_id=$1',[a.empresa]))[0].n,60)
  assert.equal((await doGrupo({limite:15,org:outro.org})).j.assistente.limite,15)
  assert.equal((await doGrupo({limite:50,org:randomUUID()})).c,409)
  const salvo=(await doGrupo({limite:60})).j
  assert.equal(salvo.assistente.proativas,false);assert.equal(salvo.assistente.oportunidades,true);assert.equal(salvo.piloto.estado,'vinculado')
  assert.equal((await q('select limite_diario n from licitaflow_central.assistentes where id=$1',[assistenteOutro]))[0].n,15)
  assert.equal((await receber(seguir('Oi'))).j.resultado,'respondida')
  const dobrada=seguir('Oi'), quantos=enviados.length
  assert.equal(await selecionarEventoConsultora(dobrada,conversaLivre).executar(),'aceito')
  assert.equal((await receber(dobrada)).j.resultado,'repetida')
  assert.equal((await receber(dobrada)).j.resultado,'repetida')
  assert.equal(enviados.length,quantos)
  // Outra conta, sem mexer em variáveis: um botão no Master liga o grupo dela, e cada grupo só enxerga a própria conta.
  {
   const outraConta=(operacao,x={})=>req('wpp_central_piloto_individual',{org:outro.org,origem:'master_whatsapp',operacao,...x})
   const alvo=async t=>{const e=seguir(t);e.data={...e.data,key:{...e.data.key,remoteJid:alheio,participant:jid('5511999000333')}};const n=enviados.length,r=await receber(e);if(erroRoteiro)throw erroRoteiro;return {resultado:r.j.resultado,texto:enviados.slice(n).at(-1)}}
   const [antesA]=await q('select * from licitaflow_central.piloto_whatsapp_individual where grupo=$1',[grupo])
   await q("update licitaflow_central.assistentes set status='ativo',proativas=true,ferramentas=array['oportunidades','notificacao_proativa'] where empresa_id=$1",[outro.empresa])
   await q('delete from public.consultora_grupos where org_id=$1',[outro.org])
   // O conector sintético do outro grupo só existe para provar que a memória de terceiros é preservada.
   await q('update licitaflow_central.conectores set revogado_em=now() where id=$1',[conectorOutro])
   cred.auth=false;assert.equal((await outraConta('ligar')).c,403);cred.auth=true
   await q("update public.profiles set telefone=null where id=$1",[outro.uid])
   assert.match((await outraConta('ligar')).j.error,/Falta o celular/)
   await q("update public.profiles set telefone='5511999000333' where id=$1",[outro.uid])
   ligado=true
   assert.equal((await alvo('Oi')).resultado,'ignorado')
   const r=await outraConta('ligar');assert.equal(r.c,200,JSON.stringify(r.j));assert.equal(r.j.estado,'vinculado')
   assert.equal((await outraConta('ligar')).j.estado,'vinculado')
   const oi2=await alvo('Oi');assert.equal(oi2.resultado,'respondida');assert.match(oi2.texto,/Olá/)
   assert.equal((await alvo('tem edital de cadeira em MG?')).resultado,'respondida')
   assert.equal((await outraConta('pausar')).j.estado,'pausado')
   assert.notEqual((await alvo('Oi')).resultado,'respondida')
   assert.equal((await outraConta('ligar')).j.estado,'vinculado')
   assert.equal((await outraConta('revogar')).c,200)
   assert.notEqual((await alvo('Oi')).resultado,'respondida')
   assert.equal((await outraConta('ligar')).j.estado,'vinculado')
   assert.equal((await alvo('Oi')).resultado,'respondida')
   assert.equal((await outraConta('revogar')).c,200)
   ligado=false
   await q('update licitaflow_central.conectores set revogado_em=null where id=$1',[conectorOutro])
   assert.deepEqual((await q('select * from licitaflow_central.piloto_whatsapp_individual where grupo=$1',[grupo]))[0],antesA)
   assert.equal((await receber(seguir('Oi'))).j.resultado,'respondida')
   console.log('PASS ligar pelo Master: outra conta, sem variáveis, com recusa explicada, pausa, revogação e isolamento')
  }
  console.log('PASS canal direto: senha, resposta sem ponte, celular do próprio número, eco ignorado, participantes, cota e pausa com aviso')
 }
 // Dados da empresa: nascem desligados, só o Master liga, e nunca saem de outra empresa.
 {
  const dados=(assunto,autorizado)=>tela('dados').then(async r=>assunto?req('wpp_central_piloto_individual',{org:a.org,origem:'master_whatsapp',operacao:'dados',assunto,autorizado}):r)
  assert.equal((await dados()).c,409) // sem a migração, nada muda
  assert.match(await dizer('Qual empresa está no LicitaForce'),/Não consegui consultar/)
  assert.match(await dizer('quantas empresas tem no LicitaForce?'),/Não consegui consultar/)
  await db.exec(readFileSync('docs/candidatos/whatsapp-dados-empresa.sql','utf8'))
  const [{hoje}]=await q("select (now() at time zone 'America/Sao_Paulo')::date::text hoje")
  for(const [o,e,s] of [[a.org,a.empresa,'nossa'],[outro.org,outro.empresa,'ALHEIA']]){
   await q("insert into public.documentos(org_id,empresa_id,categoria,nome,validade) values($1,$2,'certidao',$3,$4::date-3),($1,$2,'certidao',$5,$4::date+10)",[o,e,'FGTS '+s,hoje,'CNDT '+s])
   const [{id:pr}]=await q("insert into public.processos(org_id,empresa_id,objeto,etapa) values($1,$2,$3,'proposta') returning id",[o,e,'Cadeiras '+s])
   await q("insert into public.prazos(org_id,empresa_id,processo_id,tipo,titulo,data_hora) values($1,$2,$3,'proposta',$4,now()+interval '2 days')",[o,e,pr,'Enviar proposta '+s])
   const [{id:ct}]=await q("insert into public.contratos(org_id,empresa_id,numero) values($1,$2,'1') returning id",[o,e])
   await q("insert into public.faturas(org_id,contrato_id,valor,status,data_emissao,data_pagamento) values($1,$2,$3,'paga',$4,$4)",[o,ct,s==='nossa'?1500:99999,hoje])
  }
  const modulos=['documentos','prazos','processos','financeiro']
  await q("update public.plataforma_modulos set estado='liberado' where id=any($1)",[modulos])
  assert.match(await dizer('minhas certidões vencidas'),/assistente=certidoes/) // desligado: só o painel
  cred.auth=false;assert.equal((await dados('certidoes',true)).c,403);cred.auth=true
  assert.equal((await dados('senhas',true)).c,409)
  assert.equal((await dados('certidoes','sim')).c,400)
  const lista=(await dados()).j.dados
  assert.deepEqual(lista.map(d=>[d.assunto,d.autorizado,d.disponivel]),[['certidoes',false,true],['agenda',false,true],['processos',false,true],['projecoes',false,true]])
  for(const k of ['certidoes','agenda','processos','projecoes'])assert.equal((await dados(k,true)).j.dados.find(d=>d.assunto===k).autorizado,true)
  const vencidas=await dizer('minhas certidões vencidas')
  assert.match(vencidas,/1 certidão vencida\.[^]*FGTS nossa · venceu em/);assert.doesNotMatch(vencidas,/CNDT/)
  const respostas=[vencidas,await dizer('quais certidões estão vencendo?'),await dizer('minha agenda'),await dizer('meus processos'),await dizer('quanto faturei?')]
  assert.match(respostas[1],/CNDT nossa · vale até/);assert.match(respostas[2],/1 compromisso nos próximos 7 dias[^]*Enviar proposta nossa/)
  assert.match(respostas[3],/1 processo ativo: 1 em proposta[^]*Cadeiras nossa/);assert.match(respostas[4],/Recebido: R\$\s1\.500,00/)
  for(const t of respostas)assert.doesNotMatch(t,/ALHEIA|99\.999/)
  assert.match(await dizer('o que tenho hoje?'),/Não há compromissos hoje/)
  await q("update public.memberships set papel='membro' where org_id=$1 and user_id=$2",[a.org,a.uid]) // papel perdido vale na hora
  assert.match(await dizer('quanto faturei?'),/abra seu painel/)
  await q("update public.memberships set papel='owner' where org_id=$1 and user_id=$2",[a.org,a.uid])
  await dados('agenda',false)
  assert.match(await dizer('minha agenda'),/abra seu painel/)
  const [{n:contas}]=await q('select count(*)::int n from public.organizations')
  assert.match(await dizer('quantas empresas tinha no LicitaForce?'),new RegExp(contas+' contas de clientes'))
  for(const [o,s] of [[a.org,'NOSSA'],[outro.org,'ALHEIA']])await q("update public.empresas set razao_social='Empresa '||$2||' '||left(id::text,8) where org_id=$1",[o,s])
  const nomes=await q('select org_id,razao_social nome from public.empresas where org_id=any($1)',[[a.org,outro.org]])
  const minhas=await dizer('Quero saber qual empresa minha está no sistema')
  assert.match(minhas,/ligada a este grupo[^]*Na plataforma inteira há \d+ empresas/)
  for(const e of nomes)assert.equal(minhas.includes(e.nome),e.org_id===a.org,e.nome)
  await q('delete from public.platform_admins where user_id=$1',[a.uid])
  assert.doesNotMatch(await dizer('Qual empresa está no LicitaForce'),/plataforma inteira/)
  assert.match(await dizer('quantas empresas tem no LicitaForce?'),/restritos à administração/)
  await q('insert into public.platform_admins(user_id) values($1)',[a.uid])
  await dizer('tem edital de toner no Comprasnet em SP?');await dizer('quais são os valores delas?')
  assert.deepEqual(buscasLivres.at(-1),{termo:'toner',uf:'SP',portal:'comprasnet'})
  const [acl]=await q("select has_function_privilege('anon','public.central_whatsapp_dados(text,uuid,text,text)','execute') a,has_function_privilege('authenticated','public.central_whatsapp_dados(text,uuid,text,text)','execute') b,has_function_privilege('anon','public.master_central_whatsapp_dados(uuid,uuid,uuid,text,boolean)','execute') c,has_table_privilege('service_role','licitaflow_central.whatsapp_dados_permitidos','select') d")
  assert.deepEqual(acl,{a:false,b:false,c:false,d:false})
  console.log('PASS dados da empresa: desligados por padrão, liberação do Master, isolamento, papel, contagem só para Master')
 }
 // IA conduzindo a conversa: ferramentas reais, memória, permissões do Master e ação só depois do "sim".
 {
  const {cifrar}=await import('../server/iaCliente.js')
  const grupoMaster=()=>req('wpp_central_piloto_individual',{org:a.org,origem:'master_whatsapp',operacao:'assistente'}).then(r=>r.j)
  const estadoIA=async()=>(await grupoMaster()).ia.estado
  const liberar=(assunto,autorizado)=>req('wpp_central_piloto_individual',{org:a.org,origem:'master_whatsapp',operacao:'dados',assunto,autorizado})
  const folga=()=>q("update licitaflow_central.interacoes set dia_brasilia=dia_brasilia-1 where empresa_id=$1",[a.empresa])
  await q('update licitaflow_central.assistentes set limite_diario=60 where empresa_id=$1',[a.empresa])
  const frase='tô pensando em expandir, me ajuda a achar coisa boa ali por Minas'
  assert.match((await porCanalDireto(frase)).texto,/Não entendi/)
  assert.equal(await estadoIA(),'sem_conexao')
  await q("insert into public.ia_chaves_agentes(provedor,cifrada,final,modelo,modelos,disponiveis,ativa,limite_mensal) values('google',$1,'0001','gemini-3.8-flash',array['gemini-3.8-flash'],array['gemini-3.8-flash'],true,100)",[cifrar('chave-gemini-de-teste-0001',servico)])
  assert.equal(await estadoIA(),'nao_liberada')
  assert.match((await porCanalDireto(frase)).texto,/Não entendi/);assert.equal(pedidosIA.length,0)
  await q("insert into public.ia_gemini_clientes(org_id,destino) values($1,'agentes')",[a.org])
  const semSql=await grupoMaster()
  assert.equal(semSql.ia.estado,'ligada');assert.equal(semSql.recebidas,null)

  // Sem o SQL novo a conversa já funciona, com memória curta; ações ficam indisponíveis.
  roteiro=['Boa tarde! Tudo certo por aí?'];assert.match((await porCanalDireto('boa tarde')).texto,/^Boa tarde! Tudo certo por aí\?/)
  roteiro=[c=>{assert.match(JSON.stringify(c.contents),/boa tarde[^]*Tudo certo por aí[^]*bem também/);return 'Que bom!'}]
  assert.match((await porCanalDireto('bem também')).texto,/Que bom/)

  const sql=readFileSync('docs/candidatos/whatsapp-conversa-ia.sql','utf8')
  await db.exec(sql);await db.exec(sql) // pode ser aplicado de novo
  await q("update licitaflow_central.assistentes set personalidade='Fale como a Bia, objetiva.' where empresa_id=$1",[a.empresa])
  await folga()
  // O diálogo pedido: cumprimento, período, estado, troca de estado e funil.
  roteiro=[c=>{assert.match(c.systemInstruction.parts[0].text,/Fale como a Bia/);assert.match(c.systemInstruction.parts[0].text,/toner/);return 'Boa tarde! Quer que eu veja as licitações de amanhã no seu segmento?'}]
  await porCanalDireto('Boa tarde!')
  const resultado=c=>c.contents.at(-1).parts.map(p=>p.functionResponse.response.resultado)
  roteiro=[[['buscar_oportunidades',{segmento_da_empresa:true,periodo:'amanha',uf:'RJ'}]],c=>{const [r]=resultado(c);assert.equal(r.total,1);assert.equal(r.mostrando[0].ref,'O1');return 'Achei uma: *Equipamentos de informática*\n'+r.mostrando[0].link+'\nhttps://golpe.example/x'}]
  const rj=await porCanalDireto('isso, mas só no Rio de Janeiro')
  assert.deepEqual(buscasLivres.at(-1),{termo:'toner; papel A4',uf:'RJ',dia:1})
  assert.match(rj.texto,/licitaforce\.com\.br\/app\/oportunidades\/12345678000190\/2026\/1/);assert.doesNotMatch(rj.texto,/golpe/)
  roteiro=[c=>{const props=JSON.stringify(c.tools);assert.match(props,/data_inicial/);return [['buscar_oportunidades',{uf:'RJ',data_inicial:'2099-01-01',data_final:'2099-01-31'}]]},c=>{assert.equal(resultado(c)[0].periodo_consultado,'01/01/2099 a 31/01/2099');return 'Em janeiro há uma.'}]
  assert.match((await porCanalDireto('e para janeiro?')).texto,/janeiro/)
  assert.deepEqual(buscasLivres.at(-1),{uf:'RJ',de:'2099-01-01',ate:'2099-01-31'})
  // Duas buscas no mesmo pedido.
  roteiro=[[['buscar_oportunidades',{segmento_da_empresa:true,periodo:'amanha',uf:'SP'}],['buscar_oportunidades',{segmento_da_empresa:true,periodo:'amanha',uf:'MG'}]],c=>{assert.equal(resultado(c).length,2);assert.match(JSON.stringify(c.contents),/Rio de Janeiro/);return 'Em SP e MG há uma em cada.'}]
  await porCanalDireto('e em São Paulo e Minas?')
  assert.deepEqual(buscasLivres.slice(-2).map(b=>b.uf),['SP','MG'])
  // Funil: a mesma mensagem não prepara e executa; sem "sim" nada muda.
  const noFunil=async()=>(await q("select org_id,empresa_id,created_by,etapa from public.processos where pncp_controle=$1",[compra.controle]))
  roteiro=[[['colocar_no_funil',{refs:['O1']}],['executar_acao_confirmada',{}]],c=>{const r=resultado(c);assert.equal(r[0].nada_foi_feito_ainda,true);assert.match(r[1].erro,/ainda não confirmou/);return 'Coloquei no funil!'}]
  assert.match((await porCanalDireto('coloca essa no meu funil')).texto,/^Ainda não fiz[^]*Posso fazer\?/)
  assert.equal((await noFunil()).length,0)
  roteiro=[[['executar_acao_confirmada',{}]],c=>{assert.match(resultado(c)[0].erro,/não confirmou/);return 'Certo, espero.'}]
  await porCanalDireto('não, espera um pouco');assert.equal((await noFunil()).length,0)
  roteiro=[[['executar_acao_confirmada',{}]],c=>{assert.equal(resultado(c)[0].feitos[0].situacao,'feito agora');return 'Pronto, adicionei ao funil.'}]
  assert.equal((await porCanalDireto('pode sim')).texto.replace(/\u2060/g,''),'Pronto, adicionei ao funil.')
  assert.deepEqual(await noFunil(),[{org_id:a.org,empresa_id:a.empresa,created_by:a.uid,etapa:'captacao'}])
  roteiro=[[['executar_acao_confirmada',{}]],c=>{assert.match(resultado(c)[0].erro,/Não há ação/);return 'Já está lá.'}]
  await porCanalDireto('sim');assert.equal((await noFunil()).length,1)
  // Oferta feita só em texto e aceita com "sim": inclui na hora, em vez de só preparar e dizer que fez.
  await q('delete from public.processos where pncp_controle=$1',[compra.controle])
  roteiro=['O link é https://licitaforce.com.br/app/oportunidades/12345678000190/2026/1\nQuer que eu prepare a inclusão desta oportunidade no seu funil para não perder o prazo?'];await porCanalDireto('e quanto tempo?')
  roteiro=[[['colocar_no_funil',{refs:['O1']}]],c=>{const [r]=resultado(c);assert.equal(r.feitos[0].situacao,'feito agora');assert.match(r.ver_em,/processos$/);return 'Prontinho! Já coloquei no seu funil.'}]
  assert.equal((await porCanalDireto('Sim, pode fazer.')).texto.replace(/\u2060/g,''),'Prontinho! Já coloquei no seu funil.')
  assert.equal((await noFunil()).length,1)
  // A modalidade vem do catálogo: corrige o que entrou como "outra" e vale para as próximas inclusões.
  const modalidade=async()=>(await q('select modalidade from public.processos where pncp_controle=$1',[compra.controle]))[0].modalidade
  const noCatalogo=(c,m)=>q("insert into public.oportunidades_indice(controle,modalidade,objeto,orgao_cnpj,orgao_nome,uf,portal_id,compra) values($1,$2,'x','12345678000190','x','RJ','x','{}')",[c,m])
  await noCatalogo(compra.controle,8)
  await q("insert into public.processos(org_id,empresa_id,objeto,pncp_controle,modalidade) values($1,$2,'Incluído à mão',$3,'outra')",[a.org,a.empresa,'12345678000190-1-000777/2026'])
  await noCatalogo('12345678000190-1-000777/2026',6)
  assert.equal(await modalidade(),'outra')
  const sqlModalidade=readFileSync('supabase/migrations/20261225140000_modalidade_whatsapp.sql','utf8')
  await db.exec(sqlModalidade);await db.exec(sqlModalidade)
  assert.equal(await modalidade(),'dispensa')
  assert.equal((await q("select modalidade from public.processos where pncp_controle='12345678000190-1-000777/2026'"))[0].modalidade,'outra') // só mexe no que a Consultora incluiu
  await q('delete from public.processos where pncp_controle=any($1)',[[compra.controle,'12345678000190-1-000777/2026']])
  await q('update public.oportunidades_indice set modalidade=6 where controle=$1',[compra.controle])
  roteiro=['Quer que eu coloque *Equipamentos de informática* no seu funil?'];await porCanalDireto('e essa?')
  roteiro=[[['colocar_no_funil',{refs:['O1']}]],'Pronto, coloquei no seu funil.'];await porCanalDireto('sim')
  assert.equal(await modalidade(),'pregao_eletronico')
  // Vários assuntos juntos, só desta empresa; o que o Master desligou não chega à IA.
  await liberar('agenda',false)
  roteiro=[[['dados_da_empresa',{assunto:'certidoes',filtro:'vencidas'}],['dados_da_empresa',{assunto:'projecoes'}],['dados_da_empresa',{assunto:'agenda'}],['listar_tarefas',{}],['listar_contratos',{}]],
   c=>{const r=resultado(c);assert.match(JSON.stringify(r[0]),/FGTS nossa/);assert.equal(r[1].recebido,1500);assert.equal(r[2].nao_liberado,true);assert.equal(r[3].nao_liberado,true);assert.equal(r[4].contratos.length,1);return 'O FGTS venceu; renove antes de disputar.'}]
  assert.match((await porCanalDireto('como tá minha empresa?')).texto,/FGTS venceu/)
  await liberar('agenda',true)
  roteiro=[[['criar_tarefa',{titulo:'Renovar FGTS',vencimento:'2026-12-28'}]],'Crio a tarefa Renovar FGTS para 28/12?'];await porCanalDireto('me lembra disso dia 28')
  // Papel de leitura vale na hora de executar.
  await q("update public.memberships set papel='leitor' where org_id=$1 and user_id=$2",[a.org,a.uid])
  roteiro=[[['executar_acao_confirmada',{}]],c=>{assert.equal(resultado(c)[0].falhas[0].motivo,'sem permissão');return 'Você não tem permissão para criar tarefas.'}];await porCanalDireto('sim, cria')
  await q("update public.memberships set papel='owner' where org_id=$1 and user_id=$2",[a.org,a.uid])
  assert.equal((await q("select count(*)::int n from public.tarefas where titulo='Renovar FGTS'"))[0].n,0)
  roteiro=[[['criar_tarefa',{titulo:'Renovar FGTS',vencimento:'2026-12-28'}]],'Crio?'];await porCanalDireto('cria a tarefa de novo')
  roteiro=[[['executar_acao_confirmada',{}]],'Tarefa criada.'];await porCanalDireto('👍')
  assert.deepEqual(await q("select org_id,created_by from public.tarefas where titulo='Renovar FGTS'"),[{org_id:a.org,created_by:a.uid}])
  for(const p of pedidosIA)assert.doesNotMatch(p,/ALHEIA|99999/)
  // Dado pessoal vai oculto; senha não vai.
  roteiro=['Anotado.'];await porCanalDireto('meu cpf é 123.456.789-00 e o email x@y.com');assert.doesNotMatch(pedidosIA.at(-1),/456\.789|x@y\.com/)
  const antes=pedidosIA.length;await porCanalDireto('minha senha: abacaxi');assert.equal(pedidosIA.length,antes)
  // Edital ainda não lido: abre os documentos oficiais na hora, a partir da mensagem citada.
  {
   const {PDFDocument}=await import('pdf-lib'),pdf=await PDFDocument.create(),pagina=pdf.addPage()
   pagina.drawText('8. HABILITACAO. Certidao de regularidade do FGTS, CNDT e atestado de capacidade tecnica.',{x:20,y:700,size:9})
   pagina.drawText('Balanco patrimonial do ultimo exercicio e contrato social atualizado.',{x:20,y:680,size:9})
   editalPdf=await pdf.save()
   const ev=seguir('nessa oportunidade, quais são as documentações exigidas?')
   ev.data.message={extendedTextMessage:{text:'nessa oportunidade, quais são as documentações exigidas?',contextInfo:{quotedMessage:{conversation:'1 resultado para RJ\nhttps://licitaforce.com.br/app/oportunidades/99999999000199/2026/7'}}}}
   roteiro=[c=>{assert.match(c.systemInstruction.parts[0].text,/citando esta mensagem[^]*99999999000199/);return [['ler_edital',{link:'https://licitaforce.com.br/app/oportunidades/99999999000199/2026/7',tema:'habilitacao'}]]},
    c=>{const [r]=resultado(c);assert.equal(r.lido,true);assert.equal(r.trechos[0].pagina,1);assert.match(r.trechos[0].texto,/FGTS[^]*Balanco/);return 'Precisa de FGTS, CNDT e atestado (pág. 1).\n'+r.link}]
   const r=await receberDireto(ev);if(erroRoteiro)throw erroRoteiro
   assert.match(r.texto,/FGTS, CNDT[^]*oportunidades\/99999999000199\/2026\/7/)
  }
  // Demora: um aviso, depois a resposta. Resposta rápida não gera aviso.
  {
   demora=7600;roteiro=['Pronto, analisei.'];const n=envios.length
   await porCanalDireto('compara as opções pra mim');demora=0
   assert.equal(envios.length,n+2);assert.match(envios[n],/estou analisando/);assert.match(envios[n+1],/Pronto, analisei/)
  }
  // Soluço do provedor depois da consulta e resposta vazia: tenta de novo. Queda total: entrega o que achou.
  const vazia=()=>Response.json({candidates:[{finishReason:'MALFORMED_FUNCTION_CALL',content:{}}]})
  falhas=[vazia];roteiro=['Agora foi.'];assert.match((await porCanalDireto('tudo bem?')).texto,/Agora foi/)
  roteiro=[()=>{falhas=[()=>Response.json({error:{message:'overloaded'}},{status:503})];return [['buscar_oportunidades',{termo:'toner'}]]},'Achei uma opção.']
  assert.match((await porCanalDireto('procura toner')).texto,/Achei uma opção/)
  roteiro=[()=>{iaFora=true;return [['buscar_oportunidades',{termo:'toner'}]]}]
  assert.match((await porCanalDireto('procura toner')).texto,/^Encontrei 1 licitação:[^]*oportunidades\/12345678000190\/2026\/1/)
  assert.ok((await grupoMaster()).recebidas.some(r=>r.etapa==='ia_ocupada'))
  // IA fora do ar: o que é comum segue pelas regras; o resto recebe um aviso natural.
  iaFora=true
  assert.match((await porCanalDireto('boa tarde')).texto,/Olá!/)
  assert.match((await porCanalDireto(frase)).texto,/Tive uma dificuldade para responder agora/)
  iaFora=false
  // Nada some em silêncio: computador, mensagem temporária, áudio e eco do próprio sistema.
  const mensagem=(message,key={},data={})=>{const e=seguir('x');e.data={...e.data,...data,message,key:{...e.data.key,...key}};return e}
  roteiro=['Oi! Do computador também leio.'];const web={id:'3EB0'+'C'.repeat(18),fromMe:true,participant:jid(numeroServico)}
  const doPc=await receberDireto(mensagem({conversation:'boa tarde'},web));assert.equal(doPc.resultado,'respondida')
  assert.ok(doPc.texto.endsWith('\u2060'))
  assert.deepEqual(await receberDireto(mensagem({conversation:doPc.texto},{...web,id:'3EB0'+'D'.repeat(18)})),{resultado:'ignorado',texto:null})
  roteiro=['Li a temporária.'];assert.match((await receberDireto(mensagem({ephemeralMessage:{message:{extendedTextMessage:{text:'boa tarde'}}}}))).texto,/temporária/)
  roteiro=['Desculpe a demora!'];assert.match((await receberDireto(mensagem({conversation:'oi?'},{},{messageTimestamp:Math.floor(Date.now()/1000)-1200}))).texto,/demora/)
  assert.match((await receberDireto(mensagem({audioMessage:{seconds:3}}))).texto,/só mensagens de texto/)
  const painel=await grupoMaster();assert.equal(painel.recebidas[0].etapa,'midia');assert.ok(painel.recebidas.some(r=>r.etapa==='respondida'))
  // Conversa de cada canal; desligar um assunto apaga o que a IA lembrava.
  const conversas=()=>q('select conector_id from licitaflow_central.whatsapp_conversas')
  assert.equal((await conversas()).length,1)
  await liberar('certidoes',false);assert.equal((await conversas()).length,0)
  // Limite mensal da conexão esgotado: volta às regras.
  await q("update public.ia_chaves_agentes set limite_mensal=1");const total=pedidosIA.length
  roteiro=[];assert.match((await porCanalDireto('boa tarde')).texto,/Olá!/);assert.equal(pedidosIA.length,total)
  assert.equal((await conversas()).length,1)
  // Conversa real: sem a IA, a pergunta continua na licitação em assunto (nada de agenda, processos ou busca nova).
  {
   const quando=Date.now(), item=(ref,controle,objeto,orgao,valor)=>({ref,controle,objeto,orgao,municipio:'Rio de Janeiro',uf:'RJ',valor,encerra:'2099-12-28T08:00:00'})
   const estado=[item('O1','00394452000103-1-026532/2026','Aquisição de ferramental para manutenção','ESCOLA DE COMANDO E ESTADO-MAIOR DO EXERCITO',14124.52),item('O2','00394452000103-1-000002/2026','Aquisição de toner','COLEGIO MILITAR',9000)]
   await q("update licitaflow_central.whatsapp_conversas set dados=dados||$1::jsonb",[JSON.stringify({itens:estado,seq:2,foco:estado[0].controle,pendente:null,msgs:[{p:'u',t:'quais os documentos exigidos?',em:quando},{p:'a',t:'Os documentos são estes.',em:quando}]})])
   for(const frase of ['Qual é o prazo de entrega e o local?','E o local de entrega e o prazo de entrega?','É a de ferramental para manutenção','A de 14 mil onde que é a entrega?']){
    const {texto}=await porCanalDireto(frase)
    assert.match(texto,/ferramental para manutenção/);assert.match(texto,/limite de uso/);assert.doesNotMatch(texto,/toner|compromisso|agenda/i)
   }
   assert.match((await porCanalDireto('Adiciona a de ferramental para manutenção no meu funil')).texto,/vou incluir no seu funil[\s\S]*ferramental/)
   assert.equal(pedidosIA.length,total)
  }
  for(const f of ['central_whatsapp_conversa(text,uuid,jsonb)','central_whatsapp_acao(text,uuid,text,jsonb)','central_whatsapp_evento(text,text)'])
   assert.deepEqual((await q("select has_function_privilege('anon','public."+f+"','execute') a,has_function_privilege('authenticated','public."+f+"','execute') b"))[0],{a:false,b:false})
  console.log('PASS IA: conversa com memória, várias ferramentas, ação só confirmada, permissões, falhas avisadas e nada em silêncio')
 }
 assert.equal((await master('revogar')).c,200)
 assert.equal((await wa('acesso')).c,404)
 assert.equal((await q('select count(*)::int n from licitaflow_central.whatsapp_conversas'))[0].n,0)
 assert.equal((await q('select count(*)::int n from licitaflow_central.contextos where conector_id<>$1',[conectorOutro]))[0].n,0)
 console.log('PASS conversa livre: autorização contínua revogável, cota da empresa, contexto mantido e apagado na revogação')
 console.log('PASS /api/push: autorização, vínculo, pausa e retomada, pergunta sem prefixo, teto em pergunta complementar, referência a edital, cota compartilhada e revogação com preservação da memória de terceiros')
} finally {await db.close()}

