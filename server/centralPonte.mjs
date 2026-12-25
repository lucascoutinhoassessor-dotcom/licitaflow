import {createHmac,randomBytes} from 'node:crypto'
import {criarMotorCentral} from './centralMotor.mjs'
const id=/^[A-Za-z0-9_-]{4,128}$/
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const numero=x=>String(x||'').replace(/\D/g,'').replace(/^00/,'').replace(/^(\d{10,11})$/,'55$1').replace(/^(55\d{2})9(\d{8})$/,'$1$2')
const derivar=(segredo,...partes)=>createHmac('sha256',segredo).update(JSON.stringify(['central-v1',...partes])).digest('hex')
const responder=json=>({status:200,json})
const ignorar=()=>responder({ignorar:true})
const rpc=(chamar,nome,params)=>chamar('/rest/v1/rpc/'+nome,{method:'POST',body:JSON.stringify(params)})
const falha=()=>({status:409,json:{error:'Confira a empresa, o grupo ativo, os participantes e as permissões da Central.'}})

// Chamado exclusivamente após verificar a sessão do administrador da plataforma.
export async function vincularCentral(b,{chamar,segredo,grupoPiloto,orgPiloto,piloto,revisao}){
 if(!uuid.test(b.org)||b.org!==orgPiloto||!/^\d[\d-]{9,59}@g\.us$/.test(grupoPiloto)||!uuid.test(b.empresa)||typeof b.ativa!=='boolean'||!Array.isArray(b.usuarios))return falha()
 const [g]=await chamar('/rest/v1/whatsapp_grupos?select=grupo_jid&org_id=eq.'+b.org+'&status=eq.criado')
 if(g?.grupo_jid!==grupoPiloto)return falha()
 const a=await rpc(chamar,'consultora_acesso',{p_grupo:g.grupo_jid})
 if(b.ativa&&(!a||a.org_id!==b.org))return falha()
 if(piloto&&(a?.instancia!==piloto.instancia||!uuid.test(revisao??'')))return falha()
 const sal=randomBytes(18).toString('hex')
 const token=derivar(segredo,b.org,b.empresa,g.grupo_jid,sal)
 const usuarios=[]
 if(b.ativa){
   const membros=await chamar('/rest/v1/memberships?org_id=eq.'+b.org+'&select=user_id')
   const ids=membros.map(m=>m.user_id).filter(x=>uuid.test(x))
   if(!ids.length||!b.usuarios.length)return falha()
   const perfis=await chamar('/rest/v1/profiles?id=in.('+ids.join(',')+')&select=id,telefone')
   for(const u of b.usuarios){
     const n=numero(perfis.find(p=>p.id===u.id)?.telefone)
     if(!n||!ids.includes(u.id)||!Array.isArray(u.ferramentas)||!a.numeros.some(x=>numero(x)===n)||perfis.filter(p=>numero(p.telefone)===n).length!==1)return falha()
     usuarios.push({id:u.id,hash:derivar(token,u.id,n),painel:u.chat===true?derivar(token,"painel",u.id):null,ferramentas:u.ferramentas})
   }
 }
 const ok=await rpc(chamar,piloto?'central_whatsapp_piloto_vincular':'central_vincular',{p_org:b.org,p_empresa:b.empresa,p_grupo:g.grupo_jid,p_instancia:a?.instancia||'licitaforce',
  p_token:token,p_sal:sal,p_usuarios:usuarios,p_ativa:b.ativa,...(piloto?{p_revisao:revisao}:{})})
 return ok?responder({ok:true}):falha()
}

// A credencial da ponte já foi conferida em eventoConsultora. Nenhum identificador de escopo vem do modelo.
export function criarRoteadorCentral({chamar,segredo,fetcher=fetch,pesquisarCatalogo,perfilCotaGratuita,grupoPiloto}){
 return async function rotear(b,a,revisaoPiloto) {
   // Sem escopo explícito ou protocolo compatível, preservar a Consultora sem consultar/reservar Central.
   if(grupoPiloto!==undefined&&(!/^\d[\d-]{9,59}@g\.us$/.test(grupoPiloto)||b.grupo!==grupoPiloto||
      b.protocolo_grupo!=='central-piloto-v1'))return b.tipo==='validar_envio'?ignorar():null
   if(!a||b.instancia!==a.instancia||a.grupo!==b.grupo)return ignorar()
   if(!['acesso','sessao','pergunta','resultado','recibo','validar_envio'].includes(b.tipo))return null
   if(b.tipo!=='acesso'&&!(typeof b.evento==='string'&&id.test(b.evento)))return ignorar()
   if(['sessao','pergunta','recibo','validar_envio'].includes(b.tipo)&&(!/^55\d{10,11}$/.test(b.autor)||!a.numeros.some(n=>numero(n)===numero(b.autor))))return ignorar()
   const rota=await rpc(chamar,'central_rota',{p_grupo:a.grupo,p_org:a.org_id,p_evento:b.evento||null,p_tipo:b.tipo==='validar_envio'?'sessao':b.tipo,p_numero:b.autor||null})
   if(!rota||rota.bloqueado||(rota.revisaoPiloto??null)!==(revisaoPiloto??null))return ignorar()
   if(!rota.central)return null
   if(!rota.sal||!rota.canal||!rota.empresa)return ignorar()
   const token=derivar(segredo,a.org_id,rota.empresa,a.grupo,rota.sal)
   const ator=rota.usuario?derivar(token,rota.usuario,numero(b.autor)):null
   const operacao=(nome,dados)=>rpc(chamar,nome,{...dados,p_token:token})
   if(b.tipo==='acesso')return responder({central:true,numeros:a.numeros,dono:a.dono,modo:a.modo,nome:rota.nome})
   if(b.tipo==='validar_envio'){
     if(!ator||!Array.isArray(b.presentes)||!b.presentes.some(n=>numero(n)===numero(b.autor))||
        !b.presentes.every(n=>/^55\d{10,11}$/.test(n)&&a.numeros.some(x=>numero(x)===numero(n))))return ignorar()
     const e=await operacao('central_estado_canal',{p_evento:b.evento,p_ator:ator,p_citado:null})
     if(!e?.interacao)return ignorar()
     return responder({ok:(revisaoPiloto
       ? await operacao('central_whatsapp_piloto_revalidar',{p_interacao:e.interacao,p_revisao:revisaoPiloto})
       : await operacao('central_revalidar_interacao',{p_interacao:e.interacao}))===true})
   }
   if(b.tipo==='recibo'){
     if(typeof b.id!=='string'||!id.test(b.id)||!['entrega','leitura'].includes(b.estado)||!Number.isFinite(Date.parse(b.em)))return ignorar()
     const ok=await operacao('central_registrar_recibo',{p_externo:b.id,p_evento:b.evento,p_destino:ator,p_tipo:b.estado,p_em:b.em})
     return responder({ok})
   }
   if(b.tipo==='resultado'||b.tipo==='sessao'){
     const e=await operacao('central_estado_canal',{p_evento:b.evento,p_ator:ator,p_citado:b.citado||null})
     if(b.tipo==='sessao')return responder({ativa:!!e?.ativa,resposta:!!e?.resposta})
     if(!e?.interacao)return ignorar()
     const aceita=b.enviada===true&&typeof b.id==='string'&&id.test(b.id)&&!!b.id
     // Sem certeza não grave falha, não confirme memória e não autorize reenvio.
     // Clientes antigos podem dizer enviada=false depois de um timeout.
     if(!aceita&&b.resultado_envio!=='rejeitado')return responder({ok:true,estado:'desconhecido'})
     const ok=await operacao('central_marco_interacao',{p_interacao:e.interacao,p_fase:aceita?'envio_aceito':'falha_envio',p_externo:aceita?b.id:null})
     if(ok&&aceita)await operacao('central_memoria',{p_interacao:e.interacao,p_acao:'confirmar'})
     return responder({ok})
   }
   if(!ator||typeof b.pergunta!=='string'||!b.pergunta.trim()||b.pergunta.length>1200||!Array.isArray(b.presentes)||
      !b.presentes.some(n=>numero(n)===numero(b.autor))||!b.presentes.every(n=>a.numeros.some(x=>numero(x)===numero(n))))return ignorar()
   const motor=motorServidor({segredo,fetcher,pesquisarCatalogo,chamar,perfilCotaGratuita,pilotoOportunidades:!!revisaoPiloto})
   const r=await motor({entrada:{grupo:a.grupo,instancia:a.instancia,evento:b.evento,pergunta:b.pergunta,ator,...(typeof b.citada==='string'?{citada:b.citada.slice(0,1500)}:{})},canal:rota.canal,
      // Edital digitalizado leva mais de um minuto; o banco aceita a conversa por até 2 minutos.
      chamar:operacao,signal:AbortSignal.timeout(revisaoPiloto?90000:48000)})
   if(!r||!await r.validar()||!await r.marco('resposta_gerada')||!await r.marco('envio_solicitado')||!await r.validar())return ignorar()
   const texto=rota.tom==='formal'?r.texto.replace(/^Achei /,'Localizei '):r.texto
   return responder({texto,numeros:a.numeros})
 }
}

function motorServidor({segredo,fetcher,pesquisarCatalogo,chamar,perfilCotaGratuita,pilotoOportunidades}){
  return criarMotorCentral({segredoAgentes:segredo,fetcher,pesquisarCatalogo,perfilCotaGratuita,pilotoOportunidades,
    bancoAgentes:async (p,{metodo='GET',corpo}={})=>Response.json(await chamar('/rest/v1/'+p,{method:metodo,body:corpo?JSON.stringify(corpo):undefined}))})
}

// Canal da sessão. Não aceita grupo, autor, escopo ou nome da ferramenta do navegador.
export async function conversarPainel({empresa,evento,pergunta},usuario,deps){
  const negar=()=>({status:403,json:{error:'Confira o vínculo, as permissões e os limites do assistente.'}})
  if(!uuid.test(empresa)||!uuid.test(usuario)||!uuid.test(evento)||typeof pergunta!=='string'||!pergunta.trim()||pergunta.length>1200)return negar()
  const a=await rpc(deps.chamar,'central_chat_acesso',{p_empresa:empresa,p_usuario:usuario})
  if(!a?.sal||a.empresa!==empresa)return negar()
  const token=derivar(deps.segredo,a.org,empresa,a.grupo,a.sal)
  const entrada={instancia:a.instancia,grupo:a.grupo,pergunta,evento:'painel-'+evento,ator:derivar(token,'painel',usuario)}
  const r=await motorServidor(deps)({entrada,canal:a.canal,signal:AbortSignal.timeout(48000),
    chamar:(nome,dados)=>rpc(deps.chamar,nome,{...dados,p_token:token})})
  if(!r||!await r.validar()||!await r.marco('resposta_gerada')||!await r.validar())return negar()
  await r.confirmarMemoria()
  return responder({texto:r.texto,assunto:r.assunto,filtro:r.filtro})
}

