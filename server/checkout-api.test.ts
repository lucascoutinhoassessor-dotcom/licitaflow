import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from '../api/pagamentos.js'

const id='11111111-1111-1111-1111-111111111111'
const fatura='22222222-2222-2222-2222-222222222222'
const a={id,org_id:'33333333-3333-3333-3333-333333333333',gateway:'asaas',gateway_cliente_id:'cus_1',gateway_assinatura_id:'sub_1',status:'pendente'}
const cliente={id:a.gateway_cliente_id,externalReference:a.org_id,name:'Nome anterior',email:'anterior@example.com',cpfCnpj:'52998224725',mobilePhone:'11988887777',informacao_privada:'não retornar'}
const novoPagador={nome:'Nome corrigido',email:'financeiro@example.com',documento:'11.222.333/0001-81',telefone:'(11) 97777-8888'}
const pagamento={id:'pay_1',subscription:'sub_1',customer:'cus_1',billingType:'CREDIT_CARD',status:'PENDING',value:197,dueDate:'2027-01-01'}
const res=()=>({setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()})
const cartao=()=>({nome:'Teste Pagador',numero:'5162306219378829',mes:'12',ano:String(new Date().getFullYear()+2),cvv:'318'})
const titular={nome:'Teste Pagador',email:'teste@example.com',documento:'24971563792',cep:'89223005',numero:'277',telefone:'47998781877'}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()})

function montar(op: {permissao?:boolean;bloqueado?:boolean;status?:string;falha?:number|'timeout';faturaOutra?:boolean;vazio?:boolean;clienteOutro?:boolean;reserva?:boolean;alternativa?:boolean;emRevisao?:boolean;registrada?:'mesma'|'outra';pagadorDaFaturaOutro?:boolean;duas?:boolean;forma?:string;porReferencia?:'certa'|'outra';refPagamentoOutro?:boolean}={}) {
  vi.stubEnv('SUPABASE_URL','https://teste.supabase.co');vi.stubEnv('SUPABASE_ANON_KEY','anon');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','service')
  vi.stubEnv('ASAAS_API_KEY','asaas-teste');vi.stubEnv('ASAAS_ENV','sandbox');vi.stubEnv('PAYMENTS_ENABLED_PROVIDERS','asaas');vi.stubEnv('VERCEL','1')
  const fetch=vi.fn(async (url:string,options:RequestInit={})=>{
    const u=String(url)
    if(u.includes('/rpc/is_platform_admin'))return Response.json(false)
    if(u.includes('/rpc/pode_gerir_cobranca'))return Response.json(op.permissao!==false)
    if(u.includes('/rpc/processar_pagamento_asaas'))return Response.json('fatura registrada')
    if(u.includes('/rest/v1/assinaturas?')) {
      if(options.method==='PATCH') return Response.json([a])
      const incerta={...a,gateway_assinatura_id:null,valor_centavos:19700,ciclo:'mensal',erro:'asaas_assinatura_incerta:sandbox:500'}
      return Response.json([op.emRevisao?incerta:a])
    }
    if(u.includes('/plataforma_gateways?'))return Response.json([])
    if(u.includes('/assinatura_faturas?')) {
      if(u.includes('pagamento_iniciado_em.not.is.null'))return Response.json(op.reserva?[{id:fatura}]:[])
      if(options.method==='PATCH')return Response.json(op.bloqueado?[]:[{id:fatura}])
      if(u.includes('select=gateway_pagamento_id')) return Response.json(op.registrada?[{gateway_pagamento_id:'pay_1'}]:[])
      return Response.json(op.faturaOutra?[]:[{id:fatura,assinatura_id:id,gateway_pagamento_id:'pay_1'}])
    }
    if(u.includes('/payWithCreditCard')){
      if(op.falha==='timeout')throw new DOMException('Tempo esgotado','TimeoutError')
      if(op.falha)return Response.json({errors:[{description:'Cartão recusado'}]},{status:op.falha})
      return Response.json({...pagamento,status:'CONFIRMED',creditCard:{creditCardToken:'token-privado'}})
    }
    if(u.includes('/subscriptions/sub_1/creditCard'))return Response.json({id:'sub_1'})
    if(u.includes('/subscriptions/sub_1/payments')) {
      const atual={...pagamento,customer:op.pagadorDaFaturaOutro?'cus_desconhecido':'cus_1',billingType:op.forma??pagamento.billingType,...(op.refPagamentoOutro?{externalReference:fatura}:{}),status:op.status??'PENDING'}
      return Response.json({hasMore:false,data:op.vazio?[]:op.duas?[{...atual,id:'pay_futura',status:'PENDING',dueDate:'2027-02-01'},atual]:[atual]})
    }
    if(u.includes('/payments?subscription=sub_1')) {
      const outra={...pagamento,id:'pay_outra',subscription:'sub_outra'}
      const pix={...pagamento,billingType:'PIX',invoiceUrl:'https://www.asaas.com/i/fatura-existente'}
      return Response.json({hasMore:false,data:op.alternativa?[outra,pix]:[outra]})
    }
    if(u.includes('/payments?externalReference=')) {
      const query=new URL(u).searchParams
      expect(query.get('externalReference')).toBe(a.id)
      expect(query.get('customer')).toBe(a.gateway_cliente_id)
      return Response.json({hasMore:false,data:op.porReferencia?[{
        ...pagamento,billingType:'PIX',externalReference:op.porReferencia==='certa'?a.id:fatura,
      }]:[]})
    }
    if(u.endsWith('/payments/pay_1/pixQrCode'))return Response.json({encodedImage:'imagem',payload:'codigo-pix'})
    if(u.includes('/subscriptions?externalReference=')) return Response.json({hasMore:false,data:[{
      id:a.gateway_assinatura_id,customer:a.gateway_cliente_id,externalReference:a.id,status:'ACTIVE',deleted:false,value:197,cycle:'MONTHLY',
    }]})
    if(u.endsWith('/subscriptions/sub_1'))return Response.json({id:a.gateway_assinatura_id,customer:a.gateway_cliente_id,externalReference:a.id,status:'ACTIVE',deleted:false})
    if(u.endsWith('/customers/cus_1')) {
      if(options.method==='PUT')return Response.json({...cliente,...JSON.parse(String(options.body))})
      return Response.json({...cliente,externalReference:op.clienteOutro?fatura:a.org_id})
    }
    if(u.endsWith('/payments/pay_1'))return Response.json({...pagamento,status:op.status ?? 'PENDING',...(op.registrada?{
      subscription:op.registrada==='mesma'?'sub_1':'sub_outra',billingType:'PIX',invoiceUrl:'https://www.asaas.com/i/fatura-existente',
    }:{})})
    throw new Error('URL inesperada: '+u)
  })
  vi.stubGlobal('fetch',fetch)
  return fetch
}
async function chamar(body:Record<string,unknown>) {
  const r=res()
  await handler({method:'POST',headers:{authorization:'Bearer usuario','x-forwarded-for':'203.0.113.10'},body:{id,...body}},r)
  return r
}

describe('autorização e confirmação no checkout',()=>{
  it('nega outra organização antes de acessar credenciais ou dados do gateway',async()=>{
    const fetch=montar({permissao:false}),r=await chamar({acao:'checkout_assinatura'})
    expect(r.status).toHaveBeenCalledWith(403)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('asaas.com')||String(u).includes('plataforma_gateways'))).toBe(false)
  })
  it('recusa fatura que pertence a outra assinatura',async()=>{
    const fetch=montar({faturaOutra:true}),r=await chamar({acao:'checkout_assinatura',fatura})
    expect(r.status).toHaveBeenCalledWith(404)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('/payments/pay_1'))).toBe(false)
  })
  it('sincroniza o pagamento confirmado sem cobrar de novo',async()=>{
    const fetch=montar({status:'CONFIRMED'}),r=await chamar({acao:'pagar_cartao'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({pago:true}))
    expect(fetch.mock.calls.some(([u])=>String(u).includes('payWithCreditCard'))).toBe(false)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('processar_pagamento_asaas'))).toBe(true)
  })
  it('fatura ainda não emitida pode ser consultada novamente sem criar outra assinatura',async()=>{
    const fetch=montar({vazio:true}),r=await chamar({acao:'checkout_assinatura'})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u,o])=>String(u).includes('asaas.com')&&o.method==='POST')).toBe(false)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('/payments?subscription=sub_1'))).toBe(true)
  })
  it('obtém o QR de uma fatura existente na consulta alternativa do Asaas',async()=>{
    const fetch=montar({vazio:true,alternativa:true}),r=await chamar({acao:'checkout_assinatura'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({
      id:'pay_1',pix:{imagem:'imagem',codigo:'codigo-pix',expira_em:undefined},link_fatura:'https://www.asaas.com/i/fatura-existente',
    }))
    expect(fetch.mock.calls.filter(([u,o])=>String(u).includes('asaas.com')&&o.method!=='GET')).toHaveLength(0)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('pay_outra'))).toBe(false)
  })
  it('retoma no checkout a assinatura do erro 500 e carrega o QR da fatura registrada',async()=>{
    const fetch=montar({emRevisao:true,vazio:true,registrada:'mesma'}),r=await chamar({acao:'checkout_assinatura'})
    const vinculo=fetch.mock.calls.find(([u,o])=>u.includes('/assinaturas?')&&o.method==='PATCH')
    expect(new URL(vinculo![0]).searchParams.get('erro')).toBe('eq.asaas_assinatura_incerta:sandbox:500')
    expect(JSON.parse(String(vinculo![1].body))).toEqual({gateway_assinatura_id:'sub_1',erro:null})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({id:'pay_1',pago:false,pix:expect.objectContaining({codigo:'codigo-pix'})}))
    expect(fetch.mock.calls.filter(([u,o])=>u.includes('asaas.com')&&o.method!=='GET')).toHaveLength(0)
  })
  it('valida a assinatura na resposta direta antes de usar a fatura registrada',async()=>{
    const fetch=montar({vazio:true,registrada:'outra'}),r=await chamar({acao:'checkout_assinatura'})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>u.endsWith('/payments/pay_1'))).toBe(true)
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode')||u.includes('processar_pagamento_asaas'))).toBe(false)
  })
  it('recupera tentativa antiga só após consultar fatura ainda pendente no Asaas',async()=>{
    const fetch=montar(),r=await chamar({acao:'checkout_assinatura'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({pago:false}))
    const gateway=fetch.mock.calls.findIndex(([u])=>String(u).includes('/subscriptions/sub_1/payments'))
    const liberar=fetch.mock.calls.findIndex(([u,o])=>String(u).includes('pagamento_iniciado_em=lt.')&&o.method==='PATCH')
    expect(liberar).toBeGreaterThan(gateway)
    expect(String(fetch.mock.calls[liberar][0])).toContain('gateway_pagamento_id=eq.pay_1')
  })
})

describe('Pix, condições do cartão e do pedido são independentes',()=>{
  it('aguarda a primeira fatura sem enviar novo POST ao Asaas nem liberar acesso',async()=>{
    const fetch=montar({vazio:true}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'pix'})
    expect(r.json).toHaveBeenCalledWith({aguardando_fatura:true,etapa_checkout:'aguardando_fatura',pago:false,pix:null,cartao_disponivel:false})
    expect(fetch.mock.calls.some(([u,o])=>u.includes('asaas.com')&&o.method!=='GET')).toBe(false)
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode')||u.includes('processar_pagamento_asaas'))).toBe(false)
  })
  it('reconcilia por referência e pagador se os dois índices de assinatura não devolverem a cobrança',async()=>{
    const fetch=montar({vazio:true,porReferencia:'certa'}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'pix'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({id:'pay_1',pix:expect.objectContaining({codigo:'codigo-pix'})}))
    expect(fetch.mock.calls.filter(([u,o])=>u.includes('asaas.com')&&o.method!=='GET')).toHaveLength(0)
  })
  it('não sincroniza referência de pedido diferente, mesmo quando a assinatura remota coincide',async()=>{
    const fetch=montar({refPagamentoOutro:true,forma:'PIX'}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'pix'})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode')||u.includes('processar_pagamento_asaas'))).toBe(false)
  })
  it('continua aguardando quando a busca alternativa devolve outro pedido',async()=>{
    const fetch=montar({vazio:true,porReferencia:'outra'}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'pix'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({aguardando_fatura:true,pago:false}))
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode')||u.includes('processar_pagamento_asaas'))).toBe(false)
  })
  it('solicita apenas o QR da fatura mais antiga do mesmo pagador quando Pix foi escolhido',async()=>{
    const fetch=montar({forma:'UNDEFINED',duas:true}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'pix'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({id:'pay_1',pago:false,pix:expect.objectContaining({codigo:'codigo-pix'})}))
    const getCodigos=fetch.mock.calls.map(([u])=>u).filter(u=>/pixQrCode|identificationField/.test(u))
    expect(getCodigos).toEqual([expect.stringMatching(/pay_1\/pixQrCode$/)])
  })
  it.each(['cartao','status'])('não consulta QR nem boleto no modo %s',async(modo)=>{
    const fetch=montar({forma:'UNDEFINED'}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({pago:false,pix:null,cartao_disponivel:true,valor_centavos:19700}))
    expect(fetch.mock.calls.some(([u])=>/pixQrCode|identificationField|payWithCreditCard/.test(u))).toBe(false)
  })
  it('nega um pedido de outra empresa antes de chamar o Asaas',async()=>{
    const fetch=montar(),r=await chamar({acao:'checkout_assinatura',org:fatura,modo:'pix'})
    expect(r.status).toHaveBeenCalledWith(404)
    expect(fetch.mock.calls.some(([u])=>u.includes('asaas.com'))).toBe(false)
  })
  it('não exibe Pix nem sincroniza fatura do pagador diferente',async()=>{
    const fetch=montar({pagadorDaFaturaOutro:true}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'pix'})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode')||u.includes('processar_pagamento_asaas'))).toBe(false)
  })
  it('não envia o cartão quando a fatura mudou desde a confirmação do valor',async()=>{
    const fetch=montar(),r=await chamar({acao:'pagar_cartao',org:a.org_id,modo:'cartao',fatura_gateway:'pay_outra',valor_centavos:19700,cartao:cartao(),titular})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>u.includes('payWithCreditCard'))).toBe(false)
  })
  it('rejeita alteração de valor mesmo quando o ID da fatura não muda',async()=>{
    const fetch=montar(),r=await chamar({acao:'pagar_cartao',org:a.org_id,modo:'cartao',fatura_gateway:'pay_1',valor_centavos:19600,cartao:cartao(),titular})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>u.includes('payWithCreditCard'))).toBe(false)
  })
  it('confirma a primeira fatura paga, mesmo se a próxima recorrência já existir',async()=>{
    const fetch=montar({forma:'PIX',duas:true,status:'CONFIRMED'}),r=await chamar({acao:'checkout_assinatura',org:a.org_id,modo:'status'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({id:'pay_1',pago:true}))
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode')||u.includes('payWithCreditCard'))).toBe(false)
  })
  it('confirma o cartão apenas para a fatura informada, sem buscar QR',async()=>{
    const fetch=montar(),r=await chamar({acao:'pagar_cartao',org:a.org_id,modo:'cartao',fatura_gateway:'pay_1',valor_centavos:19700,cartao:cartao(),titular})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({id:'pay_1',pago:true,pix:null}))
    expect(fetch.mock.calls.filter(([u])=>u.includes('payWithCreditCard'))).toHaveLength(1)
    expect(fetch.mock.calls.some(([u])=>u.includes('pixQrCode'))).toBe(false)
  })
})

describe('dados do pagador no checkout',()=>{
  it('consulta apenas os campos de cobrança para a organização autorizada',async()=>{
    const fetch=montar(),r=await chamar({acao:'dados_cobranca_assinatura'})
    expect(r.json).toHaveBeenCalledWith({nome:cliente.name,email:cliente.email,documento:cliente.cpfCnpj,telefone:cliente.mobilePhone})
    expect(fetch.mock.calls.filter(([u,o])=>u.includes('asaas.com')&&o.method!=='GET')).toHaveLength(0)
  })
  it('corrige o pagador no mesmo cadastro e não cria cobrança, assinatura ou login',async()=>{
    const fetch=montar(),r=await chamar({acao:'dados_cobranca_assinatura',dados:novoPagador})
    expect(r.json).toHaveBeenCalledWith({...novoPagador,documento:'11222333000181',telefone:'11977778888'})
    const mutacoes=fetch.mock.calls.filter(([u,o])=>u.includes('asaas.com')&&o.method!=='GET')
    expect(mutacoes).toHaveLength(1)
    expect(mutacoes[0]).toEqual([expect.stringMatching(/\/customers\/cus_1$/),expect.objectContaining({method:'PUT'})])
    expect(JSON.parse(String(mutacoes[0][1].body))).toEqual({name:novoPagador.nome,email:novoPagador.email,cpfCnpj:'11222333000181',mobilePhone:'11977778888'})
  })
  it.each([
    [{permissao:false},403],
    [{clienteOutro:true},409],
    [{status:'CONFIRMED'},409],
    [{reserva:true},409],
  ])('não altera dados quando o pedido não está apto (%j)',async(op,status)=>{
    const fetch=montar(op),r=await chamar({acao:'dados_cobranca_assinatura',dados:novoPagador})
    expect(r.status).toHaveBeenCalledWith(status)
    expect(fetch.mock.calls.some(([u,o])=>u.includes('asaas.com')&&o.method==='PUT')).toBe(false)
  })
})

describe('cartão sem duplicação nem vazamento',()=>{
  it('só uma sessão consegue reservar a fatura antes de pagar',async()=>{
    const fetch=montar({bloqueado:true}),r=await chamar({acao:'pagar_cartao',cartao:cartao(),titular})
    expect(r.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('payWithCreditCard'))).toBe(false)
  })
  it('cartão só é enviado ao Asaas e token nunca sai na resposta do checkout',async()=>{
    const fetch=montar(),r=await chamar({acao:'pagar_cartao',cartao:cartao(),titular})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({pago:true,valor_centavos:19700}))
    expect(JSON.stringify(r.json.mock.calls)).not.toMatch(/token-privado|5162306219378829|318/)
    const requisicao=fetch.mock.calls.find(([u])=>String(u).includes('payWithCreditCard'))!
    expect(JSON.parse(String(requisicao[1].body))).toMatchObject({remoteIp:'203.0.113.10',creditCard:{number:'5162306219378829'}})
    expect(fetch.mock.calls.filter(([u,o])=>String(u).includes('supabase.co')&&String(o.body).includes('5162306219378829'))).toHaveLength(0)
    expect(fetch.mock.calls.some(([u])=>String(u).includes('/subscriptions/sub_1/creditCard'))).toBe(true)
  })
  it('recusa explícita permite corrigir o cartão e tentar novamente',async()=>{
    const fetch=montar({falha:400}),r=await chamar({acao:'pagar_cartao',cartao:cartao(),titular})
    expect(r.status).toHaveBeenCalledWith(400)
    expect(fetch.mock.calls.some(([u,o])=>String(u).includes('assinatura_faturas')&&String(o.body).includes('"pagamento_iniciado_em":null'))).toBe(true)
  })
  it('timeout conserva a reserva para impedir pagamento duplicado',async()=>{
    const fetch=montar({falha:'timeout'}),r=await chamar({acao:'pagar_cartao',cartao:cartao(),titular})
    expect(r.status).toHaveBeenCalledWith(502)
    expect(fetch.mock.calls.some(([u,o])=>String(u).includes('assinatura_faturas')&&String(o.body).includes('"pagamento_iniciado_em":null'))).toBe(false)
  })
})

describe('troca de plano sem ganhar o plano caro de graça',()=>{
  function montarTroca(atual:number,novo:{mensal:number}) {
    vi.stubEnv('SUPABASE_URL','https://teste.supabase.co');vi.stubEnv('SUPABASE_ANON_KEY','anon');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','service')
    vi.stubEnv('ASAAS_API_KEY','asaas-teste');vi.stubEnv('ASAAS_ENV','sandbox');vi.stubEnv('PAYMENTS_ENABLED_PROVIDERS','asaas');vi.stubEnv('VERCEL','1')
    const fetch=vi.fn(async (url:string)=>{
      const u=String(url)
      if(u.includes('/rpc/is_platform_admin'))return Response.json(false)
      if(u.includes('/rpc/pode_gerir_cobranca'))return Response.json(true)
      if(u.includes('/rest/v1/assinaturas?'))return Response.json([{...a,status:'ativa',plano_id:'essencial',ciclo:'mensal',valor_centavos:atual}])
      if(u.includes('/plataforma_gateways?'))return Response.json([])
      if(u.includes('/plataforma_planos?'))return Response.json([{id:'premium',nome:'Premium',ativo:true,mensal_centavos:novo.mensal,anual_centavos:novo.mensal*10}])
      if(u.includes('/organizations?'))return Response.json([{id:a.org_id}])
      if(u.includes('/subscriptions/sub_1'))return Response.json({id:'sub_1'})
      throw new Error('URL inesperada: '+u)
    })
    vi.stubGlobal('fetch',fetch)
    return fetch
  }
  it('upgrade não muda o plano da organização antes do pagamento',async()=>{
    const fetch=montarTroca(9700,{mensal:49700}),r=await chamar({acao:'trocar_plano',plano:'premium',ciclo:'mensal'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ok:true,apos_pagamento:true}))
    expect(fetch.mock.calls.some(([u])=>String(u).includes('/rest/v1/organizations?'))).toBe(false)
  })
  it('troca para plano mais barato vale na hora',async()=>{
    const fetch=montarTroca(49700,{mensal:9700}),r=await chamar({acao:'trocar_plano',plano:'premium',ciclo:'mensal'})
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ok:true,apos_pagamento:false}))
    expect(fetch.mock.calls.some(([u,o])=>String(u).includes('/rest/v1/organizations?')&&o?.method==='PATCH')).toBe(true)
  })
})
