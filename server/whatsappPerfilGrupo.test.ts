import { afterEach, describe, expect, it, vi } from 'vitest'
import { criarHandler } from './push.js'
import { cifrar } from './asaas.js'
import { resolverPreferenciasConteudoWhatsapp } from './whatsappConteudoPlano.js'

const org='12345678-1234-1234-1234-123456789abc'
const jid='12036312345678901@g.us'
const fixture = (o:{master?:boolean;remoto?:number;grupo?:string;pausado?:boolean;confirmacao?:boolean;falhaEspelho?:boolean}={})=>{
  vi.stubEnv('SUPABASE_URL','https://sb.fixture')
  vi.stubEnv('SUPABASE_ANON_KEY','anon-fixture')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','servico-fixture')
  vi.stubEnv('CREDENCIAIS_CHAVE','cifra-fixture')
  const provider:string[]=[]
  const patch:string[]=[]
  const payload:unknown[]=[]
  const fetcher=vi.fn(async(input:string,init?:{method?:string;body?:string})=>{
    const u=new URL(input)
    const p=u.pathname
    if(u.hostname==='wa.fixture'){
      provider.push(p)
      expect(u.searchParams.get('groupJid')).toBe(jid)
      expect(p).toMatch(/^\/group\/(findGroupInfos|updateGroupSubject|updateGroupDescription|updateGroupPicture)\/instancia$/)
      if(p.includes('findGroupInfos'))return Response.json({id:jid,subject:'Grupo A',desc:'Descrição A',pictureUrl:'https://privado.invalid/temp',participants:['não pode voltar']})
      expect(init?.method).toBe('POST')
      payload.push(JSON.parse(init?.body??''))
      return Response.json(o.remoto?{error:'chave interna do provedor'}:{update:o.confirmacao===false?'pendente':'success'},{status:o.remoto??201})
    }
    expect(u.hostname).toBe('sb.fixture')
    if(p==='/auth/v1/user')return Response.json({id:'usuario-fixture'})
    if(p==='/rest/v1/rpc/is_platform_admin')return Response.json(o.master!==false)
    if(p==='/rest/v1/whatsapp_config')return Response.json([{ativo:true,url:'https://wa.fixture',instancia:'instancia',chave_cifrada:cifrar('evo-fixture',process.env)}])
    if(p==='/rest/v1/organizations')return Response.json([{id:org,suspensa:false}])
    if(p==='/rest/v1/whatsapp_grupos'&&init?.method==='PATCH'){
      patch.push(input)
      expect(u.searchParams.get('org_id')).toBe('eq.'+org)
      expect(u.searchParams.get('grupo_jid')).toBe('eq.'+jid)
      expect(u.searchParams.get('status')).toBe('eq.criado')
      return Response.json(o.falhaEspelho?[]:[{org_id:org,grupo_jid:jid,...JSON.parse(init?.body??'')}])
    }
    if(p==='/rest/v1/whatsapp_grupos')return Response.json([{org_id:org,grupo_jid:o.grupo??jid,status:o.pausado?'pausado':'criado',nome:'Grupo A'}])
    throw new Error('Rota inesperada na fixture')
  })
  const handler=criarHandler({fetcher})
  const acao=async(variacao:Record<string,unknown>)=>{
    const status=vi.fn().mockReturnThis(),json=vi.fn()
    await handler({method:'POST',headers:{authorization:'Bearer sessao-fixture'},body:
      {acao:'wpp_perfil_grupo',org,grupoEsperado:jid,operacao:'consultar',...variacao}}, {status,json,setHeader:vi.fn()})
    return {http:status.mock.calls[0][0],dados:json.mock.calls[0][0]}
  }
  return {acao,provider,patch,payload}
}
afterEach(()=>vi.unstubAllEnvs())
describe('Master edita o perfil do grupo existente',()=>{
  it('carrega apenas metadados do grupo selecionado, sem vazar participantes nem URL da foto',async()=>{
    const f=fixture()
    expect(await f.acao({})).toEqual({http:200,dados:{ok:true,perfil:{nome:'Grupo A',descricao:'Descrição A',temLogo:true}}})
    expect(f.provider).toEqual(['/group/findGroupInfos/instancia'])
    expect(f.patch).toEqual([])
  })
  it('aplica sucessos ao mesmo grupo e só espelha o nome; não envia mensagens',async()=>{
    const f=fixture()
    expect(await f.acao({operacao:'editar',campo:'nome',valor:'Grupo B'})).toMatchObject({http:200,dados:{espelho:true,whatsapp:'confirmado'}})
    expect(await f.acao({operacao:'editar',campo:'descricao',valor:''})).toMatchObject({http:200,dados:{campo:'descricao',whatsapp:'confirmado'}})
    const logo='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII='
    expect(await f.acao({operacao:'editar',campo:'logo',valor:logo})).toMatchObject({http:200,dados:{campo:'logo',whatsapp:'confirmado'}})
    expect(f.payload).toEqual([{subject:'Grupo B'},{description:''},{image:logo}])
    expect(f.patch).toHaveLength(1)
  })
  it('não aceita cliente não Master, troca de vínculo, grupo pausado ou logo por URL',async()=>{
    const nega=fixture({master:false})
    expect((await nega.acao({})).http).toBe(403)
    expect(nega.provider).toEqual([])
    const troca=fixture({grupo:'12036312345678902@g.us'})
    expect((await troca.acao({operacao:'editar',campo:'nome',valor:'Grupo B'})).http).toBe(409)
    expect(troca.provider).toEqual([])
    const pausa=fixture({pausado:true})
    expect((await pausa.acao({operacao:'editar',campo:'nome',valor:'Grupo B'})).http).toBe(409)
    expect(pausa.provider).toEqual([])
    const seguro=fixture()
    expect((await seguro.acao({operacao:'editar',campo:'logo',valor:'https://nao-permitido.invalid/logo.png'})).http).toBe(400)
    expect(seguro.provider).toEqual([])
  })
  it('não confunde recusa, confirmação incompleta e falha do espelho com sucesso total',async()=>{
    const negado=fixture({remoto:403})
    expect(await negado.acao({operacao:'editar',campo:'nome',valor:'Grupo B'})).toMatchObject({http:403})
    expect(negado.patch).toEqual([])
    const incompleta=fixture({confirmacao:false})
    expect(await incompleta.acao({operacao:'editar',campo:'nome',valor:'Grupo B'})).toMatchObject({http:502})
    expect(incompleta.patch).toEqual([])
    const parcial=fixture({falhaEspelho:true})
    expect(await parcial.acao({operacao:'editar',campo:'nome',valor:'Grupo B'})).toMatchObject({http:200,dados:{whatsapp:'confirmado',espelho:false}})
  })
})

it('preferência do grupo só restringe políticas confirmadas; herda, desliga e impede escopo errado',()=>{
  const ctx={org,grupo:jid,plano:'essencial',politica:{org,grupo:jid,plano:'essencial',confirmada:true,
    padraoPlano:['radar','dicas'],autorizado:['radar','prazos']}}
  expect(resolverPreferenciasConteudoWhatsapp(ctx)).toEqual({estado:'padrao_local',categorias:['radar']})
  const ajuste={org,grupo:jid,plano:'essencial',categorias:[]}
  expect(resolverPreferenciasConteudoWhatsapp({...ctx,ajuste})).toEqual({estado:'personalizado_local',categorias:[]})
  expect(resolverPreferenciasConteudoWhatsapp({...ctx,ajuste:{...ajuste,categorias:['private','disputas','prazos']}}))
    .toEqual({estado:'personalizado_local',categorias:['prazos']})
  expect(resolverPreferenciasConteudoWhatsapp({...ctx,ajuste:{...ajuste,plano:'trial'}})).toEqual({estado:'indisponivel',categorias:[]})
})
