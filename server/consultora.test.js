import { describe,it,expect,vi } from 'vitest'
import { createHash } from 'node:crypto'
import { conversarIA } from './iaCliente.js'
import { atender, extrair, identificar } from '../scripts/consultora-docker.mjs'
import { eventoConsultora, contextoPermitido, administrarConsultora, responderConsultora } from './consultora.js'

const grupo='120363123456789@g.us'
const chave='a'.repeat(64)
const membro='5511999990001', dono='5511999990002'
const a={grupo,org_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',instancia:'licitaforce',numeros:[membro,dono],dono,radar:true,documentos:true,processos:true,rotina:true}
const pessoas=[{id:'123@lid',phoneNumber:membro+'@s.whatsapp.net'},{id:'456@lid',phoneNumber:dono+'@s.whatsapp.net'}]
const evento={instance:'licitaforce',event:'messages.upsert',data:{key:{remoteJid:grupo,id:'EXEMPLO1',participant:'123@lid',fromMe:false},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:'IA, quais são os prazos?'}}}
const entrada=extrair(evento)
const b={tipo:'pergunta',instancia:'licitaforce',grupo,evento:'EXEMPLO1',pergunta:'Quais os prazos?',autor:membro}
function deps() {
  const chamar=vi.fn(async (path,op)=>{
    if(path.includes('consultora_ponte')) return [{assinatura:createHash('sha256').update(chave).digest('hex')}]
    if(path.endsWith('consultora_acesso')) return a
    if(path.endsWith('consultora_reservar')) return true
    if(path.endsWith('consultora_contexto')) return {empresa:'Empresa B',rotina:{},prazos:[{titulo:'Renovar CND',data_hora:'2026-12-20T15:00:00Z'}]}
    if(path.includes('whatsapp_grupos')) return [{grupo_jid:grupo}]
    if(!op) return []
  })
  return {chamar,chave,obterChave:vi.fn(async()=>({})),conversar:vi.fn(async()=>({texto:'Renovar CND'}))}
}

describe('Consultora do LicitaForce',()=>{
  it('limita o raciocínio só na consultora com Gemini 3.6 Flash', async()=>{
    const configs=[]
    const fetcher=async (_url, op)=>{
      configs.push(JSON.parse(op.body).generationConfig)
      return Response.json({candidates:[{content:{parts:[{text:'Conferir prazos'}]}}]})
    }
    const ia={provedor:'google',modelo:'gemini-3.6-flash',chave:'teste'}
    const params={pergunta:'Rotina?',contexto:{},historico:[],fetcher}
    expect(await responderConsultora({...params,ia})).toEqual({texto:'Conferir prazos',ia:true})
    await conversarIA({...ia,fetcher,sistema:'Teste',mensagens:[{papel:'usuario',texto:'Olá'}]})
    await responderConsultora({...params,ia:{...ia,modelo:'gemini-flash-latest'}})
    expect(configs.map(c=>c.thinkingConfig)).toEqual([{thinkingLevel:'MINIMAL'},undefined,undefined])
  })
  it('somente chamadas intencionais e recentes de grupos passam pelo Docker',()=>{
    expect(entrada.pergunta).toBe('quais são os prazos?')
    for(const texto of ['Bom dia','🤖 *LicitaForce*\nIA, teste','A IA, teste','Iara, oi']) expect(extrair({...evento,data:{...evento.data,message:{conversation:texto}}})).toBeNull()
    expect(extrair({...evento,data:{...evento.data,key:{...evento.data.key,remoteJid:membro+'@s.whatsapp.net'}}})).toBeNull()
    expect(extrair(evento,Date.now()+400000)).toBeNull()
    expect(extrair({...evento,instance:'outra'})).toBeNull()
  })
  it('resolve LID e bloqueia o grupo se houver participante não cadastrado',()=>{
    expect(identificar(entrada,pessoas,a)).toBe(membro)
    expect(identificar(entrada,[...pessoas,{id:'789@lid'}],a)).toBeNull()
    expect(identificar({...entrada,remetente:'789@lid'},pessoas,a)).toBeFalsy()
    expect(identificar({...entrada,proprio:true},pessoas,a)).toBe(dono)
  })
  it('bloqueia uma ponte desconhecida antes de acessar dados',async()=>{
    const d=deps()
    expect((await eventoConsultora(b,{...d,chave:'b'.repeat(64)})).status).toBe(403)
    expect(d.obterChave).not.toHaveBeenCalled()
  })
  it('não transmite a pergunta se o grupo não tiver liberação',async()=>{
    const canal=vi.fn(async()=>({ignorar:true}))
    await atender(entrada,canal)
    expect(canal).toHaveBeenCalledTimes(1)
    expect(canal).toHaveBeenCalledWith({tipo:'acesso',grupo})
  })
  it('entrega exclusivamente ao grupo de origem e confirma a resposta',async()=>{
    const d=deps(), enviar=vi.fn(), verificar=vi.fn(async()=>pessoas)
    await atender(entrada,async payload=>(await eventoConsultora({...payload,instancia:a.instancia},d)).json,verificar,enviar)
    expect(verificar).toHaveBeenCalledTimes(2)
    expect(enviar).toHaveBeenCalledTimes(1)
    expect(enviar).toHaveBeenCalledWith('message/sendText/licitaforce',{number:grupo,text:'🤖 *LicitaForce*\nRenovar CND'})
    expect(d.obterChave).toHaveBeenCalledWith(a.org_id)
    expect(d.chamar.mock.calls.at(-1)[1].body).toContain('enviada')
  })
  it('uma revogação antes da entrega impede o envio',async()=>{
    const d=deps(),enviar=vi.fn()
    await atender(entrada,async payload=>(await eventoConsultora({...payload,instancia:a.instancia},d)).json,
      vi.fn().mockResolvedValueOnce(pessoas).mockResolvedValueOnce([...pessoas,{id:'00000@s.whatsapp.net'}]),enviar)
    expect(enviar).not.toHaveBeenCalled()
  })
  it('respeita os assuntos desligados e não envia o histórico à IA nesse caso',()=>{
    const dados=contextoPermitido({radar:['edital'],exigencias:['declaração'],documentos:['CND'],ultimo_aviso:'segredo'}, {...a,documentos:false})
    expect(dados.radar).toEqual(['edital'])
    expect(dados.documentos).toBeUndefined()
    expect(dados.exigencias).toBeUndefined()
    expect(dados.ultimo_aviso).toBeUndefined()
  })
  it('usa os dados disponíveis quando a IA falha',async()=>{
    const r=await responderConsultora({pergunta:'certidões',ia:{},contexto:{documentos:[{nome:'CNDT',validade:'2027-02-02'}]},conversar:vi.fn().mockRejectedValue(Error())})
    expect(r).toEqual({texto:'CNDT · validade 02/02/2027',ia:false})
  })
  it('encaminha atendimento humano sem chamar o modelo',async()=>{
    const d=deps()
    expect((await eventoConsultora({...b,pergunta:'falar com atendente'},d)).json.texto).toContain('pausadas')
    expect(d.conversar).not.toHaveBeenCalled()
    expect(d.chamar.mock.calls.at(-1)[1].body).toContain('"humano":true')
  })
  it('não troca o grupo por meio do formulário de outra empresa',async()=>{
    expect((await administrarConsultora({org:a.org_id,grupo:'12345678910@g.us'},deps())).status).toBe(403)
  })
})
