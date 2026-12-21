import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CABECALHO_CSV_REFERENCIA as header } from '../lib/referenciasEngenhariaArquivo'
import ReferenciasEngenhariaArquivo from './ReferenciasEngenhariaArquivo'

const hooks=vi.hoisted(()=>({ estados:[] as unknown[],cursor:0 }))
// Exercita os eventos declarados no mesmo componente, sem servidor, DOM de usuário ou React Router.
vi.mock('react',()=>({
  useRef:(v:unknown)=>{const i=hooks.cursor++;if(!(i in hooks.estados))hooks.estados[i]={current:v};return hooks.estados[i]},
  useState:(v:unknown)=>{const i=hooks.cursor++;if(!(i in hooks.estados))hooks.estados[i]=v;return [hooks.estados[i],(novo:unknown)=>{hooks.estados[i]=typeof novo==='function'?novo(hooks.estados[i]):novo}]},
  useMemo:(fn:()=>unknown)=>fn(),
}))
type El=ReactElement<{children?:unknown;type?:string;disabled?:boolean;onClick?:()=>void;onChange?:(event:unknown)=>void}>
function buscar(n:unknown,p:(el:El)=>boolean):El|undefined {
  if(Array.isArray(n))return n.map(x=>buscar(x,p)).find(Boolean)
  if(!n||typeof n!=='object'||!('props' in n))return undefined
  const el=n as El
  return p(el)?el:buscar(el.props.children,p)
}

describe('entrada de referência da calculadora',()=>{
  it('carregar e pesquisar não mudam orçamento; botão adiciona uma composição e metadados',async()=>{
    hooks.estados=[];hooks.cursor=0
    const adicionar=vi.fn()
    const render=()=>{hooks.cursor=0;return ReferenciasEngenhariaArquivo({aoAdicionar:adicionar})}
    let painel=render()
    const arquivo=(p:unknown)=>buscar(p,x=>x.type==='input'&&x.props.type==='file')!
    expect(arquivo(painel).props.disabled).toBe(true)
    buscar(painel,x=>x.type==='input'&&x.props.type==='checkbox')!.props.onChange!({target:{checked:true}})
    painel=render()
    const bytes=new TextEncoder().encode(header+'\n001;Serviço próprio;h;composicao;Equipe;12,50;RJ;2026-10;sem_desoneracao')
    arquivo(painel).props.onChange!({target:{files:[{name:'proprio.csv',size:bytes.length,arrayBuffer:async()=>bytes.buffer}],value:'fakepath'}})
    await Promise.resolve()
    await Promise.resolve()
    painel=render()
    expect(adicionar).not.toHaveBeenCalled()
    buscar(painel,x=>x.type==='input'&&x.props.type!=='file'&&x.props.type!=='checkbox')!.props.onChange!({target:{value:'servico'}})
    expect(adicionar).not.toHaveBeenCalled()
    const botao=buscar(render(),x=>x.type==='button'&&x.props.children==='Adicionar ao orçamento')
    expect(botao).toBeDefined()
    botao!.props.onClick!()
    expect(adicionar).toHaveBeenCalledTimes(1)
    expect(adicionar).toHaveBeenCalledWith(expect.objectContaining({codigo:'001',custoDecimal:'12.50'}),expect.objectContaining({uf:'RJ',competencia:'2026-10',regime:'sem_desoneracao',fonte:'PRÓPRIA'}))
  })
})
