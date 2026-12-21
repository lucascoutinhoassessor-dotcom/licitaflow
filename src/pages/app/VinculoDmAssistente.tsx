import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {supabase} from '@/lib/supabase'
import {Button,Card,Input} from '@/components/ui'
import {formatarDataHora} from '@/lib/format'

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
type Estado={habilitado?:boolean;estado?:string;autorizado_ate?:string;whatsapp_href?:string}
type Desafio={id:string;codigo:string;expira_em:string}

export function VinculoDmAssistente({empresa,usuario}:{empresa:string;usuario:string}){
 const q=useQuery({queryKey:['central-dm-status',empresa,usuario],retry:false,gcTime:0,queryFn:async()=>{
   const {data,error}=await supabase.rpc('central_dm_status',{p_empresa:empresa})
   if(error)throw Error('Consulta indisponível')
   return data as Estado|null
 }})
 const [desafio,guardar]=useState<Desafio|null>(null),[prova,digitar]=useState(''),[ocupado,ocupar]=useState(false),[aviso,avisar]=useState('')
 const estado=q.data
 if(q.isPending||q.isError||!estado)return null
 const href=estado.habilitado&&/^https:\/\/wa\.me\/[1-9][0-9]{7,14}$/.test(estado.whatsapp_href??'')?estado.whatsapp_href:null
 const vinculado=estado.estado==='vinculado'
 async function iniciar(){
   if(!href||ocupado)return
   ocupar(true);avisar('');guardar(null);digitar('')
   try{
    const {data,error}=await supabase.rpc('central_dm_iniciar',{p_empresa:empresa})
    if(error||!uuid.test(data?.id??'')||!uuid.test(data?.codigo??'')||!Number.isFinite(Date.parse(data?.expira_em)))throw Error('Sem desafio')
    guardar(data as Desafio)
   }catch{avisar('Não foi possível iniciar o vínculo. Verifique se o canal ainda está disponível.')}finally{ocupar(false)}
 }
 async function confirmar(){
   if(ocupado||!href||!desafio||!uuid.test(prova.trim()))return
   ocupar(true);avisar('')
   try{
    const {data,error}=await supabase.rpc('central_dm_confirmar',{p_id:desafio.id,p_prova:prova.trim()})
    if(error||data!==true)throw Error('Não confirmado')
    guardar(null);await q.refetch();avisar('Vínculo confirmado para esta empresa.')
   }catch{avisar('Vínculo não confirmado. Se o prazo expirou, gere outro código.')}
   finally{digitar('');ocupar(false)}
 }
 async function desparear(){
   if(ocupado||!window.confirm('Revogar o acesso individual a esta empresa no WhatsApp?'))return
   ocupar(true);avisar('')
   try{
    const {data,error}=await supabase.rpc('central_dm_desparear',{p_empresa:empresa})
    if(error||data!==true)throw Error('Não revogado')
    guardar(null);digitar('');await q.refetch();avisar('Vínculo revogado.')
   }catch{avisar('Não consegui confirmar a revogação. Atualize a página e confira.')}finally{ocupar(false)}
 }
 return <Card className="space-y-2 p-4 text-sm">
   <h2 className="font-semibold">WhatsApp individual</h2>
   {!href&&<p>Canal individual indisponível ou não verificado. As consultas autenticadas continuam disponíveis no painel.</p>}
   {href&&<p>Pareie apenas o seu número. O vínculo vale para esta empresa e não dá permissão ao grupo.</p>}
   {vinculado&&<div className="flex flex-wrap gap-3"><p>Vínculo registrado{estado.autorizado_ate?' até '+formatarDataHora(estado.autorizado_ate):''}.</p><Button variante="contorno" disabled={ocupado} onClick={()=>void desparear()}>Revogar vínculo</Button></div>}
   {!vinculado&&href&&!desafio&&<Button disabled={ocupado} onClick={()=>void iniciar()}>Gerar código de vínculo</Button>}
   {!vinculado&&href&&desafio&&<div className="space-y-2">
    <p>Abra o <a href={href} rel="noopener noreferrer" target="_blank" className="text-primary underline">WhatsApp oficial</a> e envie a mensagem abaixo. O código não vai no link.</p>
    <code className="block select-all break-all">VINCULAR {desafio.codigo}</code>
    <p>Use o código de resposta recebido até {formatarDataHora(desafio.expira_em)}. Não o envie a outra pessoa.</p>
    <Input aria-label="Código de retorno recebido no WhatsApp" value={prova} onChange={x=>digitar(x.target.value)} maxLength={36} autoComplete="off" />
    <div className="flex flex-wrap gap-2"><Button disabled={ocupado||!uuid.test(prova.trim())} onClick={()=>void confirmar()}>Confirmar vínculo</Button>
     <Button variante="contorno" disabled={ocupado} onClick={()=>{guardar(null);digitar('')}}>Cancelar</Button></div>
   </div>}
   {aviso&&<p role="status">{aviso}</p>}
 </Card>
}
