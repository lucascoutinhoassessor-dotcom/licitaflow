import { eventoGrupoPiloto } from './centralGrupoPiloto.mjs'
import { conversarPainel, criarRoteadorCentral, vincularCentral } from './centralPonte.mjs'
import { criarCredencialCentral } from './centralCredencialGratuita.mjs'

export async function despacharCentral(corpo,{req,res,chamar,env,servico,token,fetcher,pesquisarCatalogo,fixture}) {
  const credencial = criarCredencialCentral({chamar,env})
  const deps = {chamar,segredo:servico,fetcher,pesquisarCatalogo,perfilCotaGratuita:fixture?undefined:credencial.obter}
  const whatsAppAtivo = env.LF_CENTRAL_WHATSAPP_ATIVO === '1'
  const grupoPiloto = env.LF_CENTRAL_GRUPO_PILOTO || ''
  const orgPiloto = env.LF_CENTRAL_FREE_PILOT_ORG
  const responder = r => res.status(r.status).json(r.json)
  if (corpo.acao === 'whatsapp-central-piloto') {
    const central = whatsAppAtivo ? criarRoteadorCentral({...deps,grupoPiloto}) : null
    return responder(await eventoGrupoPiloto(corpo,{central,grupoPiloto,orgPiloto,tokenHash:env.LF_CENTRAL_PILOT_TOKEN_SHA256,chave:req.headers['x-central-pilot'],chamar}))
  }
  if (!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({error:'Entre na sua conta'})
  const eu = await chamar('/auth/v1/user',{},false)
  if (!eu?.id) return res.status(401).json({error:'Entre na sua conta'})
  if (corpo.acao === 'central-chat') {
    if (!fixture && env.LF_CENTRAL_CHAT_ATIVO !== '1') return res.status(409).json({error:'Chat da Central indisponível.'})
    return responder(await conversarPainel(corpo,eu.id,deps))
  }
  const admin = await chamar('/rest/v1/rpc/is_platform_admin',{method:'POST',body:'{}'},false)
  if (admin !== true) return res.status(403).json({error:'Acesso restrito ao Master.'})
  if (corpo.acao === 'central_credencial_gratuita') return responder(await credencial.administrar(corpo))
  if (corpo.acao === 'wpp_central_canal' && whatsAppAtivo) {
    return responder(await vincularCentral(corpo,{...deps,grupoPiloto,orgPiloto}))
  }
  return res.status(409).json({error:'Central não habilitada neste ambiente.'})
}
