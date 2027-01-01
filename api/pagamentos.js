import {ABERTOS,PAGOS,dadosCartao,dadosPagadorAsaas,faturaParaSincronizar,apresentarPagamento,listarFaturasAssinatura} from '../server/checkout.js'
import {configuracao,criarCheckout,consultarPagamento} from '../server/gateways.js'
import {AMBIENTES,asaas,chaveDoOutroAmbiente,cifrar,CICLO_ASAAS,corpoAssinatura,credenciaisAmbiente,ErroAsaas,hojeSP,montarConfig} from '../server/asaas.js'
import {emailCupomAcesso,emailTeste,enviarEmail,montarSmtp} from '../server/email.js'
import {enviarAcessoPago} from '../server/acesso-pago.js'
import {URL_SITE} from '../server/email.js'
import {guardarOrigem,salvarCallbotai,situacaoCallbotai} from '../server/callbotai.js'
import {previaCupom} from '../server/cupom-publico.js'

// Bloqueios que um cupom de dias resolve: libera o acesso na hora (o teste passa a contar até a nova data).
const BLOQUEIOS_DE_CONTRATACAO=['Teste grátis encerrado (automático)','Contratação pendente (automático)','Aguardando o primeiro pagamento']

export const config={maxDuration:120}

const UUID=/^[0-9a-f-]{36}$/i
const ASAAS_REVISAO_PREFIXO='asaas_assinatura_incerta:'
const ASAAS_REVISAO_MSG='O Asaas não confirmou a criação da assinatura. Não refaça o pagamento; peça ao suporte para conferir este pedido.'
const ASAAS_INDEFINIDO=e=>!(e instanceof ErroAsaas) || e.status>=500 || e.status===408
const etapaFaturas=lista=>lista.some(p=>PAGOS.includes(p.status)) ? 'pagamento_confirmado' : lista.some(p=>ABERTOS.includes(p.status)) ? 'cobranca_disponivel' : 'aguardando_fatura'
const ambienteDaRevisao=pedido=>String(pedido?.erro??'').match(/^asaas_assinatura_incerta:(production|sandbox):[^:]+$/)?.[1]
const envioEmCurso=pedido=>pedido.erro?.endsWith(':enviando') && !(Date.parse(pedido.reservado_em)<Date.now()-120000)

function listarAssinaturasAsaas(cfg,id) {
  const query=new URLSearchParams({externalReference:id,includeDeleted:'true',limit:'20'})
  return asaas(cfg,`/subscriptions?${query}`)
}

// Só reaproveita uma assinatura ativa e inequívoca do mesmo pedido, pagador, valor e ciclo.
async function acharAssinaturaAsaas(cfg,pedido,cliente) {
  if(!cliente) return null
  const lista=await listarAssinaturasAsaas(cfg,pedido.id).catch(()=>null)
  if(lista?.hasMore!==false || !Array.isArray(lista.data) || lista.data.length!==1) return null
  const [s]=lista.data
  if(s?.deleted!==false || s.status!=='ACTIVE' || !/^sub_[a-z0-9]+$/i.test(s.id??'')) return null
  if(s.externalReference!==pedido.id || s.customer!==cliente || s.cycle!==CICLO_ASAAS[pedido.ciclo]) return null
  return typeof s.value==='number' && Math.round(s.value*100)===pedido.valor_centavos ? s : null
}

// Ações que dono/administrador da organização pode pedir; o restante é exclusivo do master.
const ACOES_CLIENTE=['assinar','trocar_plano','cancelar_assinatura','conferir_cupom','resgatar_cupom','checkout_cliente','checkout_assinatura','dados_cobranca_assinatura','pagar_cartao','comprar_creditos_ia','comprar_modulo','verificar_modulo']

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store')
  if(req.method!=='POST') return res.status(405).json({error:'Método não permitido'})
  const env=process.env
  const base=env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const anon=env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY
  const token=req.headers.authorization
  if(!base || !anon) return res.status(503).json({error:'Configuração Supabase ausente no servidor'})
  // Prévia do cupom no checkout e no cadastro: pública, antes do login.
  if(!token) {
    let corpo={}
    try { corpo=typeof req.body==='string'?JSON.parse(req.body):req.body ?? {} } catch { /* corpo inválido */ }
    if(corpo.acao==='previa_cupom') {
      try { return await previaCupom(corpo,req,res,env) } catch { return res.status(502).json({error:'Não foi possível conferir o cupom agora.'}) }
    }
  }
  if(!/^Bearer \S+$/.test(token ?? '')) return res.status(401).json({error:'Entre na sua conta'})
  const headers={apikey:anon,Authorization:token,'Content-Type':'application/json'}
  async function banco(path,options={},service=false) {
    if(service && !env.SUPABASE_SERVICE_ROLE_KEY) { const e=new Error('Chave de serviço do Supabase ausente no servidor'); e.status=503; throw e }
    const h=service?{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'}:headers
    const r=await fetch(base+path,{...options,headers:{...h,...options.headers},signal:AbortSignal.timeout(15000)})
    if(!r.ok) {
      let msg='Falha ao consultar ou gravar no banco'
      try { const j=await r.json(); if(j?.message && !service) msg=j.message } catch { /* resposta sem JSON */ }
      const erro=new Error(msg); erro.status=r.status; throw erro
    }
    return r.status===204?null:r.json()
  }
  const rpc=(nome,args={},service=false)=>banco('/rest/v1/rpc/'+nome,{method:'POST',body:JSON.stringify(args)},service)
  const sv=(path,options={})=>banco(path,options,true)
  const patchSv=(path,dados)=>sv(path,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(dados)})
  async function carregarAsaas() {
    const [linha]=await sv('/rest/v1/plataforma_gateways?select=*&id=eq.asaas')
    return {linha,cfg:montarConfig(linha,env)}
  }

  async function vincularAssinaturaEmRevisao(pedido,cfg) {
    if(!cfg || ambienteDaRevisao(pedido)!==cfg.ambiente || envioEmCurso(pedido)) return null
    const assinatura=await acharAssinaturaAsaas(cfg,pedido,pedido.gateway_cliente_id)
    if(!assinatura) return null
    const caminho=`/rest/v1/assinaturas?id=eq.${pedido.id}&org_id=eq.${pedido.org_id}&status=eq.pendente`
    const [vinculada]=await patchSv(`${caminho}&gateway_assinatura_id=is.null&erro=eq.${encodeURIComponent(pedido.erro)}`,{gateway_assinatura_id:assinatura.id,...(typeof assinatura.nextDueDate==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(assinatura.nextDueDate)?{proximo_vencimento:assinatura.nextDueDate}:{}),erro:null})
    if(vinculada) return vinculada
    const [atual]=await sv(`${caminho}&gateway_assinatura_id=eq.${assinatura.id}`)
    return atual ?? null
  }

  async function faturasParaCheckout(cfg,assinatura,conferirPagador=false) {
    const gid=assinatura.gateway_assinatura_id
    const daAssinatura=p=>p && !p.deleted && p.subscription===gid
    const conferir=faturas=>{
      const vinculadas=faturas.filter(daAssinatura)
      if(conferirPagador && vinculadas.some(p=>!assinatura.gateway_cliente_id || p.customer!==assinatura.gateway_cliente_id
          || (p.externalReference && p.externalReference!==assinatura.id))) {
        throw Object.assign(new Error('O Asaas não confirmou o pagador desta cobrança.'),{status:409})
      }
      return vinculadas
    }
    const resultado=await listarFaturasAssinatura(cfg,gid,conferirPagador?assinatura:null)
    const data=conferir(resultado.data)
    if(data.some(p=>ABERTOS.includes(p.status) || PAGOS.includes(p.status))) return {data,hasMore:resultado.hasMore===true}

    // Se a listagem não retornar a fatura registrada pelo webhook, confirme pelo ID no Asaas.
    const registradas=await sv(`/rest/v1/assinatura_faturas?select=gateway_pagamento_id&assinatura_id=eq.${assinatura.id}&org_id=eq.${assinatura.org_id}&status=in.(pendente,atrasada,paga)&order=vencimento.asc&limit=6`)
    const pagamentos=await Promise.all(registradas.map(async f=>{
      const id=f.gateway_pagamento_id
      const p=await asaas(cfg,`/payments/${encodeURIComponent(id)}`).catch(e=>{ if(e.status===404) return null; throw e })
      return p?.id===id ? p : null
    }))
    const porId=new Map([...data,...conferir(pagamentos)].map(p=>[p.id,p]))
    return {data:[...porId.values()],hasMore:resultado.hasMore===true || registradas.length===6}
  }

  try {
    const body=typeof req.body==='string'?JSON.parse(req.body):req.body ?? {}
    const admin=(await rpc('is_platform_admin'))===true
    if(!admin && !ACOES_CLIENTE.includes(body.acao)) return res.status(403).json({error:'Acesso restrito ao master'})
    if(body.acao==='comprar_modulo') {
      if(!UUID.test(body.org??'') || !/^[a-z0-9-]{2,40}$/.test(body.modulo??''))return res.status(400).json({error:'Organização ou módulo inválido'})
      if(await rpc('pode_gerir_cobranca',{p_org:body.org})!==true)return res.status(403).json({error:'Somente dono ou administrador pode contratar'})
      const {cfg}=await carregarAsaas()
      if(!cfg?.ativo||cfg.ambiente!=='production')return res.status(503).json({error:'Venda de módulos depende do Asaas de produção habilitado no master'})
      body.id=await rpc('mercado_comprar',{p_org:body.org,p_modulo:body.modulo});body.acao='checkout'
    }
    if(body.acao==='verificar_modulo') {
      if(!UUID.test(body.id??''))return res.status(400).json({error:'Cobrança inválida'})
      const [c]=await banco('/rest/v1/plataforma_cobrancas?select=*&id=eq.'+body.id)
      if(!c||c.finalidade!=='modulo'||await rpc('pode_gerir_cobranca',{p_org:c.org_id})!==true)return res.status(403).json({error:'Acesso negado'})
      const {cfg}=await carregarAsaas();if(!cfg?.ativo||cfg.ambiente!=='production')return res.status(503).json({error:'Produção indisponível'})
      if(c.gateway_id){const ps=await asaas(cfg,`/paymentLinks/${encodeURIComponent(c.gateway_id)}/payments?limit=100`);for(const p of ps.data??[])await rpc('processar_mercado_pagamento',{p_evento:'SYNC',p_pagamento:p,p_producao:true},true)}
      return res.json({ok:true})
    }
    if(body.acao==='comprar_creditos_ia') {
      if(!UUID.test(body.org ?? '') || !UUID.test(body.pacote ?? '')) return res.status(400).json({error:'Organização ou pacote inválido'})
      if((await rpc('pode_gerir_cobranca',{p_org:body.org}))!==true) return res.status(403).json({error:'Somente o dono ou administrador desta organização pode comprar créditos.'})
      const {cfg}=await carregarAsaas()
      if(!cfg?.ativo || cfg.ambiente!=='production') return res.status(503).json({error:'A venda de créditos exige o Asaas de produção ativado no master.'})
      body.id=await rpc('ia_assistente_comprar_pacote',{p_org:body.org,p_pacote:body.pacote})
      body.acao='checkout'
    }

    // ------------------------------------------------------------------ Exclusão definitiva (contas de teste)
    // Apaga o login e as organizações em que a pessoa é o único usuário, com o histórico financeiro, e cancela no
    // Asaas as assinaturas e cobranças em aberto delas. O e-mail fica livre para um cadastro ou checkout novo.
    if(body.acao==='excluir_definitivo') {
      const id=String(body.usuario ?? '')
      if(!UUID.test(id)) return res.status(400).json({error:'Usuário inválido'})
      const eu=await banco('/auth/v1/user')
      if(eu?.id===id) return res.status(400).json({error:'Você não pode excluir a sua própria conta.'})
      if((await sv(`/rest/v1/platform_admins?select=user_id&user_id=eq.${id}`)).length) return res.status(400).json({error:'Conta master: remova o acesso master antes de excluir de vez.'})
      const usuario=await sv(`/auth/v1/admin/users/${id}`)
      const vinculos=await sv(`/rest/v1/memberships?select=org_id&user_id=eq.${id}`)
      const orgs=[]
      for(const {org_id} of vinculos) {
        const membros=await sv(`/rest/v1/memberships?select=user_id&org_id=eq.${org_id}`)
        if(membros.every(m=>m.user_id===id)) orgs.push(org_id)
      }
      const {cfg}=await carregarAsaas()
      const avisos=[]
      for(const org of orgs) {
        const [assinaturas,cobrancas]=await Promise.all([
          sv(`/rest/v1/assinaturas?select=gateway_assinatura_id&org_id=eq.${org}&gateway_assinatura_id=not.is.null&status=neq.cancelada`),
          sv(`/rest/v1/plataforma_cobrancas?select=gateway_id&org_id=eq.${org}&gateway=eq.asaas&gateway_id=not.is.null&status=in.(gerando,pendente,revisao)`),
        ])
        if(cfg?.ativo) {
          for(const a of assinaturas) await asaas(cfg,`/subscriptions/${encodeURIComponent(a.gateway_assinatura_id)}`,{method:'DELETE'}).catch(e=>{ if(e.status!==404) avisos.push(`Assinatura ${a.gateway_assinatura_id} não foi cancelada no Asaas: ${e.message}`) })
          for(const c of cobrancas) await asaas(cfg,`/payments/${encodeURIComponent(c.gateway_id)}`,{method:'DELETE'}).catch(e=>{ if(e.status!==404) avisos.push(`Cobrança ${c.gateway_id} não foi cancelada no Asaas: ${e.message}`) })
        } else if(assinaturas.length || cobrancas.length) avisos.push('Asaas desativado: cancele no painel do Asaas as cobranças desta conta.')
        await rpc('admin_excluir_org_definitivo',{p_org:org})
      }
      await sv('/rest/v1/admin_audit',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({ator:eu.id,acao:'usuario.excluir_definitivo',alvo:'auth.users',dados:{usuario:id,email:usuario.email,organizacoes:orgs.length,avisos}})}).catch(()=>{})
      await sv(`/auth/v1/admin/users/${id}`,{method:'DELETE'})
      return res.json({ok:true,email:usuario.email,organizacoes:orgs.length,avisos})
    }

    // ------------------------------------------------------------------ Asaas pelo painel
    // Duas contas guardadas (teste e produção); o master escolhe qual está em uso.
    // body: { ambiente?: em uso, chaves?: {sandbox?, production?}, tokens?: {sandbox?, production?}, ativo? }
    // (api_key / webhook_token soltos valem para o ambiente informado, como antes)
    if(body.acao==='asaas_salvar') {
      const {linha}=await carregarAsaas()
      const atual=linha?.ambiente==='production'?'production':'sandbox'
      const emUso=AMBIENTES.includes(body.ambiente)?body.ambiente:atual
      const chaves={...(body.chaves ?? {})}, tokens={...(body.tokens ?? {})}
      if(body.api_key) chaves[emUso]=body.api_key
      if(body.webhook_token) tokens[emUso]=body.webhook_token
      const dados={updated_at:new Date().toISOString(),ambiente:emUso}
      const cred={sandbox:credenciaisAmbiente(linha,'sandbox'),production:credenciaisAmbiente(linha,'production')}
      for(const amb of AMBIENTES) {
        const nome=amb==='production'?'produção':'teste'
        const chave=String(chaves[amb] ?? '').trim(), tk=String(tokens[amb] ?? '').trim()
        if(chave) {
          if(chave.length<20 || chave.length>500) return res.status(400).json({error:`Chave de ${nome} do Asaas inválida`})
          if(chaveDoOutroAmbiente(chave,amb)) return res.status(400).json({error:amb==='production'?'Esta chave é do Asaas de teste (sandbox). Cole a chave da conta de produção.':'Esta chave é do Asaas de produção. Cole a chave da conta de teste (sandbox).'})
          dados[`api_key_${amb}_cifrada`]=cred[amb].chave=cifrar(chave,env)
          if(amb===emUso) { dados.conta_nome=null; dados.testado_em=null }
        }
        if(tk) {
          if(tk.length<16 || tk.length>255) return res.status(400).json({error:'O token do webhook precisa ter entre 16 e 255 caracteres'})
          dados[`webhook_token_${amb}_cifrado`]=cred[amb].token=cifrar(tk,env)
        }
      }
      // Colunas antigas espelham o ambiente em uso (código já publicado e webhook antigo continuam funcionando).
      dados.api_key_cifrada=cred[emUso].chave
      dados.webhook_token_cifrado=cred[emUso].token
      dados.ativo=typeof body.ativo==='boolean'?body.ativo:!!linha?.ativo
      if(dados.ativo && !cred[emUso].chave) return res.status(400).json({error:`Cadastre a chave de ${emUso==='production'?'produção':'teste'} antes de usar este ambiente`})
      let cancelados=0
      if(emUso!==atual) {
        dados.conta_nome=null; dados.testado_em=null
        // Pedidos não pagos foram criados na outra conta do Asaas: cancela para o checkout gerar de novo no ambiente certo.
        // Uma tentativa com resposta incerta pertence à conta de origem, mesmo que o modo ativo mude.
        const preserva=encodeURIComponent(`(erro.is.null,erro.not.like.${ASAAS_REVISAO_PREFIXO}*)`)
        const r=await patchSv(`/rest/v1/assinaturas?status=eq.pendente&pago_ate=is.null&or=${preserva}`,{status:'cancelada',cancelada_em:new Date().toISOString(),motivo_cancelamento:`Asaas trocado para ${emUso==='production'?'produção':'teste'}`})
        cancelados=r?.length ?? 0
      }
      await patchSv('/rest/v1/plataforma_gateways?id=eq.asaas',dados)
      return res.json({ok:true,ambiente:emUso,pedidos_cancelados:cancelados})
    }
    if(body.acao==='asaas_conferir_pedido') {
      // Apenas Master. Para um pedido em revisão, use o ambiente gravado antes do POST.
      const id=String(body.id??'').trim().toLowerCase()
      if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) return res.status(400).json({error:'Informe a referência do pedido.'})
      const [pedido]=await sv(`/rest/v1/assinaturas?select=id,org_id,erro,gateway,gateway_assinatura_id,gateway_cliente_id,valor_centavos,created_at&id=eq.${id}&limit=1`)
      const revisao=ambienteDaRevisao(pedido)
      const vinculada=pedido?.gateway==='asaas' && pedido.gateway_assinatura_id
      if(!pedido || (!revisao && !vinculada)) return res.status(404).json({error:'Não encontrei um pedido do Asaas com essa referência.'})
      const [linha]=await sv('/rest/v1/plataforma_gateways?select=*&id=eq.asaas')
      if(revisao && !credenciaisAmbiente(linha,revisao).chave) return res.status(409).json({error:'A chave do ambiente em que o pedido foi criado não está cadastrada no Master.'})
      const cfg=montarConfig(linha,env,revisao)
      if(!cfg) return res.status(409).json({error:'A conta do Asaas precisa estar configurada para esta consulta.'})
      const ambiente=cfg.ambiente
      if(vinculada && !revisao) {
        const sub=await asaas(cfg,`/subscriptions/${encodeURIComponent(vinculada)}`)
        if(sub?.externalReference!==id || sub.id!==vinculada || sub.customer!==pedido.gateway_cliente_id) {
          return res.status(502).json({error:'O Asaas não confirmou o vínculo desta assinatura no ambiente em uso.'})
        }
        const faturas=sub.deleted===true ? {data:[],hasMore:false} : await faturasParaCheckout(cfg,pedido,true)
        return res.json({ambiente,referencia:id,valor_centavos:pedido.valor_centavos,criado_em:pedido.created_at,
          estados:[sub.deleted===true?'EXCLUIDA':sub.status],resultado_parcial:faturas.hasMore===true,
          etapa_checkout:sub.deleted===true?'assinatura_excluida':etapaFaturas(faturas.data),
          proximo_vencimento:typeof sub.nextDueDate==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(sub.nextDueDate)?sub.nextDueDate:null,
          forma: ['PIX','CREDIT_CARD','BOLETO','UNDEFINED'].includes(sub.billingType)?sub.billingType:null,
          faturas:{total:faturas.data.length,abertas:faturas.data.filter(p=>ABERTOS.includes(p.status)).length,pagas:faturas.data.filter(p=>PAGOS.includes(p.status)).length}})
      }
      const lista=await listarAssinaturasAsaas(cfg,id)
      if(!Array.isArray(lista.data) || lista.data.some(sub=>sub?.externalReference!==id)) return res.status(502).json({error:'O Asaas não confirmou o resultado para esta referência.'})
      const estados=lista.data.map(sub=>sub.deleted===true?'EXCLUIDA':['ACTIVE','EXPIRED','INACTIVE'].includes(sub.status)?sub.status:'NAO_INFORMADO')
      return res.json({ambiente,referencia:id,valor_centavos:pedido.valor_centavos,criado_em:pedido.created_at,estados,resultado_parcial:lista.hasMore===true})
    }
    if(body.acao==='callbotai_status') return res.json(await situacaoCallbotai(sv))
    if(body.acao==='callbotai_salvar') {
      await salvarCallbotai(sv,body.url,env)
      return res.json({ok:true})
    }
    if(body.acao==='asaas_testar') {
      const {linha,cfg:emUso}=await carregarAsaas()
      const cfg=AMBIENTES.includes(body.ambiente)?montarConfig(linha,env,body.ambiente):emUso
      if(!cfg) return res.status(400).json({error:'Cadastre a chave deste ambiente antes de testar'})
      const saldo=await asaas(cfg,'/finance/balance')
      let nome=null
      try { const info=await asaas(cfg,'/myAccount/commercialInfo'); nome=info.companyName || info.name || null } catch { /* conta sem permissão para dados comerciais */ }
      if(cfg.origem==='painel' && cfg.ambiente===(linha?.ambiente ?? 'sandbox')) await patchSv('/rest/v1/plataforma_gateways?id=eq.asaas',{conta_nome:nome,testado_em:new Date().toISOString()})
      return res.json({ok:true,ambiente:cfg.ambiente,saldo:saldo.balance ?? null,conta:nome,origem:cfg.origem})
    }

    // ------------------------------------------------------------------ E-mail da plataforma (SMTP)
    // Padrão Gmail + senha de app. Com conta e senha salvas, o envio fica ativo (sem botão separado).
    if(body.acao==='email_salvar') {
      const [linha]=await sv('/rest/v1/plataforma_email?select=*&id=eq.smtp')
      const usuario=String(body.usuario ?? linha?.usuario ?? '').trim().toLowerCase()
      const host=(String(body.host ?? '').trim().toLowerCase() || linha?.host || 'smtp.gmail.com')
      const porta=Number(body.porta || linha?.porta || 465)
      const senha=String(body.senha ?? '').replace(/\s+/g,'') // a senha de app do Google vem com espaços
      const nome=String(body.remetente_nome ?? '').trim().slice(0,80) || linha?.remetente_nome || 'LicitaForce'
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(usuario) || usuario.length>254) return res.status(400).json({error:'Informe o e-mail que vai enviar (ex.: contato.licitaforce@gmail.com)'})
      if(!/^[a-z0-9.-]{3,253}$/.test(host)) return res.status(400).json({error:'Servidor SMTP inválido'})
      if(![25,465,587,2525].includes(porta)) return res.status(400).json({error:'Porta deve ser 465 ou 587'})
      if(senha.length>500) return res.status(400).json({error:'Senha inválida'})
      if(linha?.usuario && linha.usuario!==usuario && !senha) return res.status(400).json({error:'Informe a senha de app do novo e-mail'})
      const dados={usuario,host,porta,remetente_nome:nome,remetente_email:usuario,boas_vindas:true,updated_at:new Date().toISOString()}
      if(senha) { dados.senha_cifrada=cifrar(senha,env); dados.testado_em=null }
      dados.ativo=!!(senha || linha?.senha_cifrada)
      await patchSv('/rest/v1/plataforma_email?id=eq.smtp',dados)
      return res.json({ok:true,configurado:dados.ativo})
    }
    if(body.acao==='email_testar') {
      const [[linha],eu]=await Promise.all([sv('/rest/v1/plataforma_email?select=*&id=eq.smtp'),banco('/auth/v1/user')])
      const cfg=montarSmtp(linha,env)
      if(!cfg) return res.status(400).json({error:'Salve o e-mail e a senha de app antes de testar'})
      const para=String(body.para ?? '').trim() || eu?.email
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para ?? '')) return res.status(400).json({error:'E-mail de destino inválido'})
      try { await enviarEmail(cfg,{para,...emailTeste()}) }
      catch(e) { return res.status(400).json({error:e.message}) }
      await patchSv('/rest/v1/plataforma_email?id=eq.smtp',{testado_em:new Date().toISOString()})
      return res.json({ok:true,para})
    }

    // ------------------------------------------------------------------ Cupons
    if(body.acao==='conferir_cupom') {
      if(!UUID.test(body.org ?? '')) return res.status(400).json({error:'Organização inválida'})
      let c
      try { c=await rpc('conferir_cupom',{p_codigo:String(body.codigo ?? ''),p_org:body.org,p_plano:body.plano?String(body.plano):null}) }
      catch(e) { return res.status(400).json({error:e.message}) }
      if(c?.erro) return res.status(400).json({error:c.erro})
      return res.json(c)
    }
    if(body.acao==='resgatar_cupom') {
      if(!UUID.test(body.org ?? '')) return res.status(400).json({error:'Organização inválida'})
      let r
      try { r=await rpc('resgatar_cupom_dias',{p_codigo:String(body.codigo ?? ''),p_org:body.org}) }
      catch(e) { return res.status(400).json({error:e.message}) }
      if(r?.erro) return res.status(400).json({error:r.erro})
      // Conta bloqueada por falta de contratação (teste encerrado, sem teste ou checkout sem pagamento): o cupom libera.
      const motivos=BLOQUEIOS_DE_CONTRATACAO.map(m=>`"${m}"`).join(',')
      await patchSv(`/rest/v1/organizations?id=eq.${body.org}&suspensa=eq.true&motivo_suspensao=in.(${encodeURIComponent(motivos)})`,{suspensa:false,motivo_suspensao:null}).catch(()=>{})
      // Conta sem plano ("cancelado": limite 0 de empresas) vira teste até a data do cupom; ao vencer, o banco bloqueia de novo.
      await patchSv(`/rest/v1/organizations?id=eq.${body.org}&plano=eq.cancelado`,{plano:'trial'}).catch(()=>{})
      // Confirma o acesso no e-mail cadastrado. Sem SMTP configurado, o cupom vale do mesmo jeito.
      let emailEnviado=false
      try {
        const [[linha],eu]=await Promise.all([sv('/rest/v1/plataforma_email?select=*&id=eq.smtp'),banco('/auth/v1/user')])
        const cfg=montarSmtp(linha,env)
        if(cfg?.ativo && eu?.email) {
          await enviarEmail(cfg,{para:eu.email,...emailCupomAcesso({nome:eu.user_metadata?.nome,email:eu.email,organizacao:r.organizacao,codigo:r.codigo,dias:r.valor,ate:r.ate})})
          emailEnviado=true
        }
      } catch { /* e-mail é complemento */ }
      return res.json({...r,emailEnviado})
    }

    if(body.acao==='dados_cobranca_assinatura') {
      if(!UUID.test(body.id??'')) return res.status(400).json({error:'Assinatura inválida.'})
      const [a]=await sv('/rest/v1/assinaturas?select=id,org_id,documento,status,pago_ate,gateway,gateway_cliente_id,gateway_assinatura_id&id=eq.'+body.id)
      if(!a || (body.org && a.org_id!==body.org)) return res.status(404).json({error:'Assinatura não encontrada.'})
      if(!admin && (await rpc('pode_gerir_cobranca',{p_org:a.org_id}))!==true) return res.status(403).json({error:'Somente o dono ou administrador pode editar os dados de cobrança.'})
      if(a.status!=='pendente' || a.pago_ate || a.gateway!=='asaas' || !a.gateway_assinatura_id || !a.gateway_cliente_id) {
        return res.status(409).json({error:'A edição no checkout está disponível para cobranças abertas e confirmadas pelo Asaas.'})
      }
      const dados=body.dados==null?null:dadosPagadorAsaas(body.dados)
      const {cfg}=await carregarAsaas()
      if(!cfg?.ativo) return res.status(503).json({error:'Não foi possível consultar os dados de cobrança agora.'})
      const subPath='/subscriptions/'+encodeURIComponent(a.gateway_assinatura_id)
      const sub=await asaas(cfg,subPath)
      if(sub.deleted || sub.status!=='ACTIVE' || sub.id!==a.gateway_assinatura_id || sub.externalReference!==a.id || sub.customer!==a.gateway_cliente_id) {
        return res.status(409).json({error:'O Asaas não confirmou o vínculo entre o pagador e este pedido.'})
      }
      const clientePath='/customers/'+encodeURIComponent(a.gateway_cliente_id)
      let cliente=await asaas(cfg,clientePath)
      if(cliente.deleted || cliente.id!==a.gateway_cliente_id || cliente.externalReference!==a.org_id) {
        return res.status(409).json({error:'O cadastro do pagador não pôde ser confirmado para esta organização.'})
      }
      if(dados) {
        const [{data:pagamentos,hasMore},emProcessamento]=await Promise.all([
          asaas(cfg,subPath+'/payments?limit=100'),
          sv(`/rest/v1/assinatura_faturas?select=id&assinatura_id=eq.${a.id}&or=(status.eq.paga,pagamento_iniciado_em.not.is.null)&limit=1`),
        ])
        if(!Array.isArray(pagamentos) || hasMore!==false || emProcessamento.length || pagamentos.some(p=>!ABERTOS.includes(p.status))) {
          return res.status(409).json({error:'Aguarde a confirmação do pagamento para evitar alterar uma cobrança em processamento.'})
        }
        cliente=await asaas(cfg,clientePath,{method:'PUT',body:dados})
        if(cliente.id!==a.gateway_cliente_id || cliente.cpfCnpj!==dados.cpfCnpj) return res.status(502).json({error:'O Asaas não confirmou os dados corrigidos.'})
      }
      const telefone=String(cliente.mobilePhone||cliente.phone||'').replace(/\D/g,'')
      return res.json({nome:cliente.name??'',email:cliente.email??'',documento:cliente.cpfCnpj??a.documento,telefone:telefone.length>11&&telefone.startsWith('55')?telefone.slice(2):telefone})
    }

    // Checkout da organização: autorização antes de acessar o gateway ou cobrar.
    if(['checkout_assinatura','pagar_cartao'].includes(body.acao)) {
      if(!UUID.test(body.id ?? '') || (body.fatura && !UUID.test(body.fatura))) return res.status(400).json({error:'Assinatura ou fatura inválida'})
      const modo=body.modo ?? null
      if(modo!==null && (!['pix','cartao','status'].includes(modo) || !UUID.test(body.org ?? '') ||
        (body.acao==='pagar_cartao' && (modo!=='cartao' || !/^pay_[a-z0-9]+$/i.test(body.fatura_gateway??'') || !Number.isSafeInteger(body.valor_centavos) || body.valor_centavos<=0)))) {
        return res.status(400).json({error:'Forma de pagamento ou referência inválida.'})
      }
      let [a]=await sv('/rest/v1/assinaturas?select=*&id=eq.'+body.id)
      if(!a || (modo && a.org_id!==body.org)) return res.status(404).json({error:'Assinatura não encontrada'})
      if(!admin && (await rpc('pode_gerir_cobranca',{p_org:a.org_id}))!==true) return res.status(403).json({error:'Somente o dono ou administrador pode acessar o checkout'})
      if(a.status==='cancelada') return res.status(409).json({error:'Assinatura cancelada'})
      if(!a.gateway_assinatura_id && !ambienteDaRevisao(a)) return res.status(409).json({error:'Assinatura em processamento. Aguarde e atualize.'})
      const {cfg}=await carregarAsaas()
      if(!a.gateway_assinatura_id) {
        a=await vincularAssinaturaEmRevisao(a,cfg)
        if(!a) return res.status(409).json({error:ASAAS_REVISAO_MSG})
      }
      if(!cfg?.ativo) return res.status(503).json({error:'Pagamentos temporariamente indisponíveis.'})
      let pagamento
      if(body.fatura) {
        const [f]=await sv('/rest/v1/assinatura_faturas?select=*&id=eq.'+body.fatura+'&assinatura_id=eq.'+a.id)
        if(!f) return res.status(404).json({error:'Fatura não encontrada nesta assinatura'})
        pagamento=await asaas(cfg,'/payments/'+encodeURIComponent(f.gateway_pagamento_id))
      } else {
        const lista=await faturasParaCheckout(cfg,a,!!modo)
        if(modo && lista.hasMore) return res.status(502).json({error:'O Asaas ainda não confirmou a lista completa de cobranças. Consulte novamente sem criar outro pedido.'})
        const ordenada=lista.data.sort((x,y)=>String(x.dueDate).localeCompare(String(y.dueDate)) || String(x.id).localeCompare(String(y.id)))
        // No pedido de entrada, uma fatura futura pendente não deve esconder a primeira já paga.
        pagamento=modo && !a.pago_ate
          ? ordenada.find(p=>ABERTOS.includes(p.status) || PAGOS.includes(p.status))
          : ordenada.find(p=>ABERTOS.includes(p.status)) ?? ordenada.filter(p=>PAGOS.includes(p.status)).at(-1)
      }
      if(!pagamento && modo && body.acao==='checkout_assinatura' && !body.fatura) {
        return res.json({aguardando_fatura:true,etapa_checkout:etapaFaturas([]),pago:false,pix:null,cartao_disponivel:false})
      }
      if(!pagamento) return res.status(409).json({error:'O Asaas ainda não disponibilizou uma fatura com pagamento disponível para esta assinatura.'})
      if(pagamento.deleted || pagamento.subscription!==a.gateway_assinatura_id) return res.status(409).json({error:'Fatura não pertence à assinatura'})
      if(modo && (!a.gateway_cliente_id || pagamento.customer!==a.gateway_cliente_id)) return res.status(409).json({error:'O Asaas não confirmou o pagador desta cobrança.'})
      if(modo && body.acao==='pagar_cartao' && (pagamento.id!==body.fatura_gateway || Math.round(pagamento.value*100)!==body.valor_centavos)) {
        return res.status(409).json({error:'A cobrança mudou. Confira o valor atualizado antes de pagar.'})
      }
      await rpc('processar_pagamento_asaas',{p_evento:'SYNC',p_pagamento:modo ? faturaParaSincronizar(a,pagamento) : pagamento},true)
      if(PAGOS.includes(pagamento.status)) await enviarAcessoPago(sv,pagamento,env).catch(()=>{})
      // Após timeout, só libera nova tentativa depois de consultar o gateway e aguardar a requisição anterior encerrar.
      if(body.acao==='checkout_assinatura' && pagamento.status==='PENDING') {
        const limite=new Date(Date.now()-120000).toISOString()
        await patchSv('/rest/v1/assinatura_faturas?gateway_pagamento_id=eq.'+encodeURIComponent(pagamento.id)+'&pagamento_iniciado_em=lt.'+encodeURIComponent(limite),{pagamento_iniciado_em:null})
      }
      let avisoRecorrencia=null
      if(body.acao==='pagar_cartao' && !PAGOS.includes(pagamento.status)) {
        if(!cfg?.ativo) return res.status(503).json({error:'Pagamentos estão desativados pela plataforma'})
        if(!ABERTOS.includes(pagamento.status) || !['UNDEFINED','CREDIT_CARD'].includes(pagamento.billingType)) return res.status(409).json({error:'Esta fatura não aceita pagamento por cartão'})
        const cartao=dadosCartao(body,req)
        const [f]=await patchSv('/rest/v1/assinatura_faturas?gateway_pagamento_id=eq.'+encodeURIComponent(pagamento.id)+'&pagamento_iniciado_em=is.null',{pagamento_iniciado_em:new Date().toISOString()})
        if(!f) return res.status(409).json({error:'Já existe uma tentativa em processamento. Atualize para conferir o pagamento antes de tentar novamente.'})
        try {
          pagamento=await asaas(cfg,'/payments/'+encodeURIComponent(pagamento.id)+'/payWithCreditCard',{method:'POST',body:cartao,timeout:65000})
        } catch(e) {
          // Uma recusa explícita pode ser corrigida. Timeout ou 5xx mantêm a trava até conciliação.
          if(e instanceof ErroAsaas && e.status===400) await patchSv('/rest/v1/assinatura_faturas?id=eq.'+f.id,{pagamento_iniciado_em:null})
          throw e
        }
        await rpc('processar_pagamento_asaas',{p_evento:'SYNC',p_pagamento:modo ? faturaParaSincronizar(a,pagamento) : pagamento},true)
      if(PAGOS.includes(pagamento.status)) await enviarAcessoPago(sv,pagamento,env).catch(()=>{})
        // O cartão tokenizado no Asaas será usado nas próximas cobranças da assinatura.
        if(PAGOS.includes(pagamento.status)) {
          try {
            await asaas(cfg,'/subscriptions/'+encodeURIComponent(a.gateway_assinatura_id)+'/creditCard',{method:'PUT',body:pagamento.creditCard?.creditCardToken?{creditCardToken:pagamento.creditCard.creditCardToken,remoteIp:cartao.remoteIp}:cartao,timeout:15000})
          } catch {
            avisoRecorrencia='Pagamento confirmado. Fale com o suporte para conferir o cartão das próximas cobranças.'
            await patchSv('/rest/v1/assinaturas?id=eq.'+a.id,{erro:'Pagamento processado; conferir cartão da recorrência no Asaas.'}).catch(()=>{})
          }
        }
      }
      const checkout=await apresentarPagamento(cfg,pagamento,body.codigos!==false && (!modo || modo==='pix'),modo)
      if(modo) checkout.cartao_disponivel=ABERTOS.includes(pagamento.status) && ['UNDEFINED','CREDIT_CARD'].includes(pagamento.billingType)
      if(avisoRecorrencia) checkout.aviso=avisoRecorrencia
      return res.json(checkout)
    }

    // ------------------------------------------------------------------ Assinaturas recorrentes
    if(body.acao==='checkout_cliente') {
      if(!UUID.test(body.org ?? '')) return res.status(400).json({error:'Organização inválida'})
      if(!admin && await rpc('pode_gerir_cobranca',{p_org:body.org})!==true) return res.status(403).json({error:'Você não administra esta organização'})
      let [a]=await sv(`/rest/v1/assinaturas?select=*&org_id=eq.${body.org}&status=neq.cancelada`)
      if(!a?.gateway_assinatura_id && !ambienteDaRevisao(a)) return res.status(409).json({error:'Escolha um plano para iniciar o pagamento.'})
      const {cfg}=await carregarAsaas()
      if(!cfg?.ativo) return res.status(503).json({error:'Pagamentos temporariamente indisponíveis.'})
      if(!a.gateway_assinatura_id) {
        a=await vincularAssinaturaEmRevisao(a,cfg)
        if(!a) return res.status(409).json({error:ASAAS_REVISAO_MSG})
      }
      const {data:pagamentos}=await faturasParaCheckout(cfg,a)
      let emailResultado=''
      for(const p of pagamentos) {
        const resultado=await rpc('processar_pagamento_asaas',{p_evento:'SYNC',p_pagamento:p},true)
        if(resultado==='acesso liberado') emailResultado=await enviarAcessoPago(sv,p,env)
      }
      const [atual]=await sv(`/rest/v1/assinaturas?select=status,pago_ate,boas_vindas_em&id=eq.${a.id}`)
      const [org]=await sv(`/rest/v1/organizations?select=suspensa,motivo_suspensao&id=eq.${a.org_id}`)
      const pago=!!atual?.pago_ate && atual.pago_ate>=hojeSP()
      const p=pagamentos.sort((x,y)=>String(x.dueDate).localeCompare(String(y.dueDate))).find(p=>ABERTOS.includes(p.status))
      let pix=null, boleto=null
      if(!pago && p) {
        if(['PIX','BOLETO','UNDEFINED'].includes(p.billingType)) pix=await asaas(cfg,`/payments/${encodeURIComponent(p.id)}/pixQrCode`).catch(()=>null)
        if(p.billingType==='BOLETO') boleto=await asaas(cfg,`/payments/${encodeURIComponent(p.id)}/identificationField`).catch(()=>null)
      }
      return res.json({assinatura_id:a.id,pago,liberado:pago && !org?.suspensa,email_enviado:!!atual?.boas_vindas_em,email_falhou:emailResultado.includes('falhou'),
        valor_centavos:a.valor_centavos,plano:a.plano_id,ciclo:a.ciclo,pix,boleto,
        url:p?.invoiceUrl ?? a.link_pagamento,boleto_url:p?.bankSlipUrl ?? null})
    }
    if(body.acao==='assinar') {
      if(!UUID.test(body.org ?? '')) return res.status(400).json({error:'Organização inválida'})
      const {cfg}=await carregarAsaas()
      if(!cfg?.ativo) return res.status(503).json({error:'Pagamentos ainda não ativados pela plataforma. Fale com o atendimento.'})
      if(!admin && (await rpc('pode_gerir_cobranca',{p_org:body.org}))!==true) return res.status(403).json({error:'Somente o dono ou um administrador da organização contrata o plano'})
      const escolha=body.emitir_por ?? null
      if(escolha!==null && !['pix','cartao'].includes(escolha)) return res.status(400).json({error:'Escolha Pix ou cartão para continuar.'})
      const formaSolicitada=escolha==='pix'?'PIX':escolha==='cartao'?'CREDIT_CARD':String(body.forma??'UNDEFINED')
      const pagador=body.pagador==null?null:dadosPagadorAsaas({...body.pagador,documento:body.documento,telefone:body.telefone})
      // Um 5xx pode ter ocorrido depois de o Asaas criar a assinatura. Preserve a referência para conferência.
      const [emRevisao]=await sv(`/rest/v1/assinaturas?select=id,erro,reservado_em,documento,plano_id,ciclo,gateway_cliente_id,valor_centavos&org_id=eq.${body.org}&erro=like.${encodeURIComponent(ASAAS_REVISAO_PREFIXO+'*')}&status=eq.pendente&limit=1`)
      if(emRevisao) {
        const ciclo=body.ciclo==='anual'?'anual':'mensal'
        const conferivel=ambienteDaRevisao(emRevisao)===cfg.ambiente
          && !envioEmCurso(emRevisao)
          && emRevisao.documento===String(body.documento??'').replace(/\D/g,'')
          && emRevisao.plano_id===body.plano && emRevisao.ciclo===ciclo
          && !String(body.cupom??'').trim()
        if(!conferivel) return res.status(409).json({error:ASAAS_REVISAO_MSG})
        // Um pedido descontado ainda precisa que o Master confirme o cupom antes de vincular.
        const preco=ciclo==='anual'?'anual_centavos':'mensal_centavos'
        const [plano]=await sv(`/rest/v1/plataforma_planos?select=${preco}&id=eq.${encodeURIComponent(emRevisao.plano_id)}`)
        if(plano?.[preco]!==emRevisao.valor_centavos) return res.status(409).json({error:ASAAS_REVISAO_MSG})
        const vinculada=await vincularAssinaturaEmRevisao({...emRevisao,org_id:body.org},cfg)
        if(!vinculada) return res.status(409).json({error:ASAAS_REVISAO_MSG})
        await guardarOrigem(sv,vinculada.id,body.origem_venda)
        return res.json({id:vinculada.id,url:vinculada.link_pagamento,valor_centavos:vinculada.valor_centavos,reaproveitada:true})
      }
      // Pedido ainda não pago: mesmo plano e ciclo reaproveita a cobrança; outro plano/ciclo substitui o pedido.
      // Assim o cliente pode voltar, trocar de plano ou gerar de novo sem esbarrar em "assinatura em vigor".
      const [existente]=await sv(`/rest/v1/assinaturas?select=*&org_id=eq.${body.org}&status=eq.pendente&pago_ate=is.null&gateway_assinatura_id=not.is.null`)
      if(existente) {
        const ciclo=body.ciclo==='anual'?'anual':'mensal'
        const gidE=encodeURIComponent(existente.gateway_assinatura_id)
        const lista=escolha ? await faturasParaCheckout(cfg,existente,true) : await asaas(cfg,`/subscriptions/${gidE}/payments?limit=100`).catch(e=>{ if(e.status===404) return {data:[]}; throw e })
        const pagos=(lista.data ?? []).filter(p=>PAGOS.includes(p.status))
        if(pagos.length) {
          if(escolha && lista.hasMore) return res.status(409).json({error:'O Asaas retornou uma lista parcial. Aguarde a conferência deste pedido.'})
          for(const p of lista.data) await rpc('processar_pagamento_asaas',{p_evento:'SYNC',p_pagamento:escolha?faturaParaSincronizar(existente,p):p},true)
          return res.status(409).json({error:'O pagamento deste pedido já foi confirmado. Atualize a página.',pago:true})
        }
        // Cupom já aplicado neste mesmo pedido conta como "sem mudança": reaproveita em vez de recusar por "já usou".
        const cupomPedido=String(body.cupom ?? '').trim().toUpperCase()
        const [jaComCupom]=cupomPedido?await sv(`/rest/v1/cupom_resgates?select=id&assinatura_id=eq.${existente.id}&cupom=eq.${encodeURIComponent(cupomPedido)}`):[]
        if(existente.plano_id===String(body.plano ?? '') && existente.ciclo===ciclo && (!cupomPedido || jaComCupom)) {
          await guardarOrigem(sv,existente.id,body.origem_venda)
          return res.json({id:existente.id,url:existente.link_pagamento,valor_centavos:existente.valor_centavos,reaproveitada:true})
        }
        if(escolha) return res.status(409).json({error:'Já há um pedido em aberto nesta organização. Confira esse pedido antes de criar outro com plano ou ciclo diferente.'})
        const [tentando]=await sv(`/rest/v1/assinatura_faturas?select=id&assinatura_id=eq.${existente.id}&pagamento_iniciado_em=gt.${encodeURIComponent(new Date(Date.now()-120000).toISOString())}`)
        if(tentando) return res.status(409).json({error:'Há um pagamento com cartão em processamento neste pedido. Aguarde alguns instantes.'})
        await asaas(cfg,`/subscriptions/${gidE}`,{method:'DELETE'}).catch(e=>{ if(e.status!==404) throw e })
        await patchSv(`/rest/v1/assinaturas?id=eq.${existente.id}`,{status:'cancelada',cancelada_em:new Date().toISOString(),motivo_cancelamento:'Substituída por outro plano ou ciclo no checkout'})
        // O cupom do pedido descartado (nunca pago) volta a valer para o pedido novo.
        const soltos=await sv(`/rest/v1/cupom_resgates?assinatura_id=eq.${existente.id}`,{method:'DELETE',headers:{Prefer:'return=representation'}}).catch(()=>[])
        for(const r of soltos ?? []) {
          const [c]=await sv(`/rest/v1/cupons?select=usos&codigo=eq.${encodeURIComponent(r.cupom)}`).catch(()=>[])
          if(c?.usos>0) await patchSv(`/rest/v1/cupons?codigo=eq.${encodeURIComponent(r.cupom)}&usos=eq.${c.usos}`,{usos:c.usos-1}).catch(()=>{})
        }
      }
      // Cupom de desconto: confere antes de preparar o pedido (código errado não deixa pedido pela metade).
      let cupom=null
      if(String(body.cupom ?? '').trim()) {
        try { cupom=await rpc('conferir_cupom',{p_codigo:String(body.cupom),p_org:body.org,p_plano:String(body.plano ?? '')}) }
        catch(e) { return res.status(400).json({error:e.message}) }
        if(cupom?.erro) return res.status(400).json({error:cupom.erro})
        if(cupom.tipo==='dias') return res.status(400).json({error:'Este cupom é de dias de acesso: use-o em “Tenho um cupom”.'})
      }
      const id=await rpc('preparar_assinatura',{p_org:body.org,p_plano:String(body.plano ?? ''),p_ciclo:String(body.ciclo ?? ''),p_forma:formaSolicitada,p_documento:String(body.documento ?? '')})
      let [a]=await patchSv(`/rest/v1/assinaturas?id=eq.${id}&reservado_em=is.null`,{reservado_em:new Date().toISOString()})
      if(!a) return res.status(409).json({error:'Pedido em processamento em outra sessão'})
      await guardarOrigem(sv,a.id,body.origem_venda)
      if(cupom) {
        const desconto=cupom.tipo==='percentual'?Math.round(a.valor_centavos*cupom.valor/100):cupom.valor
        ;[a]=await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,{valor_centavos:Math.max(100,a.valor_centavos-desconto)})
      }
      let criada=null
      let etapa='preparar'
      let cliente=null
      try {
        const [[org],[plano],anteriores,usuario]=await Promise.all([
          sv(`/rest/v1/organizations?select=id,nome&id=eq.${a.org_id}`),
          sv(`/rest/v1/plataforma_planos?select=nome&id=eq.${a.plano_id}`),
          sv(`/rest/v1/assinaturas?select=gateway_cliente_id&org_id=eq.${a.org_id}&documento=eq.${a.documento}&gateway_cliente_id=not.is.null&limit=1`),
          banco('/auth/v1/user'),
        ])
        cliente=anteriores[0]?.gateway_cliente_id
        if(cliente && pagador) {
          etapa='cliente'
          const perfil=await asaas(cfg,`/customers/${encodeURIComponent(cliente)}`).catch(e=>{ if(e.status===404) return null; throw e })
          if(!perfil || perfil.deleted || perfil.externalReference!==a.org_id || perfil.id!==cliente
            || Object.entries(pagador).some(([campo,valor])=>perfil[campo]!==valor)) cliente=null
        }
        if(!cliente) {
          const fone=String(body.telefone ?? '').replace(/\D/g,'')
          etapa='cliente'
          const contato=pagador??{name:org.nome,cpfCnpj:a.documento,email:usuario?.email || undefined,mobilePhone:fone.length>=10 && fone.length<=11?fone:undefined}
          const c=await asaas(cfg,'/customers',{method:'POST',body:{...contato,externalReference:a.org_id,notificationDisabled:false}})
          cliente=c.id
        }
        const retorno=`${(env.BILLING_PUBLIC_URL || URL_SITE).replace(/\/$/,'')}/obrigado?org=${a.org_id}`
        if(escolha && a.forma!==formaSolicitada) throw Object.assign(new Error('A forma de pagamento do pedido existente é diferente. Recarregue para conferir.'),{status:409})
        const corpo=corpoAssinatura(a,cliente,plano?.nome ?? a.plano_id)
        // Deixe o marcador registrado antes do POST: também protege se a função cair sem responder.
        const [emEnvio]=await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}&status=eq.pendente`,{gateway_cliente_id:cliente,erro:ASAAS_REVISAO_PREFIXO+cfg.ambiente+':enviando'})
        if(!emEnvio) throw new Error('O pedido não está mais disponível.')
        etapa='assinatura'
        try { criada=await asaas(cfg,'/subscriptions',{method:'POST',body:escolha ? corpo : {...corpo,callback:{successUrl:retorno,autoRedirect:true}}}) }
        catch(e) {
          // O Asaas só aceita successUrl no domínio cadastrado em Minha Conta → Informações. Sem ele, a cobrança
          // segue sem o redirecionamento: a liberação vem do webhook e a tela do checkout acompanha o pagamento.
          if(!escolha && e.status===400 && /successUrl|dom[ií]nio/i.test(e.message)) {
            console.warn('Asaas recusou o successUrl; assinatura criada sem redirecionamento:',e.message)
            criada=await asaas(cfg,'/subscriptions',{method:'POST',body:corpo})
          } else if(ASAAS_INDEFINIDO(e)) {
            criada=await acharAssinaturaAsaas(cfg,a,cliente)
            if(!criada) throw e
          } else throw e
        }
        if(!criada?.id || (escolha && (criada.customer!==cliente || criada.externalReference!==a.id
            || (criada.billingType && criada.billingType!==formaSolicitada)))) {
          criada=null
          throw new Error('O Asaas não confirmou o vínculo da assinatura.')
        }
        etapa='vincular'
        const atual={...a,gateway_cliente_id:cliente,gateway_assinatura_id:criada.id}
        // Grave o vínculo confirmado antes de consultar a fatura; falha de leitura nunca recria a assinatura.
        await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,{gateway_cliente_id:cliente,gateway_assinatura_id:criada.id,proximo_vencimento:criada.nextDueDate ?? null,erro:null})
        let consultaConfirmada=true
        const pagamentos=await (escolha ? faturasParaCheckout(cfg,atual,true) : listarFaturasAssinatura(cfg,criada.id)).catch(()=>{
          consultaConfirmada=false;return {data:[]}
        })
        const primeiro=(pagamentos.data ?? []).sort((x,y)=>String(x.dueDate).localeCompare(String(y.dueDate)))[0]
        if(primeiro?.invoiceUrl?.startsWith('https://')) await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,{link_pagamento:primeiro.invoiceUrl})
        for(const p of pagamentos.data ?? []) await rpc('processar_pagamento_asaas',{p_evento:'SYNC',p_pagamento:escolha?faturaParaSincronizar(atual,p):p},true)
        if(cupom) await rpc('registrar_cupom_desconto',{p_codigo:cupom.codigo,p_org:a.org_id,p_usuario:usuario?.id ?? null,p_assinatura:a.id},true).catch(()=>{})
        return res.json({id:a.id,url:primeiro?.invoiceUrl ?? null,valor_centavos:a.valor_centavos,...(escolha?{forma:formaSolicitada,etapa_checkout:!consultaConfirmada||pagamentos.hasMore?'consulta_pendente':etapaFaturas(pagamentos.data)}:{})})
      } catch(e) {
        const httpAsaas=e instanceof ErroAsaas?e.status:null
        if(etapa==='cliente' || etapa==='assinatura' || etapa==='vincular') {
          // Não grave documentos, chaves, e-mail ou o corpo do gateway no log.
          console.warn('checkout_asaas_falhou',{pedido:a.id,ambiente:cfg.ambiente,etapa,statusAsaas:httpAsaas})
        }
        if(!criada && etapa==='assinatura' && ASAAS_INDEFINIDO(e)) {
          // Não repita POST. A mesma referência permite confirmar a tentativa via Asaas.
          await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,{gateway_cliente_id:cliente,erro:ASAAS_REVISAO_PREFIXO+cfg.ambiente+':'+(httpAsaas??'sem_resposta')})
          return res.status(502).json({error:ASAAS_REVISAO_MSG})
        }
        await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,criada?{gateway_cliente_id:cliente,gateway_assinatura_id:criada.id,erro:String(e.message).slice(0,300)}:{status:'cancelada',cancelada_em:new Date().toISOString(),motivo_cancelamento:'Falha ao criar no gateway',erro:String(e.message).slice(0,300)}).catch(()=>{})
        if(etapa==='cliente' && ASAAS_INDEFINIDO(e)) return res.status(502).json({error:'O Asaas não confirmou o cadastro para cobrança. Nenhuma assinatura foi solicitada nesta tentativa. Peça ao suporte para conferir o cadastro.'})
        throw e
      }
    }
    if(['trocar_plano','cancelar_assinatura','sincronizar'].includes(body.acao)) {
      if(!UUID.test(body.id ?? '')) return res.status(400).json({error:'Assinatura inválida'})
      const [a]=await sv(`/rest/v1/assinaturas?select=*&id=eq.${body.id}`)
      if(!a) return res.status(404).json({error:'Assinatura não encontrada'})
      if(!admin && (await rpc('pode_gerir_cobranca',{p_org:a.org_id}))!==true) return res.status(403).json({error:'Somente o dono ou um administrador da organização altera a assinatura'})
      if(a.status==='cancelada') return res.status(409).json({error:'Assinatura já cancelada'})
      const {cfg}=await carregarAsaas()
      const gid=a.gateway_assinatura_id && encodeURIComponent(a.gateway_assinatura_id)

      if(body.acao==='cancelar_assinatura') {
        if(!admin && String(a.erro??'').startsWith(ASAAS_REVISAO_PREFIXO)) return res.status(409).json({error:ASAAS_REVISAO_MSG})
        if(gid) await asaas(cfg,`/subscriptions/${gid}`,{method:'DELETE'}).catch(e=>{ if(e.status!==404) throw e })
        await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,{status:'cancelada',cancelada_em:new Date().toISOString(),motivo_cancelamento:String(body.motivo ?? (admin?'Cancelada pelo master':'Cancelada pelo cliente')).slice(0,300)})
        return res.json({ok:true,acesso_ate:a.pago_ate})
      }
      if(body.acao==='trocar_plano') {
        if(!gid) return res.status(409).json({error:'Assinatura ainda não criada no gateway'})
        const ciclo=body.ciclo==='anual'?'anual':'mensal'
        const [p]=await sv(`/rest/v1/plataforma_planos?select=*&id=eq.${encodeURIComponent(String(body.plano ?? ''))}`)
        if(!p || ['trial','cancelado'].includes(p.id) || (!p.ativo && !admin)) return res.status(400).json({error:'Plano indisponível'})
        const valor=ciclo==='anual'?p.anual_centavos:p.mensal_centavos
        if(valor<100) return res.status(400).json({error:'Plano sem valor para cobrança'})
        await asaas(cfg,`/subscriptions/${gid}`,{method:'PUT',body:{value:valor/100,cycle:ciclo==='anual'?'YEARLY':'MONTHLY',description:`LicitaForce · Plano ${p.nome} (${ciclo})`,updatePendingPayments:true}})
        await patchSv(`/rest/v1/assinaturas?id=eq.${a.id}`,{plano_id:p.id,ciclo,valor_centavos:valor})
        // Plano mais caro só vale depois que a fatura com o valor novo for paga (o webhook aplica o plano).
        // Assim ninguém paga o plano barato, troca para o caro e usa o caro sem pagar a diferença.
        const upgrade=!admin && valor>Number(a.valor_centavos ?? 0)
        if(a.status==='ativa' && !upgrade) await patchSv(`/rest/v1/organizations?id=eq.${a.org_id}`,{plano:p.id})
        return res.json({ok:true,valor_centavos:valor,apos_pagamento:a.status==='ativa' && upgrade})
      }
      // sincronizar (somente master): reprocessa as cobranças direto do Asaas, útil se um webhook se perdeu.
      if(!gid) return res.status(409).json({error:'Assinatura ainda não criada no gateway'})
      if(!cfg?.apiKey) return res.status(503).json({error:'A conta Asaas do ambiente em uso não está configurada.'})
      // 404 não significa cancelamento: a conta/ambiente consultado pode não ser a origem.
      const sub=await asaas(cfg,`/subscriptions/${gid}`).catch(e=>{ if(e.status===404) return null; throw e })
      if(!sub || sub.id!==a.gateway_assinatura_id || sub.externalReference!==a.id || !a.gateway_cliente_id || sub.customer!==a.gateway_cliente_id) {
        return res.status(409).json({error:'O Asaas não confirmou esta assinatura e seu pagador no ambiente em uso. Nenhum vínculo foi alterado.'})
      }
      const encerrada=sub.deleted===true || sub.status==='INACTIVE'
      const pagamentos=encerrada?{data:[],hasMore:false}:await faturasParaCheckout(cfg,a,true)
      if(pagamentos.hasMore) return res.status(409).json({error:'O Asaas retornou uma lista parcial. Nenhuma fatura foi sincronizada.'})
      for(const p of pagamentos.data) await rpc('processar_pagamento_asaas',{p_evento:'SYNC',p_pagamento:faturaParaSincronizar(a,p)},true)
      if(encerrada) await rpc('encerrar_assinatura_gateway',{p_gateway_id:a.gateway_assinatura_id,p_motivo:'Encerrada no Asaas (sincronização)'},true)
      return res.json({ok:true,faturas:pagamentos.data.length,encerrada,etapa_checkout:encerrada?'assinatura_encerrada':etapaFaturas(pagamentos.data)})
    }

    // ------------------------------------------------------------------ Cobranças avulsas (master)
    // O Asaas configurado no painel também atende os links avulsos.
    let envPag=env
    if(env.SUPABASE_SERVICE_ROLE_KEY) {
      const {cfg}=await carregarAsaas().catch(()=>({cfg:null}))
      if(cfg?.origem==='painel' && cfg.ativo) envPag={...env,ASAAS_API_KEY:cfg.apiKey,ASAAS_ENV:cfg.ambiente,PAYMENTS_ENABLED_PROVIDERS:[env.PAYMENTS_ENABLED_PROVIDERS ?? '','asaas'].join(',')}
    }
    const cfgPag=configuracao(envPag)
    if(body.acao==='configuracao') return res.json({gateways:cfgPag})
    if(!['checkout','verificar'].includes(body.acao) || !UUID.test(body.id ?? '')) return res.status(400).json({error:'Ação ou cobrança inválida'})
    const [c]=await banco('/rest/v1/plataforma_cobrancas?select=*&id=eq.'+body.id)
    if(!c) return res.status(404).json({error:'Cobrança não encontrada'})
    const g=cfgPag.find(x=>x.id===c.gateway)
    if(!g?.habilitado || !g.credenciais || !g.configurado) return res.status(503).json({error:'Provedor ainda não ativado. Configure as credenciais no servidor e habilite o gateway.'})
    const patch=(dados,filtro='')=>banco('/rest/v1/plataforma_cobrancas?id=eq.'+c.id+filtro,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(dados)},true)
    if(body.acao==='checkout') {
      if(c.checkout_url) return res.json({url:c.checkout_url})
      if(c.status!=='rascunho') return res.status(409).json({error:'Esta cobrança já foi processada. Confira no provedor antes de emitir outra.'})
      if(c.vencimento<hojeSP()) return res.status(400).json({error:'Cobrança vencida. Emita uma nova cobrança.'})
      const reservado=await patch({status:'gerando'},'&status=eq.rascunho')
      if(!reservado?.length) return res.status(409).json({error:'Cobrança em processamento em outra sessão'})
      try {
        const resultado=await criarCheckout(c,envPag)
        if(!resultado.gateway_id || !resultado.checkout_url?.startsWith('https://')) throw new Error('Resposta de checkout inválida')
        await patch({...resultado,status:'pendente'},'&status=eq.gerando')
        return res.json({url:resultado.checkout_url})
      } catch(e) {
        await patch({status:'revisao'},'&status=eq.gerando')
        throw e
      }
    }
    if(!c.gateway_id) return res.status(409).json({error:'Gere o checkout antes de verificar'})
    if(c.status==='paga') return res.json({pago:true})
    const pago=await consultarPagamento(c,envPag,{transaction_nsu:String(body.transaction_nsu ?? '').slice(0,200),slug:String(body.slug ?? '').slice(0,200)})
    await patch({verificado_em:new Date().toISOString(),...(pago?{status:'paga',confirmado_em:new Date().toISOString()}:{})})
    return res.json({pago})
  } catch(e) {
    const status=[400,401,403,404,409].includes(e.status)?e.status:e instanceof ErroAsaas?(e.status===503?503:502):e.status===400||e.status===409?400:e.status===503?503:502
    return res.status(status).json({error:e instanceof ErroAsaas?`Asaas: ${e.message}`:(e.message || 'Falha na integração de pagamentos')})
  }
}
