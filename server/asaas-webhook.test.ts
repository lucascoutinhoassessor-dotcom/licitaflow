import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from '../api/asaas-webhook.js'
import { cifrar } from './asaas.js'
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()})
function res() {return {setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}}
function ambiente(){vi.stubEnv('SUPABASE_URL','https://teste.supabase.co');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','privada')}
const linha=()=>[{webhook_token_cifrado:cifrar('token-certo-1234567890',{SUPABASE_SERVICE_ROLE_KEY:'privada'})}]
describe('webhook do Asaas',()=>{
  it('créditos extras usam o processador específico e identificam produção pelo token',async()=>{
    ambiente()
    const fetch=vi.fn().mockResolvedValueOnce(Response.json([{...linha()[0],ambiente:'production'}])).mockResolvedValueOnce(Response.json([{id:'evt_credito'}])).mockResolvedValueOnce(Response.json('créditos liberados')).mockResolvedValueOnce(new Response(null,{status:204}))
    vi.stubGlobal('fetch',fetch);const r=res()
    const payment={id:'pay_credito',externalReference:'ia:11111111-1111-1111-1111-111111111111',value:15,status:'CONFIRMED',paymentLink:'plink_1'}
    await handler({method:'POST',headers:{'asaas-access-token':'token-certo-1234567890'},body:{id:'evt_credito',event:'PAYMENT_CONFIRMED',payment}},r)
    expect(String(fetch.mock.calls[2][0])).toContain('/rpc/processar_creditos_ia_pagamento')
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({p_producao:true,p_pagamento:payment})
    expect(r.json).toHaveBeenCalledWith({recebido:true,resultado:'créditos liberados'})
  })
  it('rejeita token errado sem gravar nada',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValueOnce(Response.json(linha()));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{'asaas-access-token':'errado'},body:{id:'evt_1',event:'PAYMENT_RECEIVED',payment:{id:'pay_1'}}},r)
    expect(r.status).toHaveBeenCalledWith(401);expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('evento repetido não é processado de novo',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValueOnce(Response.json(linha())).mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json(null));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{'asaas-access-token':'token-certo-1234567890'},body:{id:'evt_1',event:'PAYMENT_RECEIVED',payment:{id:'pay_1'}}},r)
    expect(r.json).toHaveBeenCalledWith({recebido:true,duplicado:true});expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('pagamento novo vai para o processamento no banco',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValueOnce(Response.json(linha())).mockResolvedValueOnce(Response.json([{id:'evt_2'}])).mockResolvedValueOnce(Response.json('acesso liberado')).mockResolvedValueOnce(new Response(null,{status:204}));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{'asaas-access-token':'token-certo-1234567890'},body:{id:'evt_2',event:'PAYMENT_RECEIVED',payment:{id:'pay_2'}}},r)
    expect(String(fetch.mock.calls[2][0])).toContain('processar_pagamento_asaas')
    expect(r.json).toHaveBeenCalledWith({recebido:true,resultado:'acesso liberado'})
  })
})
