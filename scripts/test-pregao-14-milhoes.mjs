// Simulação isolada: não importa Electron, cliente HTTP, credenciais ou conectores de envio reais.
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { decidir } = require('../desktop/src/motor.cjs')
const { criarMaquina } = require('../desktop/src/maquina.cjs')
const sementes = [0x1a2b3c4d, 0x7349abcd, 0x50607080, 0xfedcba98]
let seed = sementes[0]
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296 }
const inicio = performance.now(), agora = 1_800_000_000_000
const contagem = {}, acoes = {}; let enviados = 0, maxMs = 0
const familias = ['normal','minimo','percentual','casas4','variacao','ganhando','parado','fechado','so-no-fim','simultaneo','intervalo','duplicado','desatualizado','futuro','classificacao-incerta','envio-incerto','infinito','nan','variacao-invalida']
try {
 for (let i=0;i<13300000;i++) {
  if (i%3325000===0) seed=sementes[i/3325000]
  if(i>0&&i%1000000===0)console.log(`Decisões do motor: ${i}/13300000`)
  const caso=i%familias.length, nome=familias[caso]; contagem[nome]=(contagem[nome]??0)+1
  const melhor=Math.round((1+rnd()*1e7)*10000)/10000
  const cfg={ligado:true,minimo:Math.max(.01,melhor*(.1+rnd()*.89)),desconto:.01+rnd()*10,casas4:false,tipoDesconto:'valor'}
  const item={fase:'Em disputa aberta',melhor,meu:melhor+1,posicao:2,atualizadoEm:new Date(agora).toISOString(),variacao:0}
  const ctl={exigirRecencia:true}
  if(caso===1)cfg.minimo=melhor*(1+rnd())
  if(caso===2){cfg.tipoDesconto='percentual';cfg.desconto=.001+rnd()*200}
  if(caso===3)cfg.casas4=true
  if(caso===4){item.variacao=rnd()*10;item.variacaoPercentual=rnd()>.5}
  if(caso===5)item.posicao=1
  if(caso===6)cfg.ligado=false
  if(caso===7)item.fase='Encerrado'
  if(caso===8)cfg.soNoFim=true
  if(caso===9)ctl.enviando=true
  if(caso===10)ctl.ultimoEnvio=agora-100
  if(caso===11)ctl.ultimoValor=melhor
  if(caso===12)item.atualizadoEm=new Date(agora-16000).toISOString()
  if(caso===13)item.atualizadoEm=new Date(agora+2000).toISOString()
  if(caso===14)item.posicao=null
  if(caso===15)ctl.incerto=true
  if(caso===16)cfg.desconto=Infinity
  if(caso===17)item.melhor=NaN
  if(caso===18)item.variacao=-1
  const t=performance.now(),r=decidir(cfg,item,ctl,agora);maxMs=Math.max(maxMs,performance.now()-t);acoes[r.acao]=(acoes[r.acao]??0)+1
  if(caso>=5)assert.notEqual(r.acao,'enviar',`trava ${nome}/${i}`)
  if(r.acao==='enviar') {
   enviados++; assert(Number.isFinite(r.valor)&&r.valor>0&&r.valor>=cfg.minimo&&r.valor<melhor&&r.valor<item.meu)
   const casas=cfg.casas4?4:2, f=10**casas
   assert(Math.abs(r.valor*f-Math.round(r.valor*f))<.002)
   const variacao=item.variacaoPercentual?melhor*item.variacao/100:item.variacao
   assert(melhor-r.valor+1e-7>=Math.max(variacao,1/f))
  }
 }
 // 700 mil ciclos, 16 famílias. Todas as dependências de envio são stubs locais.
 const familiasAsync=['sessao-negada','parada-durante-validacao','resposta-incerta','confirmacao','concorrencia','minimo-alterado','preco-alterado','item-removido','dado-envelheceu','http-401','http-403','http-500','excecao-no-envio','modo-simulacao','excecao-na-validacao','timeout']
 for(let i=0;i<700000;i++) {
  const caso=i%familiasAsync.length,base=i*.013;let cfg={ligado:true,minimo:8+base,desconto:.5},chamadas=0,incertos=0,confirmados=0
  const it={chave:`simulada-${i}`,item:'1',fase:'Em disputa aberta',melhor:10+base,meu:12+base,posicao:2,atualizadoEm:new Date(agora).toISOString()}
  const ctx={estado:new Map([['simulada:1',it]])}
  const m=criarMaquina({estrategias:{simulacao:caso===13,de:()=>cfg,mudar:(_p,_c,_i,v)=>Object.assign(cfg,v)},agora:()=>agora,tempoLimite:0,
   validarSessao:async()=>{
    if(caso===1)cfg.ligado=false
    if(caso===5)cfg.minimo=20+base
    if(caso===6)it.melhor=7+base
    if(caso===7)ctx.estado.clear()
    if(caso===8)it.atualizadoEm=new Date(agora-16000).toISOString()
    if(caso===14)throw Error('Sessão interrompida simulada')
    return caso!==0
   },tituloDe:()=>'',notificar:()=>{},
   registrar:r=>{if(r.incerto)incertos++;if(r.enviado)confirmados++},executar:async()=>{
    chamadas++
    if(caso===12)throw Error('Falha simulada de rede')
    if(caso===15)return new Promise(()=>{})
    return [2,9,10,11].includes(caso)?{ok:false,status:({2:0,9:401,10:403,11:500})[caso]}:{ok:true,status:201}
   }})
  const conector={codigoEnviarLance:()=> 'SIMULACAO-SEM-REDE'}
  const r=m.avaliar('mock',conector,ctx)
  if(caso===4)assert.equal(m.avaliar('mock',conector,ctx).envios.length,0)
  await Promise.all(r.envios)
  const semEnvio=[0,1,5,6,7,8,13,14].includes(caso),incerto=[2,9,10,11,12,14,15].includes(caso)
  assert.equal(chamadas,semEnvio?0:1,`${familiasAsync[caso]}/${i}`)
  assert.equal(confirmados,caso===3||caso===4?1:0)
  if(incerto){assert.equal(incertos,1);assert.equal(cfg.ligado,false);cfg.ligado=true;assert.equal(m.avaliar('mock',conector,ctx).envios.length,0)}
  if([3,4,13].includes(caso))assert.equal(m.avaliar('mock',conector,ctx).envios.length,0)
  contagem[familiasAsync[caso]]=(contagem[familiasAsync[caso]]??0)+1
  if((i+1)%100000===0)console.log(`Ciclos assíncronos: ${i+1}/700000`)
 }
 assert(enviados>10000,'a bateria deve exercitar envios válidos, além das recusas')
 const arquivos=['desktop/src/motor.cjs','desktop/src/maquina.cjs','scripts/test-pregao-14-milhoes.mjs']
 const relatorio={executadoEm:new Date().toISOString(),total:14000000,motor:13300000,ciclosAssincronos:700000,falhas:0,sementes,contagem,acoes,enviosSimuladosDoMotor:enviados,duracaoMs:Math.round(performance.now()-inicio),maiorDecisaoMs:maxMs,
  hashes:Object.fromEntries(arquivos.map(f=>[f,createHash('sha256').update(readFileSync(f)).digest('hex')])),
  limites:['Nenhum lance real ou conexão com portal.','Motor e ciclo simulados; não cobre gov.br, Electron, rede real, certificado Windows ou salas reais.','Maior tempo local inclui pausas do sistema e não mede a latência de um portal.']}
 mkdirSync('docs/benchmarks',{recursive:true});writeFileSync('docs/benchmarks/pregao-14-milhoes.json',JSON.stringify(relatorio,null,2)+'\n')
 console.log(JSON.stringify(relatorio,null,2))
} catch(e){console.error('FALHA NA BATERIA',e);process.exitCode=1}
