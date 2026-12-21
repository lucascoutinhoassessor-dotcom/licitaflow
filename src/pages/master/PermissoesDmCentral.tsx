import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Button} from '@/components/ui'
import {supabase} from '@/lib/supabase'
import {formatarDataHora} from '@/lib/format'

const nomes={certidoes:'Certidões',agenda:'Agenda',processos:'Processos',radar:'Radar',metas:'Metas empresariais',projecoes:'Projeções financeiras'} as const
type Permissao={usuario:string;nome:string;ferramenta:keyof typeof nomes;autorizado:boolean;painel_autorizado:boolean}
type Evento={id:string;usuario:string;nome:string;acao:string;ferramenta:string|null;em:string}
const acoes:Record<string,string>={autorizar:'Permissão concedida',revogar:'Permissão revogada',parear:'Vínculo confirmado',desparear:'Vínculo revogado'}

export function PermissoesDmCentral({empresa}:{empresa:string}){
 const [aberto,abrir]=useState(false),[ocupado,ocupar]=useState(false),[aviso,avisar]=useState('')
 const q=useQuery({queryKey:['central-master-dm',empresa],enabled:aberto,retry:false,gcTime:0,queryFn:async()=>{
   const [p,h]=await Promise.all([supabase.rpc('master_central_dm_permissoes',{p_empresa:empresa}),supabase.rpc('master_central_dm_historico',{p_empresa:empresa})])
   if(p.error||h.error||!Array.isArray(p.data)||!Array.isArray(h.data))throw Error('Falha no controle do canal')
   return {permissoes:p.data as Permissao[],historico:h.data as Evento[]}
 }})
 async function salvar(p:Permissao,ativa:boolean){
   if(ocupado||ativa&&!p.painel_autorizado)return
   ocupar(true);avisar('')
   try{
    const {data,error}=await supabase.rpc('master_central_dm_permitir',{p_empresa:empresa,p_usuario:p.usuario,p_ferramenta:p.ferramenta,p_ativo:ativa})
    if(error||data!==true)throw Error('Não confirmado')
    await q.refetch();avisar(ativa?'Permissão individual concedida. A pessoa precisa parear o número.':'Permissão individual revogada.')
   }catch{avisar('Não foi possível confirmar a alteração.')}finally{ocupar(false)}
 }
 async function revogar(p:Permissao){
   if(ocupado||!window.confirm('Revogar todos os vínculos individuais desta pessoa com esta empresa?'))return
   ocupar(true);avisar('')
   try{
    const {data,error}=await supabase.rpc('master_central_dm_revogar_vinculo',{p_empresa:empresa,p_usuario:p.usuario})
    if(error||data!==true)throw Error('Nenhum vínculo confirmado')
    await q.refetch();avisar('Vínculos individuais revogados.')
   }catch{avisar('Não houve revogação confirmada.')}finally{ocupar(false)}
 }
 const pessoas=Array.from(new Map(q.data?.permissoes.map(p=>[p.usuario,p])).values())
 return <details className="rounded-lg border p-3" onToggle={e=>abrir(e.currentTarget.open)}>
   <summary className="cursor-pointer font-medium">WhatsApp individual: permissões e histórico</summary>
   <p className="my-2">Não habilita o grupo nem comprova conexão. Cada ferramenta ainda exige acesso individual no painel, plano habilitado, pareamento e transporte verificado.</p>
   {q.isError&&<p role="status">Não foi possível carregar os controles do canal privado.</p>}
   {aberto&&q.isPending&&<p>Carregando permissões...</p>}
   {pessoas.map(p=><div key={p.usuario} className="space-y-2 border-t py-2">
    <strong>{p.nome}</strong>
    {q.data?.permissoes.filter(v=>v.usuario===p.usuario&&Object.prototype.hasOwnProperty.call(nomes,v.ferramenta)).map(v=><label key={v.ferramenta} className="flex justify-between gap-3">
     {nomes[v.ferramenta]}{!v.painel_autorizado?' (autorize no painel antes)':''}<input type="checkbox" role="switch" checked={v.autorizado} disabled={ocupado||!v.painel_autorizado&&!v.autorizado} onChange={e=>void salvar(v,e.target.checked)} />
    </label>)}
    <Button variante="contorno" disabled={ocupado} onClick={()=>void revogar(p)}>Revogar vínculos</Button>
   </div>)}
   {q.data&&<div className="my-2 space-y-1"><strong>Atividade de pareamento</strong>{q.data.historico.length?q.data.historico.map(h=><p key={h.id}>{formatarDataHora(h.em)} · {h.nome} · {acoes[h.acao]??'Evento registrado'}</p>):<p>Nenhum evento registrado.</p>}</div>}
   {aviso&&<p role="status">{aviso}</p>}
 </details>
}
