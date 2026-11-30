import {useState} from 'react'
import {Link} from 'react-router-dom'
import {useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'
import {Bell,CheckCheck,Sparkles} from 'lucide-react'
import {useCentralNotificacoes} from '@/hooks/useCentralNotificacoes'
import {CHAVE_NOTIFICACOES,destinoNotificacao,lerNotificacoes,type NotificacaoCentral} from '@/lib/centralNotificacoes'
import {useOrg} from '@/providers/OrgProvider'
import {mensagemErro} from '@/lib/supabase'
import {formatarDataHora} from '@/lib/format'
import {fecharNotificacoesLidas} from '@/lib/sinoSincronia'
import {Aviso,Badge,Button,CabecalhoPagina,Card,Carregando} from '@/components/ui'
export default function CentralNotificacoes(){
 const {org}=useOrg(),qc=useQueryClient(),[pagina,setPagina]=useState(1),[soNaoLidas,setSoNaoLidas]=useState(false),[ocupado,setOcupado]=useState(false)
 const q=useCentralNotificacoes(pagina,soNaoLidas),total=q.data?.total??0
 async function marcar(itens:NotificacaoCentral[],todas=false){
  if(!org)return
  setOcupado(true)
  try{await lerNotificacoes(org.id,itens,todas);fecharNotificacoesLidas(itens);await qc.invalidateQueries({queryKey:CHAVE_NOTIFICACOES});if(todas||soNaoLidas)setPagina(1)}catch(e){toast.error(mensagemErro(e))}finally{setOcupado(false)}
 }
 return <><CabecalhoPagina titulo="Notificações" descricao="Avisos, oportunidades, lembretes e atividades dos seus agentes." acoes={<Button variante="contorno" carregando={q.isFetching} onClick={()=>void qc.invalidateQueries({queryKey:CHAVE_NOTIFICACOES})}>Atualizar</Button>}/>
  <div className="mb-4 flex flex-wrap items-center gap-2"><Button tamanho="sm" variante={!soNaoLidas?'primario':'contorno'} onClick={()=>{setSoNaoLidas(false);setPagina(1)}}>Todas</Button><Button tamanho="sm" variante={soNaoLidas?'primario':'contorno'} onClick={()=>{setSoNaoLidas(true);setPagina(1)}}>Não lidas{q.data?` (${q.data.naoLidas})`:''}</Button>
   {!!q.data?.naoLidas&&<Button tamanho="sm" variante="contorno" carregando={ocupado} onClick={()=>void marcar([],true)}><CheckCheck className="mr-1 h-4 w-4"/>Marcar todas como lidas</Button>}
  </div>
  <p className="mb-4 text-sm"><Link to="/app/agentes" className="text-primary hover:underline">Configurar notificações e aparelhos</Link></p>
  {q.isLoading&&<Carregando/>}{q.isError&&<Aviso>Não foi possível consultar as notificações. Tente atualizar.</Aviso>}
  <div className="space-y-3">{q.data?.itens.map(x=>{const destino=destinoNotificacao(x.link);return <Card key={`${x.tipo}-${x.id}`} className="space-y-3 p-4">
   <div className="flex flex-wrap items-start gap-2"><span className="mt-0.5 shrink-0">{x.ia?<Sparkles className="h-4 w-4 text-primary"/>:<Bell className="h-4 w-4 text-muted-foreground"/>}</span><h2 className="min-w-0 flex-1 break-words font-semibold">{x.titulo}</h2><Badge cor={x.lida?'neutro':'azul'}>{x.lida?'Lida':'Não lida'}</Badge></div>
   <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{x.texto}</p>
   <div className="flex flex-wrap items-center gap-3"><span className="min-w-0 flex-1 text-xs text-muted-foreground">{formatarDataHora(x.data)} · {x.tipo==='aviso'?'Comunicado':x.ia?'Agentes':'Lembrete e atividade'}</span>{destino&&<Link className="text-sm font-medium text-primary hover:underline" to={destino} onClick={()=>{if(!x.lida)void marcar([x])}}>Abrir</Link>}{!x.lida&&<Button tamanho="sm" variante="contorno" disabled={ocupado} onClick={()=>void marcar([x])}>Marcar como lida</Button>}</div>
  </Card>})}</div>
  {q.isSuccess&&!q.data.itens.length&&<Card className="p-8 text-center text-sm text-muted-foreground">{soNaoLidas?'Nenhuma notificação não lida.':'Nenhuma notificação disponível.'}</Card>}
  {q.isSuccess&&total>20&&<div className="mt-4 flex flex-wrap items-center justify-between gap-3"><Button variante="contorno" disabled={pagina<=1||q.isFetching} onClick={()=>setPagina(p=>p-1)}>Anterior</Button><span className="text-sm">Página {pagina} de {Math.ceil(total/20)} · {total} notificações</span><Button variante="contorno" disabled={pagina*20>=total||q.isFetching} onClick={()=>setPagina(p=>p+1)}>Próxima</Button></div>}
 </>
}
