import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {supabase} from '@/lib/supabase'
import {MODALIDADES} from '@/lib/filtrosOportunidades'
import {PORTAIS} from '@/lib/portais'
import {Aviso,Button,Card,Carregando} from '@/components/ui'
export default function CoberturaOportunidades(){
 const[aberto,setAberto]=useState(false)
 const q=useQuery({queryKey:['cobertura-oportunidades'],enabled:aberto,staleTime:300000,queryFn:async()=>{const{data}=await supabase.auth.getSession();const r=await fetch('/api/oportunidades?acao=turso-cobertura',{headers:{Authorization:`Bearer ${data.session?.access_token}`}});const j=await r.json();if(!r.ok)throw new Error(j.error??'Não foi possível consultar');return j as {dados:{modalidade:number;portal:string;n:number;ultima:string|null}[]}}})
 const lista=(tipo:'modalidade'|'portal')=>{
  const base=tipo==='modalidade'?MODALIDADES.map(([id,nome])=>({id,nome})):PORTAIS.map(([id,nome])=>({id,nome}))
  return base.map(({id,nome})=>({id,nome,n:(q.data?.dados??[]).filter(d=>String(d[tipo])===id).reduce((n,d)=>n+d.n,0)})).sort((a,b)=>b.n-a.n||a.nome.localeCompare(b.nome))
 }

 return <Card className="mb-6 space-y-3 p-4"><h2 className="font-semibold">Cobertura de oportunidades</h2><p className="text-sm text-muted-foreground">Publicações coletadas nos últimos oito dias. Portais são identificados pela origem do edital; a contagem não comprova uma integração direta com cada portal.</p><Button variante="contorno" onClick={()=>setAberto(v=>!v)}>{aberto?'Recolher cobertura':'Ver modalidades e portais'}</Button>{aberto&&<>{q.isLoading&&<Carregando/>}{q.isError&&<Aviso>{q.error.message}</Aviso>}{q.isSuccess&&<div className="grid gap-4 sm:grid-cols-2">{(['modalidade','portal'] as const).map(t=><section key={t}><h3 className="mb-2 text-sm font-semibold">{t==='modalidade'?'Modalidades':'Portais identificados'}</h3><ul className="max-h-80 space-y-1 overflow-y-auto pr-1">{lista(t).map(i=><li key={i.id} className="flex justify-between gap-3 rounded border p-2 text-sm"><span className="min-w-0">{i.nome}</span><span className="shrink-0 tabular-nums">{i.n.toLocaleString('pt-BR')}</span></li>)}</ul></section>)}</div>}</>}</Card>
}
