import { escopoWhatsAppIndividual, eventoWhatsAppIndividual, localizarEscopoWhatsApp } from './centralWhatsAppIndividual.mjs'
import { eventoGrupoPiloto } from './centralGrupoPiloto.mjs'
import { conversarPainel, criarRoteadorCentral, vincularCentral } from './centralPonte.mjs'
import { criarCredencialCentral } from './centralCredencialGratuita.mjs'

// O que falta para a IA conduzir a conversa do WhatsApp (server/centralAgente.mjs).
async function estadoIA(chamar,org){
  const [c]=await chamar('/rest/v1/ia_chaves_agentes?ativa=is.true&select=provedor,limite_mensal&limit=1')
  if(!c)return {estado:'sem_conexao'}
  if(!(c.limite_mensal>0))return {estado:'sem_limite'}
  if(c.provedor==='google'&&await chamar('/rest/v1/rpc/ia_gemini_liberado',{method:'POST',body:JSON.stringify({p_org:org,p_destino:'agentes'})})!==true)
    return {estado:'nao_liberada'}
  return {estado:'ligada'}
}

export async function despacharCentral(corpo,{req,res,chamar,env,servico,token,fetcher,pesquisarCatalogo,fixture}) {
  const credencial = criarCredencialCentral({chamar,env})
  const deps = {chamar,segredo:servico,fetcher,pesquisarCatalogo,perfilCotaGratuita:fixture?undefined:credencial.obter}
  const whatsAppAtivo = env.LF_CENTRAL_WHATSAPP_ATIVO === '1'
  const grupoPiloto = env.LF_CENTRAL_GRUPO_PILOTO || ''
  const orgPiloto = env.LF_CENTRAL_FREE_PILOT_ORG
  const responder = r => res.status(r.status).json(r.json)
  if (corpo.acao === 'whatsapp-central-piloto') {
    if (env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO === '1') {
      const rotear = criarRoteadorCentral({...deps,grupoPiloto})
      return responder(await eventoWhatsAppIndividual(corpo,{env,chave:req.headers['x-central-pilot'],chamar,rotear}))
    }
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
  if (corpo.acao === 'wpp_central_piloto_individual') {
    const operacao=corpo.operacao
    const painel=corpo.origem==='master_whatsapp'
    const achado=painel?await localizarEscopoWhatsApp(env,chamar,{org:String(corpo.org??'')}):{escopo:escopoWhatsAppIndividual(env)}
    const escopo=achado.escopo
    if(painel&&!escopo)return res.status(409).json({error:achado.motivo})
    const explicito=corpo.empresa===escopo?.empresa&&corpo.usuario===escopo?.usuario&&corpo.grupo===escopo?.grupo&&corpo.instancia===escopo?.instancia
    if (!escopo || !['status','autorizar','autorizar_continuo','vincular','pausar','retomar','revogar','dados','assistente','ligar'].includes(operacao)
        || corpo.org !== escopo.org || (!painel && !explicito))
      return res.status(409).json({error:'Piloto individual indisponível para este escopo.'})
    const dados={p_org:escopo.org,p_empresa:escopo.empresa,p_usuario:escopo.usuario,p_grupo:escopo.grupo,p_instancia:escopo.instancia}
    const rpc=(nome,body,master=false)=>chamar('/rest/v1/rpc/'+nome,{method:'POST',body:JSON.stringify(body)},!master)
    if (['status','pausar','retomar'].includes(operacao)) {
      const estado=await rpc('master_central_whatsapp_piloto_painel',{...dados,p_operacao:operacao},true)
      return estado?.estado?res.status(200).json(estado):res.status(409).json({error:'Não foi possível confirmar o piloto.'})
    }
    if (operacao==='dados') {
      // Só lista ou liga/desliga um assunto; o banco confere Master, vínculo e plano.
      const {assunto,autorizado}=corpo
      if (assunto!==undefined&&(typeof assunto!=='string'||typeof autorizado!=='boolean')) return res.status(400).json({error:'Pedido inválido.'})
      const lista=await rpc('master_central_whatsapp_dados',{p_org:escopo.org,p_empresa:escopo.empresa,p_usuario:escopo.usuario,
        p_assunto:assunto??null,p_autorizado:autorizado??null},true).catch(()=>null)
      return Array.isArray(lista)?res.status(200).json({dados:lista}):res.status(409).json({error:'Não foi possível confirmar a liberação.'})
    }
    if (operacao==='assistente') {
      // Mostra (ou ajusta) justamente o assistente que responde neste grupo, sem depender de escolher a empresa certa.
      const {limite}=corpo
      if (limite!==undefined&&(!Number.isInteger(limite)||limite<1||limite>60)) return res.status(400).json({error:'Use um limite de 1 a 60.'})
      const lista=await rpc('master_central_assistentes',{p_org:escopo.org},true).catch(()=>null)
      let a=Array.isArray(lista)?lista.find(x=>x?.empresa_id===escopo.empresa):null
      if (!a) return res.status(409).json({error:'O assistente deste grupo não foi encontrado.'})
      if (limite!==undefined) {
        // As notificações proativas bloqueiam as respostas do grupo; por isso salvar aqui também as desliga.
        a=await rpc('master_salvar_assistente',{p_empresa:escopo.empresa,p_config:{nome:a.nome,status:a.status,personalidade:a.personalidade,
          instrucoes:a.instrucoes,limite_diario:limite,ferramentas:a.ferramentas,proativas:false,versao:a.versao}},true).catch(()=>null)
        if (a?.empresa_id!==escopo.empresa||a.limite_diario!==limite) return res.status(409).json({error:'Não foi possível confirmar o limite.'})
      }
      const [piloto,ia,recebidas,atividade]=await Promise.all([
        rpc('master_central_whatsapp_piloto_painel',{...dados,p_operacao:'status'},true).catch(()=>null),
        estadoIA(chamar,escopo.org).catch(()=>null),
        rpc('central_whatsapp_evento',{p_grupo:escopo.grupo,p_etapa:null}).catch(()=>null),
        rpc('master_central_operacao',{p_empresa:escopo.empresa},true).catch(()=>null)])
      const dia=d=>new Date(d).toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'})
      return res.status(200).json({piloto,ia,recebidas:Array.isArray(recebidas)?recebidas:null,assistente:{empresa:a.empresa_nome??null,limite:a.limite_diario,ativo:a.status==='ativo',
        proativas:a.proativas===true,oportunidades:Array.isArray(a.ferramentas)&&a.ferramentas.includes('oportunidades'),
        // O histórico devolve no máximo 30 registros.
        hoje:Array.isArray(atividade)?atividade.filter(i=>dia(i.criado_em)===dia(Date.now())).length:null}})
    }
    if (operacao==='ligar') {
      if(!painel)return res.status(409).json({error:'Use o painel do Master.'})
      const falhou=error=>res.status(409).json({error})
      const situacao=()=>rpc('master_central_whatsapp_piloto_painel',{...dados,p_operacao:'status'},true).catch(()=>null)
      let v=await situacao()
      if(!v?.estado)return falhou('Não foi possível consultar o grupo. Tente de novo.')
      if(v.estado==='grupo_indisponivel')return falhou('O grupo não está disponível. Confira o cadastro dele.')
      const primeira=v.estado==='sem_autorizacao'
      // 1. Respostas liberadas no cadastro do grupo.
      await chamar('/rest/v1/consultora_grupos?on_conflict=org_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},
        body:JSON.stringify({org_id:escopo.org,grupo:escopo.grupo,ativa:true,humano:false})})
      // 2. Assistente ativo. As notificações proativas bloqueiam as respostas do grupo.
      const lista=await rpc('master_central_assistentes',{p_org:escopo.org},true).catch(()=>null)
      const a=Array.isArray(lista)?lista.find(x=>x?.empresa_id===escopo.empresa):null
      if(!a||!Array.isArray(a.ferramentas))return falhou('Configure antes o assistente desta empresa em IA dos agentes.')
      if(a.status!=='ativo'||a.proativas||!a.ferramentas.includes('oportunidades')) {
        const salvo=await rpc('master_salvar_assistente',{p_empresa:escopo.empresa,p_config:{nome:a.nome,status:'ativo',personalidade:a.personalidade,
          instrucoes:a.instrucoes,limite_diario:a.limite_diario,ferramentas:[...new Set([...a.ferramentas,'oportunidades'])],proativas:false,versao:a.versao}},true).catch(()=>null)
        if(salvo?.empresa_id!==escopo.empresa)return falhou('Não foi possível ativar o assistente desta empresa.')
        v=await situacao()
      }
      // 3. Autorização sem prazo e vínculo. O que venceu ou se desfez recomeça do zero.
      if(['expirado','indisponivel'].includes(v?.estado)) {
        await rpc('master_central_whatsapp_piloto',{...dados,p_ativa:false,p_expira:null},true)
        v=await situacao()
      }
      if(['sem_autorizacao','revogado'].includes(v?.estado)) {
        if(await rpc('master_central_whatsapp_continuo',dados,true).catch(()=>false)!==true)return falhou('Não foi possível autorizar o grupo. Confira o celular da pessoa e a situação da conta.')
        v=await situacao()
      }
      if(v?.estado==='autorizado') {
        const grant=await rpc('central_whatsapp_piloto_status',dados).catch(()=>null)
        if(!grant?.ativo||!grant.revisao)return falhou('A conta não está liberada: confira se o teste venceu, o módulo Oportunidades e o celular da pessoa.')
        const r=await vincularCentral({org:escopo.org,empresa:escopo.empresa,ativa:true,usuarios:[{id:escopo.usuario,ferramentas:['oportunidades'],chat:false}]},
          {...deps,grupoPiloto:escopo.grupo,orgPiloto:escopo.org,piloto:escopo,revisao:grant.revisao}).catch(()=>null)
        if(r?.status!==200)return falhou('O grupo foi autorizado, mas o vínculo não foi confirmado. Tente de novo.')
        v=await situacao()
      } else if(v?.estado==='pausado') {
        await rpc('master_central_whatsapp_piloto_painel',{...dados,p_operacao:'retomar'},true).catch(()=>null)
        v=await situacao()
      }
      if(v?.estado!=='vinculado')return falhou('O grupo ainda não ficou ligado. Consulte o piloto e tente de novo.')
      // 4. Na primeira vez, libera os dados anunciados no botão; depois valem as escolhas do Master.
      if(primeira)for(const assunto of ['certidoes','agenda','processos','projecoes'])
        await rpc('master_central_whatsapp_dados',{p_org:escopo.org,p_empresa:escopo.empresa,p_usuario:escopo.usuario,p_assunto:assunto,p_autorizado:true},true).catch(()=>null)
      return res.status(200).json(v)
    }
    if (operacao==='autorizar_continuo') {
      // Exige a migração candidata; sem ela o banco recusa e nada muda.
      const ok=await rpc('master_central_whatsapp_continuo',dados,true).catch(()=>false)
      return res.status(ok===true?200:409).json({ok:ok===true})
    }
    const expira=corpo.expira??(painel?new Date(Date.now()+60*60_000).toISOString():null)
    if (corpo.operacao!=='vincular') {
      const ok = await rpc('master_central_whatsapp_piloto',{...dados,p_ativa:corpo.operacao==='autorizar',p_expira:corpo.operacao==='autorizar'?expira:null},true)
      return res.status(ok===true?200:409).json({ok:ok===true})
    }
    const grant=await rpc('central_whatsapp_piloto_status',dados)
    if(!grant?.ativo||!grant.revisao)return res.status(409).json({error:'Autorização explícita do piloto não encontrada.'})
    return responder(await vincularCentral({org:escopo.org,empresa:escopo.empresa,ativa:true,
      usuarios:[{id:escopo.usuario,ferramentas:['oportunidades'],chat:false}]},
      {...deps,grupoPiloto:escopo.grupo,orgPiloto:escopo.org,piloto:escopo,revisao:grant.revisao}))
  }
  if (corpo.acao === 'wpp_central_canal' && whatsAppAtivo) {
    // No escopo piloto, o Master usa exclusivamente o grant individual; não substitui a rota pelo plano.
    if (env.LF_CENTRAL_WHATSAPP_INDIVIDUAL_ATIVO === '1' && corpo.org===orgPiloto)
      return res.status(409).json({error:'Use o vínculo individual do piloto nesta organização.'})
    return responder(await vincularCentral(corpo,{...deps,grupoPiloto,orgPiloto}))
  }
  return res.status(409).json({error:'Central não habilitada neste ambiente.'})
}

