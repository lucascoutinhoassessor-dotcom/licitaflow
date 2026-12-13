import { expect, it, vi } from 'vitest'
import { filtrarPortaisDaBusca, portaisDaOrganizacao } from './portais-oportunidades.js'
import { montarFiltros } from './turso.js'
it('aplica o escopo confirmado antes da consulta e da contagem',()=>{
  const filtros=filtrarPortaisDaBusca({portais:[],excluirOrgaoCaixa:false},{'portal-oportunidades-pcp':'em_breve'})
  expect(filtros.portais).toContain('comprasnet')
  expect(filtros.portais).not.toContain('caixa')
  expect(filtros.portais).not.toContain('pcp')
  expect(montarFiltros(filtros).onde.join(' ')).toContain("e.orgao_cnpj not like '00360305%'")
  expect(filtrarPortaisDaBusca({portais:['caixa']},{}).portais).toEqual([])
  expect(filtrarPortaisDaBusca({portais:['caixa','caixa']},{'portal-oportunidades-caixa':'liberado'})).toEqual({portais:['caixa'],excluirOrgaoCaixa:false})
})
it('confia no RPC da sessão para resolver plano e cliente e não mistura organizações no cache',async()=>{
  const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222'
  const fetcher=vi.fn(async (_url:string,opts:RequestInit)=> {
    expect((opts.headers as Record<string,string>).Authorization).toBe('Bearer teste-portais')
    return Response.json({'portal-oportunidades-caixa':JSON.parse(String(opts.body)).p_org===a?'liberado':'oculto'})
  })
  const ctx={base:'https://teste.example',anon:'anon',token:'Bearer teste-portais',fetcher}
  expect((await portaisDaOrganizacao({...ctx,org:a}))['portal-oportunidades-caixa']).toBe('liberado')
  expect((await portaisDaOrganizacao({...ctx,org:b}))['portal-oportunidades-caixa']).toBe('oculto')
  expect((await portaisDaOrganizacao({...ctx,org:a}))['portal-oportunidades-caixa']).toBe('liberado')
  expect(fetcher).toHaveBeenCalledTimes(2)
})
it('erro do Supabase não vira liberação de portal nem é mantido no cache',async()=>{
  const ctx={base:'https://teste2.example',anon:'anon',token:'Bearer outro',org:null,fetcher:vi.fn(async()=>new Response(null,{status:503}))}
  await expect(portaisDaOrganizacao(ctx)).rejects.toMatchObject({status:503,codigo:'portais_indisponiveis'})
})
