import {useQuery} from '@tanstack/react-query'
import {useState} from 'react'
import {toast} from 'sonner'
import {supabase} from '@/lib/supabase'
import {Button,Input} from '@/components/ui'

type Regra={escopo:string;ferramenta:string|null;dia:number|null;mes:number|null;tokens_mes:number|null;uso_dia:number;uso_mes:number}
type Consumo={modelo_padrao:string;provedor:string;limite_provedor_mes:number|null;uso_org_mes:number;limites:Regra[];avisos:{escopo:string;periodo:string;uso:number;limite:number}[]}
export function LimitesCentral({empresa}:{empresa:string}){
 const [ocupado,set]=useState(false)
 const q=useQuery({queryKey:['limites-central',empresa],retry:false,queryFn:async()=>{
   const {data,error}=await supabase.rpc('master_central_consumo',{p_empresa:empresa})
   if(error||!data)throw Error()
   return data as Consumo
 }})
 const d=q.data
 if(!d)return <p>{q.isPending?'Consultando consumo…':'Consumo desconhecido.'}</p>
 async function salvar(r:Regra,f:FormData){
  const valor=(k:string)=>f.get(k)?Number(f.get(k)):null
  if(r.escopo==='plano'&&!window.confirm('Aplicar a todas as organizações deste plano?'))return
  set(true)
  try{
   const {data,error}=await supabase.rpc('master_central_consumo_limite',{p_empresa:empresa,p_escopo:r.escopo,p_ferramenta:r.ferramenta,p_dia:valor('dia'),p_mes:valor('mes'),p_tokens:valor('tokens')})
   if(error||data!==true)throw Error()
   await q.refetch()
   toast.success('Limite atualizado.')
  }catch{toast.error('Não foi possível confirmar o limite.')}finally{set(false)}
 }
 return <details>
  <summary className="cursor-pointer py-3 font-medium">Consumo e limites comerciais</summary>
  <p>{d.provedor??'Provedor indefinido'} · {d.modelo_padrao??'Confira IA dos agentes'} · {d.uso_org_mes} solicitações da organização no mês. Teto configurado de {d.limite_provedor_mes??'—'}. A disponibilidade do provedor pode variar.</p>
  {d.avisos?.map((a,i)=><p className="text-amber-500" key={i}>{a.escopo} · {a.periodo} · {a.uso} de {a.limite}</p>)}
  <p className="my-2">Deixe em branco para remover um limite adicional. Zero bloqueia o uso.</p>
  {d.limites?.map(r=><form key={JSON.stringify(r)} className="space-y-2 border-t py-3" onSubmit={ev=>{ev.preventDefault();void salvar(r,new FormData(ev.currentTarget))}}>
   <p>{r.ferramenta||r.escopo} · {r.uso_dia} hoje · {r.uso_mes} no mês</p>
   <div className="grid gap-2 sm:grid-cols-3">
    <label>Por dia<Input name="dia" type="number" min={0} max={100000} defaultValue={r.dia??''}/></label>
    <label>Por mês<Input name="mes" type="number" min={0} max={100000} defaultValue={r.mes??''}/></label>
    {!r.ferramenta&&<label>Tokens por mês<Input name="tokens" type="number" min={0} max={1000000000} defaultValue={r.tokens_mes??''}/></label>}
   </div>
   <Button type="submit" variante="contorno" disabled={ocupado}>Salvar limite</Button>
  </form>)}
 </details>
}
