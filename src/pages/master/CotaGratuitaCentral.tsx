import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {supabase} from '@/lib/supabase'
import {Button,Card,Input,Select} from '@/components/ui'

const modelos=['gemini-3.8-flash','gemini-3.5-flash-lite'] as const
type Modelo=typeof modelos[number]
type Medida={rpm:number|null,tpm:number|null,rpd:number|null,simultaneas:number|null}
type Regra={modelo:Modelo;principal:boolean;ativa:boolean;rpm:number;tpm:number;rpd:number;simultaneas:number;uso?:Medida;bloqueada_ate?:string|null}
type Status={configurada:boolean;ativa:boolean;projeto_ref?:string;modelos?:Regra[];uso?:Medida;limites?:Medida;reinicia_dia_em?:string;bloqueada_ate?:string|null}
const quando=(s:string)=>{const n=Date.parse(s);return Number.isFinite(n)?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(n):'não confirmado'}

export function CotaGratuitaCentral(){
 const [modelo,setModelo]=useState<Modelo>(modelos[0])
 const [ocupado,setOcupado]=useState(false),[aviso,setAviso]=useState('')
 const q=useQuery({queryKey:['central-cota-gratuita-master'],retry:false,refetchOnWindowFocus:false,queryFn:async()=>{
  const {data,error}=await supabase.rpc('master_central_cota_gratuita_status')
  if(error||!data)throw Error('Cota não disponível')
  return data as Status
 }})
 const d=q.data, reg=d?.modelos?.find(x=>x.modelo===modelo)
 async function salvar(f:FormData){
  if(ocupado||!d)return
  const ref=String(f.get('projeto')??'').trim(),ativa=f.has('ativa'),principal=ativa&&f.has('principal')
  const rpm=Number(f.get('rpm')),tpm=Number(f.get('tpm')),rpd=Number(f.get('rpd')),simultaneas=Number(f.get('simultaneas'))
  if(ativa&&!f.has('confirmacao')){setAviso('Confirme o nível gratuito e os limites deste modelo no mesmo projeto antes de habilitar.');return}
  if(!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(ref)||![rpm,tpm,rpd,simultaneas].every(x=>Number.isInteger(x)&&x>0)){
   setAviso('Informe o projeto e os quatro limites.');return
  }
  setOcupado(true);setAviso('')
  try{
   const {data,error}=await supabase.rpc('master_central_cota_gratuita_configurar',{p_projeto_ref:ref,p_modelo:modelo,
    p_rpm:rpm,p_tpm:tpm,p_rpd:rpd,p_simultaneas:simultaneas,p_ativa:ativa,p_principal:principal})
   if(error||data!==true)throw Error('Falha')
   await q.refetch();setAviso('Regra salva. A credencial do servidor ainda precisa estar vinculada e verificada.')
  }catch{setAviso('Não foi possível confirmar a regra. Confira o projeto e os limites.')}finally{setOcupado(false)}
 }
 return <Card className="mt-5 space-y-3 p-5 text-sm">
  <h2 className="font-semibold">Assistente empresarial: cota gratuita</h2>
  <CredencialCentral />
  <p>Somente Gemini do mesmo projeto gratuito. O modelo alternativo precisa estar liberado aqui e ter capacidade disponível. A fila geral de IAs não é usada nesta Central.</p>
  {!d?<p>{q.isPending?'Consultando as regras.':'Controle indisponível. Nenhum modelo gratuito é habilitado por padrão.'}</p>:<>
   <p>{d.ativa?'Regras ativas (não comprovam a credencial do servidor).':'Nenhuma regra ativa.'} {d.reinicia_dia_em?'Cota diária reinicia em '+quando(d.reinicia_dia_em)+'.':''}</p>
   {d.uso&&d.limites&&<p>Projeto: {d.uso.rpm??0}/{d.limites.rpm??'—'} req/min · {d.uso.tpm??0}/{d.limites.tpm??'—'} tokens reservados/min · {d.uso.rpd??0}/{d.limites.rpd??'—'} req/dia.</p>}
   {d.bloqueada_ate&&<p role="status">Todos os modelos estão em espera até pelo menos {quando(d.bloqueada_ate)}.</p>}
   {d.modelos?.map(m=><p key={m.modelo}>{m.modelo}: {m.ativa?m.principal?'principal':'alternativo':'desabilitado'}{m.bloqueada_ate?', em espera até '+quando(m.bloqueada_ate):''}{m.uso?' · '+(m.uso.rpm??0)+' req/min; '+(m.uso.tpm??0)+' tokens reservados/min; '+(m.uso.rpd??0)+' req/dia':''}</p>)}
   <label>Modelo<Select value={modelo} onChange={ev=>{setModelo(ev.target.value as Modelo);setAviso('')}}>{modelos.map(x=><option key={x} value={x}>{x}</option>)}</Select></label>
   <form key={modelo+JSON.stringify(reg??null)} className="space-y-2" onSubmit={ev=>{ev.preventDefault();void salvar(new FormData(ev.currentTarget))}}>
    <p>Se o projeto for compartilhado, configure aqui apenas a capacidade reservada para a Central. O painel não contabiliza diretamente o consumo dos demais agentes.</p>
    <label>ID do projeto gratuito<Input name="projeto" defaultValue={d.projeto_ref??''} required autoComplete="off" /></label>
    <div className="grid gap-2 sm:grid-cols-4">
     <label>RPM<Input name="rpm" type="number" min={1} defaultValue={reg?.rpm??''} required /></label>
     <label>TPM de entrada<Input name="tpm" type="number" min={1} defaultValue={reg?.tpm??''} required /></label>
     <label>RPD<Input name="rpd" type="number" min={1} defaultValue={reg?.rpd??''} required /></label>
     <label>Simultâneas<Input name="simultaneas" type="number" min={1} defaultValue={reg?.simultaneas??''} required /></label>
    </div>
    <label className="block"><input name="ativa" type="checkbox" defaultChecked={reg?.ativa??false} /> Liberar neste projeto</label>
    <label className="block"><input name="principal" type="checkbox" defaultChecked={reg?.principal??false} /> Usar como principal</label>
    <label className="block"><input name="confirmacao" type="checkbox" /> Conferi no Google AI Studio o projeto sem faturamento e a cota gratuita deste modelo.</label>
    <Button type="submit" disabled={ocupado}>Salvar esta regra</Button>
   </form>
   {aviso&&<p role="status">{aviso}</p>}
  </>}
 </Card>
}

type EstadoCredencial={disponivel:boolean;projeto?:string;configurada?:boolean;validade?:string;expirada?:boolean;renovar?:boolean}
async function credencialCentral(dados:Record<string,unknown>){
 const {data}=await supabase.auth.getSession()
 if(!data.session)throw Error('Entre no Master.')
 const r=await fetch('/api/push',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},
  body:JSON.stringify({acao:'central_credencial_gratuita',...dados})})
 if(!r.ok)throw Error('Não foi possível concluir.')
 return r.json()
}
function CredencialCentral(){
 const [ocupado,carregar]=useState(false),[mensagem,informar]=useState('')
 const q=useQuery<EstadoCredencial>({queryKey:['central-credencial-gratuita'],queryFn:()=>credencialCentral({operacao:'status'}),retry:false,refetchInterval:60_000})
 const d=q.data
 async function alterar(form:HTMLFormElement,operacao:string){
  if(ocupado)return
  const f=new FormData(form)
  const chave=String(f.get('chave')??'').trim()
  const confirmacao=f.has('gratuito')
  if(operacao!=='bloquear'&&!confirmacao){informar('Primeiro confira o projeto e marque a confirmação.');return}
  const entrada=form.elements.namedItem('chave')
  if(entrada instanceof HTMLInputElement)entrada.value=''
  carregar(true);informar('')
  if(operacao!=='bloquear')try{await credencialCentral({operacao,confirmacao,...(operacao==='salvar'?{chave}:{})});form.reset();await q.refetch();informar(operacao==='salvar'?'Credencial configurada apenas para a Central.':'Confirmação renovada.')}
  catch{informar('Não foi possível salvar. Revise o projeto e tente novamente.')}finally{carregar(false)}
  else try{await credencialCentral({operacao});form.reset();await q.refetch();informar('Chamadas Gemini bloqueadas para a Central.')}
  catch{informar('Não foi possível bloquear pelo painel.')}finally{carregar(false)}
 }
 if(!d?.disponivel)return <p>{q.isPending?'Consultando a credencial exclusiva.':'O cofre da Central ainda não está disponível neste ambiente.'}</p>
 return <section className="space-y-2 rounded-md border p-3" aria-label="Credencial exclusiva da Central">
  <h3 className="font-semibold">Credencial Gemini exclusiva da Central</h3>
  <p>Projeto: <strong>{d.projeto}</strong>. Não altera a chave dos demais agentes. Usar apenas em piloto com dados sintéticos.</p>
  <p><a className="underline" target="_blank" rel="noreferrer" href={'https://aistudio.google.com/api-keys?projectFilter='+encodeURIComponent(d.projeto??'')}>Conferir chave e nível gratuito no Google AI Studio</a></p>
  <p role="status">{d.expirada?'Chamadas bloqueadas. Renove a confirmação.':d.renovar?'Renove a confirmação antes do vencimento.':d.configurada?'Confirmação manual válida.':'Nenhuma credencial cadastrada.'} {d.validade?'Validade: '+quando(d.validade)+'.':''}</p>
  <form className="space-y-2" autoComplete="off" onSubmit={ev=>{ev.preventDefault();const el=(ev.nativeEvent as SubmitEvent).submitter
    if(el instanceof HTMLButtonElement) void alterar(ev.currentTarget,el.value)}}>
   <label>Colar a chave existente (somente para salvar ou substituir)<Input name="chave" type="password" autoComplete="off" maxLength={180} /></label>
   <label className="block"><input name="gratuito" type="checkbox" /> Conferi que esta chave pertence ao projeto acima, sem faturamento, no nível gratuito.</label>
   <div className="flex flex-wrap gap-2">
    <Button type="submit" value="salvar" disabled={ocupado}>Salvar chave da Central</Button>
    {d.configurada&&<><Button type="submit" value="renovar" disabled={ocupado}>Renovar confirmação</Button><Button type="submit" value="bloquear" disabled={ocupado}>Bloquear chamadas</Button></>}
   </div>
  </form>
  {mensagem&&<p role="status">{mensagem}</p>}
 </section>
}
