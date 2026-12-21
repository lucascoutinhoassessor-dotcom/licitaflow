import {afterEach,describe,expect,it,vi} from 'vitest'
import {diaBrasilia} from './resumoEditais'
import {atrasoResumo,buscarResumoSeguro,chaveResumo,ErroResumo,incorporarResumo,intervaloResumo,modsResumo,podeRetentarResumo,portaisResumo} from './resumoEditaisResiliente'
const dia='2026-12-21', antiga='2026-12-21T12:00:00.000Z', agora=Date.parse('2026-12-21T12:05:00Z')
const hoje=(mais:Record<string,unknown>)=>({data:dia,consultadoEm:antiga,atualizadoEm:antiga,...mais})

describe('validade por indicador e por recorte',()=>{
  it('conserva apenas métricas válidas, preserva zero, e mantém o horário do cache parcial',()=>{
    const p=incorporarResumo(hoje({editais:4,itens:12,servicos:0,perfil:{data:dia,compativeis:0,limitado:false}}),dia,true,undefined,agora)
    const n=incorporarResumo(hoje({consultadoEm:new Date(agora).toISOString(),editais:5,itens:null,servicos:7,indisponiveis:['servicos'],perfilIndisponivel:true}),dia,true,p,agora)
    expect(n.indicadores.editais?.valor).toBe(5)
    expect(n.indicadores.itens).toEqual({valor:12,hora:antiga})
    expect(n.indicadores.servicos?.valor).toBe(0)
    expect(n.indicadores.perfil?.valor.compativeis).toBe(0)
    expect(n.indisponiveis).toEqual(expect.arrayContaining(['perfil','itens','servicos']))
  })
  it('mantém o horário próprio do perfil e nunca o substitui pela hora do agregado',()=>{
    const s=incorporarResumo(hoje({editais:4,perfil:{data:dia,compativeis:2,limitado:false,consultadoEm:'2026-12-21T11:58:00Z'}}),dia,true,undefined,agora)
    expect(s.indicadores.editais?.hora).toBe(antiga)
    expect(s.indicadores.perfil?.hora).toBe('2026-12-21T11:58:00.000Z')
    const t=incorporarResumo(hoje({consultadoEm:new Date(agora).toISOString(),editais:5,perfilIndisponivel:true}),dia,true,s,agora)
    expect(t.indicadores.perfil).toEqual(s.indicadores.perfil)
  })
  it('rejeita resposta totalmente inválida, data de outro dia, campos malformados e dados contraditórios',()=>{
    const p=incorporarResumo(hoje({editais:4}),dia,false,undefined,agora)
    expect(()=>incorporarResumo(hoje({editais:'10',itens:-1,ufs:[{uf:'RJ',n:'0'}]}),dia,false,p,agora)).toThrow(ErroResumo)
    expect(()=>incorporarResumo({data:'2026-12-20',editais:110},dia,false,p,agora)).toThrow(ErroResumo)
    const n=incorporarResumo({data:'2026-12-22',itens:1},'2026-12-22',false,p,agora)
    expect(n.indicadores.editais).toBeUndefined()
  })
  it('não troca o último valor por snapshot anterior',()=>{
    const p=incorporarResumo(hoje({consultadoEm:new Date(agora).toISOString(),editais:4}),dia,false,undefined,agora)
    const n=incorporarResumo(hoje({editais:2,cacheAtrasado:true}),dia,false,p,agora)
    expect(n.indicadores.editais?.valor).toBe(4)
    expect(n.cacheAtrasado).toBe(true)
  })
  it('chave inclui autorização e filtros com ordenação estável e permite nenhum explicitamente',()=>{
    expect(chaveResumo('u','o','e',dia,'a','8','pncp')).not.toEqual(chaveResumo('u','o','e',dia,'a','8','-1'))
    expect(modsResumo(['-1'])).toBe('-1')
    expect(modsResumo(['8','6','8'])).toBe('6,8')
    expect(portaisResumo(['-1'])).toBe('-1')
    expect(portaisResumo(['pncp','outros','pncp'])).toBe('outros,pncp')
  })
  it('acorda na mudança de dia em Brasília sem depender do fuso do navegador',()=>{
    expect(intervaloResumo(Date.parse('2026-12-22T02:59:39Z'))).toBeGreaterThanOrEqual(21_000)
    expect(intervaloResumo(Date.parse('2026-12-22T02:59:39Z'))).toBeLessThan(22_000)
  })
})

describe('prazo, sessão e recuperação',()=>{
  afterEach(()=>vi.useRealTimers())
  const opt=()=>({usuario:'u',org:'org',dia:diaBrasilia(),termos:'limpeza',mods:'-1',portais:'outros',signal:new AbortController().signal,sessao:async()=>({id:'u',token:'local'}),limite:20})
  it('inclui escopo autorizado na única consulta e não envia HTTP se a sessão trocou',async()=>{
    const f=vi.fn(async()=>Response.json({data:diaBrasilia(),editais:0}))
    await buscarResumoSeguro({...opt(),fetcher:f})
    expect(f).toHaveBeenCalledWith('/api/oportunidades?acao=turso-resumo-hoje&org=org&termos=limpeza&mods=-1&portais=outros',expect.objectContaining({cache:'no-store'}))
    await expect(buscarResumoSeguro({...opt(),fetcher:f,sessao:async()=>({id:'outro',token:'outro'})})).rejects.toMatchObject({tipo:'sessao'})
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('encerra no prazo mesmo com sessão pendurada, e sinal externo cancela o fetch',async()=>{
    vi.useFakeTimers()
    const f=vi.fn()
    const x=expect(buscarResumoSeguro({...opt(),fetcher:f,sessao:()=>new Promise(()=>{})})).rejects.toMatchObject({tipo:'temporario'})
    await vi.advanceTimersByTimeAsync(25)
    await x
    expect(f).not.toHaveBeenCalled()
    const c=new AbortController(), pendente=vi.fn(()=>new Promise<Response>(()=>{}))
    const y=expect(buscarResumoSeguro({...opt(),signal:c.signal,fetcher:pendente})).rejects.toMatchObject({name:'AbortError'})
    await Promise.resolve()
    c.abort()
    await y
    expect(pendente).toHaveBeenCalledTimes(1)
  })
  it('dá tempo para o teto mais curto do servidor sem aguardar indefinidamente',async()=>{
    vi.useFakeTimers()
    const f=vi.fn(()=>new Promise<Response>(res=>setTimeout(()=>res(Response.json({data:diaBrasilia(),editais:1})),14_000)))
    const x=expect(buscarResumoSeguro({...opt(),limite:undefined,fetcher:f})).resolves.toMatchObject({editais:1})
    await vi.advanceTimersByTimeAsync(14_000)
    await x
    const y=expect(buscarResumoSeguro({...opt(),limite:undefined,fetcher:()=>new Promise<Response>(()=>{})})).rejects.toMatchObject({tipo:'temporario'})
    await vi.advanceTimersByTimeAsync(15_000)
    await y
  })
  it('faz no máximo duas retentativas, sem repetir sessão inválida ou violar pausa longa',async()=>{
    const erro=new ErroResumo('temporario')
    expect([0,1,2].map(n=>podeRetentarResumo(n,erro))).toEqual([true,true,false])
    expect(atrasoResumo(1,erro)).toBeGreaterThan(atrasoResumo(0,erro))
    expect(podeRetentarResumo(0,new ErroResumo('sessao'))).toBe(false)
    await expect(buscarResumoSeguro({...opt(),fetcher:async()=>new Response(null,{status:429,headers:{'Retry-After':'20'}})})).rejects.toMatchObject({tipo:'limite',tentarDepois:20_000})
    expect(podeRetentarResumo(0,new ErroResumo('limite',20_000))).toBe(false)
  })
})
