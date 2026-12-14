import { afterEach, expect, it, vi } from 'vitest'
import handler from '../api/pagamentos.js'
const org='11111111-1111-4111-a111-111111111111'
const id='22222222-2222-4222-a222-222222222222'
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()})
it.each([['pix','PIX',false],['cartao','CREDIT_CARD',false],['pix','PIX',true]])(
  'envia um único pedido nativo de %s e não autoriza pagamento antecipado (fatura em erro: %s)',async (escolha,forma,falha)=>{
    vi.stubEnv('SUPABASE_URL','https://teste.supabase.co')
    vi.stubEnv('SUPABASE_ANON_KEY','anon')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','service')
    vi.stubEnv('ASAAS_API_KEY','chave-simulada')
    vi.stubEnv('ASAAS_ENV','sandbox')
    vi.stubEnv('PAYMENTS_ENABLED_PROVIDERS','asaas')
    const a={id,org_id:org,forma,valor_centavos:39700,ciclo:'mensal',plano_id:'essencial',documento:'52998224725'}
    const fetch=vi.fn(async (u:string,o?:RequestInit)=>{
      if(u.includes('rpc/is_platform_admin')) return Response.json(false)
      if(u.includes('rpc/pode_gerir_cobranca')) return Response.json(true)
      if(u.includes('plataforma_gateways')) return Response.json([])
      if(u.includes('rpc/preparar_assinatura')){
        expect(JSON.parse(String(o?.body)).p_forma).toBe(forma)
        return Response.json(id)
      }
      if(u.includes('/assinaturas?')) return Response.json(o?.method==='PATCH'?[a]:[])
      if(u.includes('/assinatura_faturas?')) return Response.json([])
      if(u.includes('plataforma_planos')) return Response.json([{nome:'Essencial'}])
      if(u.includes('organizations')) return Response.json([{id:org,nome:'Empresa teste'}])
      if(u.includes('/auth/v1/user')) return Response.json({id:org,email:'teste@example.test'})
      if(u.endsWith('/customers')) return Response.json({id:'cus_1'})
      if(u.endsWith('/subscriptions')) {
        expect(JSON.parse(String(o?.body))).toEqual({customer:'cus_1',externalReference:id,billingType:forma,value:397,cycle:'MONTHLY',
          description:'LicitaForce · Plano Essencial (mensal)',nextDueDate:expect.stringMatching(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)})
        return Response.json({id:'sub_teste',customer:'cus_1',externalReference:id,billingType:forma,nextDueDate:'2026-12-14'})
      }
      if(u.includes('/payments')) return falha ? new Response('',{status:503}):Response.json({data:[],hasMore:false})
      throw new Error('URL inesperada: '+u)
    })
    vi.stubGlobal('fetch',fetch)
    const res={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}
    await handler({method:'POST',headers:{authorization:'Bearer usuario'},body:{acao:'assinar',org,plano:'essencial',ciclo:'mensal',emitir_por:escolha,documento:a.documento}},res)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({id,forma,etapa_checkout:falha?'consulta_pendente':'aguardando_fatura'}))
    expect(fetch.mock.calls.filter(([u,o])=>u.endsWith('/subscriptions')&&o?.method==='POST')).toHaveLength(1)
    expect(fetch.mock.calls.some(([u])=>u.includes('/payWithCreditCard')||u.includes('/pixQrCode')||u.includes('processar_pagamento_asaas'))).toBe(false)
    expect(fetch.mock.calls.findIndex(([u,o])=>u.includes('/assinaturas?')&&o?.method==='PATCH'&&String(o.body).includes('sub_teste')))
      .toBeLessThan(fetch.mock.calls.findIndex(([u])=>u.includes('/payments')))
  },
)

it.each(['nao_encontrada','outro_pagador','confirmada'])('sincronismo do Master: %s',async resultado=>{
  vi.stubEnv('SUPABASE_URL','https://teste.supabase.co')
  vi.stubEnv('SUPABASE_ANON_KEY','anon')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','service')
  vi.stubEnv('ASAAS_API_KEY','chave-simulada')
  vi.stubEnv('ASAAS_ENV','sandbox')
  vi.stubEnv('PAYMENTS_ENABLED_PROVIDERS','asaas')
  const a={id,org_id:org,gateway_assinatura_id:'sub_teste',gateway_cliente_id:'cus_1',status:'pendente'}
  const fetch=vi.fn(async (u:string,o?:RequestInit)=>{
    if(u.includes('rpc/is_platform_admin')) return Response.json(true)
    if(u.includes('plataforma_gateways')) return Response.json([])
    if(u.includes('/assinaturas?')) return Response.json([a])
    if(u.endsWith('/subscriptions/sub_teste')){
      if(resultado==='nao_encontrada') return new Response('',{status:404})
      return Response.json({id:'sub_teste',externalReference:id,customer:resultado==='outro_pagador'?'cus_2':'cus_1',status:'ACTIVE'})
    }
    if(u.endsWith('/subscriptions/sub_teste/payments?limit=100')) {
      return Response.json({hasMore:false,data:[{id:'pay_certa',subscription:'sub_teste',customer:'cus_1',status:'PENDING'}]})
    }
    if(u.includes('processar_pagamento_asaas')){
      expect(JSON.parse(String(o?.body)).p_pagamento.externalReference).toBe(id)
      return Response.json('fatura registrada')
    }
    throw new Error('URL inesperada: '+u)
  })
  vi.stubGlobal('fetch',fetch)
  const res={setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}
  await handler({method:'POST',headers:{authorization:'Bearer master'},body:{acao:'sincronizar',id}},res)
  if(resultado==='confirmada'){
    expect(res.json).toHaveBeenCalledWith({ok:true,faturas:1,encerrada:false,etapa_checkout:'cobranca_disponivel'})
    expect(fetch.mock.calls.filter(([u])=>u.includes('processar_pagamento_asaas'))).toHaveLength(1)
  }else{
    expect(res.status).toHaveBeenCalledWith(409)
    expect(fetch.mock.calls.some(([u])=>u.includes('processar_pagamento_asaas'))).toBe(false)
  }
  expect(fetch.mock.calls.some(([u])=>u.includes('encerrar_assinatura_gateway'))).toBe(false)
  expect(fetch.mock.calls.some(([u,o])=>u.includes('asaas.com')&&o?.method!=='GET')).toBe(false)
})
