import { afterEach, describe, expect, it, vi } from 'vitest'
import handler from '../api/pagamentos.js'
import { cifrar } from '../server/asaas.js'
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()})
function res() {return {setHeader:vi.fn(),status:vi.fn().mockReturnThis(),json:vi.fn()}}
function ambiente(){vi.stubEnv('SUPABASE_URL','https://teste.supabase.co');vi.stubEnv('SUPABASE_ANON_KEY','publica');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','privada');vi.stubEnv('BILLING_PUBLIC_URL','https://exemplo.com');vi.stubEnv('PAYMENTS_ENABLED_PROVIDERS','stripe');vi.stubEnv('STRIPE_SECRET_KEY','segredo')}
describe('API de pagamentos',()=>{
  it('exige autenticação antes de acessar o banco',async()=>{
    ambiente();const fetch=vi.fn();vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{},body:{}},r)
    expect(r.status).toHaveBeenCalledWith(401);expect(fetch).not.toHaveBeenCalled()
  })
  it('bloqueia conta comum antes de consultar credenciais ou criar checkout',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValue(Response.json(false));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{authorization:'Bearer usuario'},body:{acao:'checkout'}},r)
    expect(r.status).toHaveBeenCalledWith(403);expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('não repete criação se outra sessão já reservou a cobrança',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([{id:'11111111-1111-1111-1111-111111111111',gateway:'stripe',status:'rascunho',vencimento:'2099-01-01'}])).mockResolvedValueOnce(Response.json([]));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{authorization:'Bearer master'},body:{acao:'checkout',id:'11111111-1111-1111-1111-111111111111'}},r)
    expect(r.status).toHaveBeenCalledWith(409);expect(fetch).toHaveBeenCalledTimes(4)
    expect(fetch.mock.calls.every(([url])=>!url.includes('api.stripe.com'))).toBe(true)
  })
  it('cliente comum não chega às ações exclusivas do master (chave do Asaas)',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValue(Response.json(false));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{authorization:'Bearer usuario'},body:{acao:'asaas_salvar',api_key:'x'.repeat(40)}},r)
    expect(r.status).toHaveBeenCalledWith(403);expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('master salva a chave do Asaas cifrada, nunca em texto puro',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json([{id:'asaas'}])).mockResolvedValueOnce(Response.json([{id:'asaas'}]));vi.stubGlobal('fetch',fetch);const r=res()
    const chave='$aact_'+'a'.repeat(60)
    await handler({method:'POST',headers:{authorization:'Bearer master'},body:{acao:'asaas_salvar',api_key:chave,ativo:true}},r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ok:true}))
    const corpo=fetch.mock.calls[2][1].body
    expect(corpo).not.toContain(chave);expect(JSON.parse(corpo).api_key_cifrada).toMatch(/^v1:/);expect(JSON.parse(corpo).api_key_sandbox_cifrada).toBe(JSON.parse(corpo).api_key_cifrada)
  })
  const pedido = '11111111-1111-1111-1111-111111111111'
  const chaveCifrada = (chave: string) => cifrar(chave, {SUPABASE_SERVICE_ROLE_KEY:'privada'})
  const configAsaas = () => ({ id:'asaas', ativo:true, ambiente:'sandbox', api_key_sandbox_cifrada:chaveCifrada('teste'), api_key_production_cifrada:chaveCifrada('real') })
  const conferirReq = {method:'POST',headers:{authorization:'Bearer master'},body:{acao:'asaas_conferir_pedido',id:pedido}}

  it('não permite consultar referência Asaas para conta comum',async()=>{
    ambiente()
    const fetch=vi.fn().mockResolvedValue(Response.json(false));vi.stubGlobal('fetch',fetch);const r=res()
    await handler(conferirReq,r)
    expect(r.status).toHaveBeenCalledWith(403);expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('confere na conta de origem, sem criar cobrança nem mostrar dados da conta',async()=>{
    ambiente()
    const fetch=vi.fn(async(u:string,o?:RequestInit)=>{
      if(u.includes('is_platform_admin'))return Response.json(true)
      if(u.includes('/assinaturas?'))return Response.json([{id:pedido,erro:'asaas_assinatura_incerta:production:500',valor_centavos:39700}])
      if(u.includes('/plataforma_gateways?'))return Response.json([configAsaas()])
      const url=new URL(u)
      expect(url.origin).toBe('https://api.asaas.com')
      expect(url.pathname).toBe('/v3/subscriptions')
      expect(url.searchParams.get('externalReference')).toBe(pedido)
      expect(o?.method).toBe('GET')
      expect((o?.headers as Record<string,string>).access_token).toBe('real')
      return Response.json({data:[{id:'sub_privada',externalReference:pedido,status:'ACTIVE',customer:'cus_privado'}],hasMore:false})
    })
    vi.stubGlobal('fetch',fetch);const r=res()
    await handler(conferirReq,r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ambiente:'production',estados:['ACTIVE'],resultado_parcial:false}))
    const saida=JSON.stringify(r.json.mock.calls)
    expect(saida).not.toContain('sub_privada');expect(saida).not.toContain('cus_privado')
    expect(fetch.mock.calls.filter(([u])=>u.includes('asaas.com'))).toHaveLength(1)
    expect(fetch.mock.calls.some(([,o])=>o?.method==='PATCH'||o?.method==='DELETE')).toBe(false)
  })

  it('não adivinha ambiente para registro antigo sem indicação',async()=>{
    ambiente()
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json([{id:pedido,erro:'Asaas respondeu 500'}]))
    vi.stubGlobal('fetch',fetch);const r=res()
    await handler(conferirReq,r)
    expect(r.status).toHaveBeenCalledWith(404);expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('mostra se a assinatura vinculada tem faturas, com consultas apenas de leitura',async()=>{
    ambiente()
    const fetch=vi.fn(async(u:string,o?:RequestInit)=>{
      if(u.includes('is_platform_admin'))return Response.json(true)
      if(u.includes('/assinaturas?'))return Response.json([{id:pedido,gateway:'asaas',gateway_assinatura_id:'sub_pago',gateway_cliente_id:'cus_privado'}])
      if(u.includes('/plataforma_gateways?'))return Response.json([configAsaas()])
      expect(o?.method).toBe('GET')
      const path=new URL(u).pathname
      if(path==='/v3/subscriptions/sub_pago') return Response.json({id:'sub_pago',externalReference:pedido,customer:'cus_privado',status:'ACTIVE'})
      if(path==='/v3/subscriptions/sub_pago/payments') return Response.json({data:[],hasMore:false})
      if(path==='/v3/payments') return Response.json({data:[{id:'pay_privada',subscription:'sub_pago',customer:'cus_privado',status:'PENDING',invoiceUrl:'https://www.asaas.com/i/teste'}],hasMore:false})
      throw new Error('Consulta inesperada')
    })
    vi.stubGlobal('fetch',fetch);const r=res()
    await handler(conferirReq,r)
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ambiente:'sandbox',estados:['ACTIVE'],faturas:{total:1,abertas:1,pagas:0},etapa_checkout:'cobranca_disponivel',resultado_parcial:false}))
    expect(JSON.stringify(r.json.mock.calls)).not.toMatch(/cus_privado|pay_privada|asaas.com\/i/)
    expect(fetch.mock.calls.some(([,o])=>o?.method==='PATCH'||o?.method==='DELETE')).toBe(false)
  })

  it('troca de ambiente preserva pedidos do Asaas ainda em revisão',async()=>{
    ambiente()
    const fetch=vi.fn(async(u:string,o?:RequestInit)=>{
      if(u.includes('is_platform_admin'))return Response.json(true)
      if(u.includes('/plataforma_gateways?'))return Response.json([configAsaas()])
      if(u.includes('/assinaturas?') && o?.method==='PATCH'){
        expect(new URL(u).searchParams.get('or')).toBe('(erro.is.null,erro.not.like.asaas_assinatura_incerta:*)')
        return Response.json([])
      }
      throw new Error('Rota inesperada')
    })
    vi.stubGlobal('fetch',fetch);const r=res()
    await handler({...conferirReq,body:{acao:'asaas_salvar',ambiente:'production'}},r)
    expect(r.json).toHaveBeenCalledWith({ok:true,ambiente:'production',pedidos_cancelados:0})
    expect(fetch.mock.calls.some(([u])=>u.includes('asaas.com'))).toBe(false)
  })

  it('cliente só assina com o Asaas ativado pela plataforma',async()=>{
    ambiente();const fetch=vi.fn().mockResolvedValueOnce(Response.json(false)).mockResolvedValueOnce(Response.json([{id:'asaas',ativo:false}]));vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{authorization:'Bearer usuario'},body:{acao:'assinar',org:'11111111-1111-1111-1111-111111111111',plano:'essencial',ciclo:'mensal',documento:'12345678909'}},r)
    expect(r.status).toHaveBeenCalledWith(503);expect(fetch.mock.calls.every(([url])=>!String(url).includes('asaas.com'))).toBe(true)
  })
  it('cupom recusado pelo banco ({erro}) vira 400 e não resgata nada',async()=>{
    ambiente();const fetch=vi.fn(async(url:string)=>{
      const u=String(url)
      if(u.includes('/rpc/is_platform_admin'))return Response.json(false)
      if(u.includes('/rpc/resgatar_cupom_dias'))return Response.json({erro:'Muitas tentativas de cupom. Aguarde uma hora e tente de novo.'})
      throw new Error('URL inesperada: '+u)
    });vi.stubGlobal('fetch',fetch);const r=res()
    await handler({method:'POST',headers:{authorization:'Bearer usuario'},body:{acao:'resgatar_cupom',org:'11111111-1111-1111-1111-111111111111',codigo:'CHUTE'}},r)
    expect(r.status).toHaveBeenCalledWith(400);expect(r.json).toHaveBeenCalledWith({error:expect.stringMatching(/Muitas tentativas/)})
    expect(fetch.mock.calls.some(([u])=>String(u).includes('/organizations?'))).toBe(false)
  })
})
