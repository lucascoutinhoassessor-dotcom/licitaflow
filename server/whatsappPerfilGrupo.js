// Transporte compatível com Evolution 2.3.8, sem alterar o processo da ponte.
import { evo, JID_GRUPO } from './evolution.js'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const LIMITE_LOGO = 256 * 1024
const PNG = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])
const JPG = Buffer.from([0xff,0xd8,0xff])
const retorno = (status,json) => ({ status,json })
const erro = (status,error) => retorno(status,{error})

function logoBase64(value) {
  if(typeof value!=='string'||value.length>Math.ceil(LIMITE_LOGO/3)*4||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)||value.length%4!==0)return null
  const b=Buffer.from(value,'base64')
  if(b.length<16||b.length>LIMITE_LOGO||b.toString('base64')!==value)return null
  return (b.subarray(0,PNG.length).equals(PNG)||b.subarray(0,JPG.length).equals(JPG))?value:null
}

const CAMPOS = {
  nome:['updateGroupSubject','subject'],
  descricao:['updateGroupDescription','description'],
  logo:['updateGroupPicture','image'],
}
function prepararCampo(campo,valor) {
  if(typeof campo!=='string'||!Object.hasOwn(CAMPOS,campo))return null
  if(campo==='logo')return logoBase64(valor)
  if(typeof valor!=='string'||valor.length>(campo==='nome'?100:512)||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(valor))return null
  const texto=valor.trim()
  if(campo==='nome'&&(texto.length<3||/[\t\n\r]/.test(texto)))return null
  return texto // Descrição vazia limpa a descrição, não altera controle de envio.
}

/** Só chamado pelo despacho Master autenticado de /api/push. Não aceita JID de destino do browser. */
export async function executarPerfilGrupoWhatsapp(body,{cfg,linha,chamar,fetcher}) {
  const {org,grupoEsperado,operacao,campo}=body
  if(typeof org!=='string'||!UUID.test(org)||typeof grupoEsperado!=='string'||!JID_GRUPO.test(grupoEsperado)||
     !['consultar','editar'].includes(operacao))return erro(400,'Selecione um grupo existente da empresa.')
  const valor=operacao==='editar'?prepararCampo(campo,body.valor):null
  if(operacao==='editar'&&valor===null)return erro(400,'Informe um nome válido, uma descrição de até 512 caracteres ou um PNG/JPEG de até 256 KB.')
  try {
    const [[empresa],[registro]]=await Promise.all([
      chamar(`/rest/v1/organizations?select=id,suspensa&id=eq.${org}`),
      chamar(`/rest/v1/whatsapp_grupos?select=org_id,grupo_jid,status,nome&org_id=eq.${org}`),
    ].map(p=>p.then(x=>x??[])))
    if(empresa?.id!==org||registro?.org_id!==org||!JID_GRUPO.test(String(registro.grupo_jid??'')))return erro(404,'Grupo existente não localizado.')
    if(registro.grupo_jid!==grupoEsperado)return erro(409,'O vínculo do grupo mudou. Recarregue a página.')
    if(!['criado','pausado'].includes(registro.status))return erro(409,'O grupo ainda não está disponível.')
    if(operacao==='editar'&&(empresa.suspensa!==false||registro.status!=='criado'||linha.ativo!==true))return erro(409,'O grupo precisa estar ativo e a empresa liberada para editar.')

    const instancia=encodeURIComponent(cfg.instancia)
    const jid=registro.grupo_jid
    const query=`groupJid=${encodeURIComponent(jid)}`
    const consultar=()=>evo(cfg,`group/findGroupInfos/${instancia}?${query}`,{fetcher,timeoutMs:8000})
    if(operacao==='consultar'){
      const g=await consultar()
      if(g?.id!==jid||typeof g.subject!=='string')return erro(502,'O WhatsApp não confirmou o perfil deste grupo.')
      return retorno(200,{ok:true,perfil:{nome:g.subject,descricao:typeof g.desc==='string'?g.desc:'',temLogo:typeof g.pictureUrl==='string'&&!!g.pictureUrl.trim()}})
    }
    const [acao,propriedade]=CAMPOS[campo]
    const r=await evo(cfg,`group/${acao}/${instancia}?${query}`,{method:'POST',body:{[propriedade]:valor},fetcher,timeoutMs:8000})
    if(r?.update!=='success')return erro(502,'A alteração não foi confirmada pelo WhatsApp. Recarregue antes de tentar novamente.')

    if(campo==='nome') {
      // O nome remoto é autoridade. Atualize só a cópia do mesmo vínculo, nunca outro grupo.
      let espelho=false
      try {
        const atualizado=await chamar(`/rest/v1/whatsapp_grupos?select=org_id,grupo_jid,nome&org_id=eq.${org}&grupo_jid=eq.${encodeURIComponent(jid)}&status=eq.criado`,{
          method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({nome:valor}),
        })
        espelho=Array.isArray(atualizado)&&atualizado.length===1&&atualizado[0]?.org_id===org&&atualizado[0]?.grupo_jid===jid&&atualizado[0]?.nome===valor
      }catch { /* sucesso remoto não é falha nem confirmação de espelho */ }
      return retorno(200,{ok:true,campo,whatsapp:'confirmado',espelho})
    }
    return retorno(200,{ok:true,campo,whatsapp:'confirmado'})
  }catch(e) {
    if(e?.status===401||e?.status===403)return erro(403,'A conexão do WhatsApp não autorizou a operação. Confira a conta administradora do grupo.')
    if(e?.status===404)return erro(502,'Grupo ou operação indisponível na conexão atual. Não foi criado outro grupo.')
    return erro(502,'O WhatsApp não confirmou a operação. Recarregue o perfil antes de repetir.')
  }
}
