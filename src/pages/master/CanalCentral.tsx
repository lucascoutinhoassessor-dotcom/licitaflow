import {PermissoesDmCentral} from './PermissoesDmCentral'
import {useState} from 'react'
import {LimitesCentral} from './LimitesCentral'
import {useQuery} from '@tanstack/react-query'
import {toast} from 'sonner'
import {supabase} from '@/lib/supabase'
import {configurarCanalCentral} from '@/lib/centralCanalApi'
import {centralWhatsAppAtivo} from '@/lib/centralGate'
import {Button} from '@/components/ui'
import {ferramentasCentral,type EmpresaCentral,type AssistenteCentral} from '@/lib/centralAssistentes'

const publicas=['oportunidades','precos','pca']
const privadas=['certidoes','agenda','processos','documentos']
const opcoes=[...publicas,...privadas,'radar','projecoes','metas','adicionar_funil','tarefa']
const rotulo=(k:string)=>ferramentasCentral.find(([f])=>k===f)?.[1]??'Criar tarefa em processo'
type Pessoa={id:string;nome:string;chat:boolean;telefone:boolean;ferramentas:string[];painel:string[]}
type Dados={grupo:string|null;central:boolean;plano:string;habilitadas:string[];equipe:Pessoa[]|null;metricas:{fisicas:number;repeticoes:number;falhas:number;tokens:number|null;raciocinio:number|null}}

export function CanalCentral({empresa:e,assistente:a}:{empresa:EmpresaCentral;assistente:AssistenteCentral}){
 const whatsapp=centralWhatsAppAtivo()
 const [ocupado,set]=useState(false)
 const [chat,permitir]=useState<Record<string,boolean>>({})
 const [rascunho,editar]=useState<Record<string,string[]>>({})
 const q=useQuery({queryKey:['central-canal',e.id,a.versao],retry:false,queryFn:async()=>{
   const {data,error}=await supabase.rpc('master_central_canal',{p_empresa:e.id})
   if(error||!data)throw Error()
   return data as Dados
 }})
 const d=q.data
 if(!d||q.isError)return <p role="status">{q.isPending?'Verificando o canal…':'Canal desconhecido. Confira o acesso e as migrações.'}</p>
 const metricas=d.metricas
 const habilitada=(f:string)=>d.habilitadas.includes(f)&&a.ferramentas.some(x=>x===(f==='tarefa'?'processos':f))
 async function salvar(fn:()=>Promise<boolean>){
   set(true)
   try{
     if(!await fn())throw Error()
     editar({});permitir({})
     await q.refetch()
     toast.success('Configuração salva. Confira o estado do canal.')
   }catch{toast.error('Não foi possível confirmar a alteração. Verifique o plano, o grupo e as permissões.')}
   finally{set(false)}
 }
 function politica(f:string,ativa:boolean,usuario:string|null){
   if(!d)return
   if(!usuario&&!window.confirm('Alterar “'+rotulo(f)+'” para todas as organizações do plano '+d.plano+'?'))return
   void salvar(async()=>{
     const leitura=usuario&&privadas.includes(f)
     const {data,error}=leitura?await supabase.rpc('master_central_'+f+'_permitir',{p_empresa:e.id,p_usuario:usuario,p_autorizado:ativa})
       :await supabase.rpc('master_central_politica',{p_empresa:e.id,p_plano:d.plano,p_ferramenta:f,p_usuario:usuario,p_ativa:ativa})
     return !error&&data===true
   })
 }
 const participantes=(d.equipe??[]).filter(u=>u.telefone).map(u=>({id:u.id,chat:chat[u.id]??u.chat,ferramentas:(rascunho[u.id]??u.ferramentas).filter(habilitada)})).filter(x=>x.ferramentas.length)
 function vincular(ativa:boolean){
   if(!window.confirm(ativa?'Substituir os vínculos do grupo e apagar a memória anterior?':'Voltar ao motor anterior? As permissões antigas do grupo voltam a valer.'))return
   void salvar(async()=> (await configurarCanalCentral(e.org_id,e.id,ativa,ativa?participantes:[])).ok===true)
 }
 function controle(f:string,valor:boolean,mudar:(v:boolean)=>void,bloqueada=false){
   return <label key={f} className="flex min-h-12 items-center justify-between gap-3 rounded-lg border px-3 py-2">
    {rotulo(f)}<input type="checkbox" role="switch" className="shrink-0" checked={valor} disabled={ocupado||bloqueada} onChange={ev=>mudar(ev.target.checked)}/>
   </label>
 }
 return <section className="space-y-3 break-words text-sm">
   <h3 className="font-semibold">Canal e permissões</h3>
   <LimitesCentral empresa={e.id}/>{whatsapp&&<PermissoesDmCentral key={e.id} empresa={e.id}/>}
   {whatsapp&&<p>{d.grupo??'Sem grupo criado'} · {d.central?'Central selecionada':'Fluxo anterior selecionado'}</p>}
   <p>Últimos 30 dias · {metricas.fisicas} chamadas físicas · {metricas.repeticoes} retentativas · {metricas.falhas} falhas · {metricas.tokens??'—'} tokens de entrada e saída · {metricas.raciocinio??'—'} de raciocínio</p>
   <details><summary className="cursor-pointer py-3 font-medium">Plano {d.plano} · todas as organizações</summary>
    <p>Alterações imediatas para todo o plano. O acesso também depende do assistente e da autorização individual.</p>
    <div className="grid gap-2 sm:grid-cols-2">{opcoes.map(f=>controle(f,d.habilitadas.includes(f),v=>politica(f,v,null)))}</div>
   </details>
   <p>As permissões do painel são salvas ao tocar. Para pausar, altere o estado do assistente acima.</p>
   {d.equipe?.map(u=><details key={u.id} className="rounded-lg border px-3">
     <summary className="cursor-pointer py-3">{u.nome||'Participante'} · {u.painel.length} no painel{whatsapp&&` · ${u.ferramentas.length} no grupo`}</summary>
     <p className="py-2 font-medium">Painel autenticado · tarefas exigem Processos</p>
     <div className="grid gap-2 sm:grid-cols-2">{opcoes.filter(f=>!publicas.includes(f)).map(f=>controle(f,u.painel.includes(f),v=>politica(f,v,u.id),!habilitada(f)&&!u.painel.includes(f)))}</div>
     {whatsapp&&<p className="py-2 font-medium">{u.telefone?'WhatsApp · consultas públicas':'Sem telefone cadastrado'}</p>}
     {whatsapp&&u.telefone&&<div className="mb-3 grid gap-2 sm:grid-cols-2">{publicas.map(f=>{
       const atual=rascunho[u.id]??u.ferramentas
       return controle(f,atual.includes(f),v=>editar({...rascunho,[u.id]:v?[...atual,f]:atual.filter(k=>k!==f)}),!habilitada(f)&&!atual.includes(f))
     })}</div>}
     {whatsapp&&u.telefone&&<label className="mb-3 flex min-h-12 items-center justify-between gap-3">Também usar as consultas públicas no chat do painel<input role="switch" type="checkbox" disabled={ocupado} checked={chat[u.id]??u.chat} onChange={ev=>permitir({...chat,[u.id]:ev.target.checked})}/></label>}
   </details>)}
   {whatsapp&&<div className="flex flex-wrap gap-2">
    <Button disabled={ocupado||!d.grupo||a.status!=='ativo'||!participantes.length} onClick={()=>vincular(true)}>Aplicar vínculo do grupo</Button>
    {d.central&&<Button variante="contorno" disabled={ocupado} onClick={()=>vincular(false)}>Voltar ao motor anterior</Button>}
   </div>}
 </section>
}
