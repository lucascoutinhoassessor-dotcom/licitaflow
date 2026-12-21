import {Link,Navigate,useLocation} from 'react-router-dom'
import {ArrowRight,BellRing,Calculator,FileSearch,Gavel,Radar,Users,Wallet} from 'lucide-react'
import {Badge,CabecalhoPagina,Card} from '@/components/ui'
import {useEstadosAgentes} from '@/hooks/useEstadosAgentes'
import {useRecursos} from '@/hooks/useModulos'
import {lerPausaAssistentes} from '@/lib/preferenciasAssistentes'
import {IconeAssistente,type TomAssistente} from '@/components/IconeAssistente'
import {useQuery} from '@tanstack/react-query'
import {useOrg} from '@/providers/OrgProvider'
import {useAuth} from '@/providers/AuthProvider'
import {supabase} from '@/lib/supabase'
import {centralPainelAtivo} from '@/lib/centralGate'

const AGENTES:{id:string;nome:string;icone:typeof Users;rota:string;descricao:string;acao:string;modo:string;tom:TomAssistente;recurso:`recurso-${string}`}[]=[
 {id:'sentinela',recurso:'recurso-agente-sentinela',tom:'esmeralda',nome:'Sentinela',icone:BellRing,rota:'/app/agentes/sentinela',descricao:'Acompanhe publicações, mensagens disponíveis e prazos dos seus processos.',acao:'Ver acompanhamento',modo:'Acompanhamento'},
 {id:'radar',recurso:'recurso-agente-radar',tom:'ciano',nome:'Radar de oportunidades',icone:Radar,rota:'/app/agentes/radar',descricao:'Oportunidades encontradas para o perfil das suas empresas.',acao:'Ver oportunidades',modo:'Busca diária'},
 {id:'cotador',recurso:'recurso-agente-cotador',tom:'ambar',nome:'Estudo de preços',icone:Calculator,rota:'/app/agentes/cotador',descricao:'Pesquise referências de mercado e compare os preços dos itens.',acao:'Pesquisar preços',modo:'Por processo'},
 {id:'fornecedores-ia',tom:'violeta',nome:'Fornecedores com IA',icone:Users,rota:'/app/agentes/fornecedores',descricao:'Quem já vendeu os itens ao governo, com aderência, contatos e pedido de cotação pronto.',acao:'Encontrar fornecedores',modo:'Limite por plano',recurso:'recurso-fornecedores-ia' as const},
 {id:'leitor-editais',recurso:'recurso-agente-leitor',tom:'azul',nome:'Leitor de editais',icone:FileSearch,rota:'/app/agentes/leitor',descricao:'Exigências, documentos e riscos com os trechos usados na análise.',acao:'Analisar edital',modo:'Sob demanda'},
 {id:'juridico',recurso:'recurso-agente-juridico',tom:'rosa',nome:'Jurídico',icone:Gavel,rota:'/app/juridico/impugnacao',descricao:'Consulte peças publicadas e prepare suas minutas para revisão.',acao:'Abrir Jurídico',modo:'Sob demanda'},
 {id:'termometro',recurso:'recurso-agente-termometro',tom:'laranja',nome:'Saúde financeira do órgão',icone:Wallet,rota:'/app/agentes/termometro',descricao:'Consulte a referência financeira oficial do órgão comprador.',acao:'Consultar órgão',modo:'Consulta'},
]

function AcessoCentral(){
 const {empresa}=useOrg()
 const {user}=useAuth()
 const central=useQuery({queryKey:['central-painel-disponivel', user?.id, empresa?.id],enabled:!!empresa&&!!user,retry:false,
  queryFn:async()=>{
    const {data,error}=await supabase.rpc('central_painel_disponivel',{p_empresa:empresa!.id})
    return !error&&data===true
  }})
 return central.data===true&&<Link className="mb-4 inline-flex min-h-10 items-center gap-2 font-semibold text-primary" to="/app/agentes/central">Abrir a Central de Inteligência<ArrowRight className="h-4 w-4"/></Link>
}

export default function Agentes(){
 const {hash}=useLocation()
 const animacoesPausadas=lerPausaAssistentes()
 const recursos=useRecursos(),estados=useEstadosAgentes()
 // Oculto não renderiza, em breve mostra o cartão sem ação.
 const visiveis=AGENTES.map(a=>({...a,liberacao:recursos.estado(a.recurso)})).filter(a=>a.liberacao!=='oculto')
 const leitorLiberado=recursos.estado('recurso-agente-leitor')==='liberado'
 const sentinelaLiberada=recursos.estado('recurso-agente-sentinela')==='liberado'
 const listaEstados=Object.values(estados.data??{}).flatMap(v=>Object.values(v)),falhas=listaEstados.filter(s=>s.estado==='falha'||s.estado==='parado').length,fila=listaEstados.filter(s=>s.estado==='na_fila').length
 const alertaFalhas=<Badge cor="amarelo">{falhas} acompanhamento(s) precisam de atenção</Badge>
 if(hash==='#leitor'&&leitorLiberado)return <Navigate to="/app/agentes/leitor" replace/>
 return <>
  <CabecalhoPagina titulo="Central de assistentes" descricao="Acompanhamento dos processos, pesquisa e análise em um só lugar."/>
  {centralPainelAtivo()&&<AcessoCentral/>}
  {estados.isError?<Card className="mb-4 p-3 text-sm">Não foi possível atualizar o estado dos agentes. <button className="underline" onClick={()=>estados.refetch()}>Tentar novamente</button></Card>:falhas>0||fila>0?<div className="mb-4 flex flex-wrap gap-2 text-sm">{falhas>0&&(sentinelaLiberada?<Link to="/app/agentes/sentinela">{alertaFalhas}</Link>:alertaFalhas)}{fila>0&&<Badge cor="azul">{fila} na fila</Badge>}</div>:null}
  <div className="lf-assistentes mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-animacoes={animacoesPausadas ? 'pausadas' : 'ativas'}>{visiveis.map((a,ordem)=>{const deAgente=Object.values(estados.data??{}).map(v=>v[a.id]).filter(Boolean),problemas=deAgente.filter(s=>s.estado==='falha'||s.estado==='parado').length;return <Card key={a.id} data-realca-icone className="flex min-w-0 flex-col gap-3 p-4"><div className="flex items-center gap-3"><IconeAssistente icone={a.icone} tom={a.tom} ordem={ordem}/><div className="min-w-0"><h2 className="font-semibold">{a.nome}</h2><p className="text-xs text-muted-foreground">{a.modo}</p></div></div><p className="flex-1 text-sm text-muted-foreground">{a.descricao}</p>{problemas>0&&<p className="text-xs text-amber-700 dark:text-amber-300">{problemas} processo(s) com pendência</p>}{a.liberacao==='em_breve'?<span className="inline-flex min-h-10 items-center text-sm font-semibold text-muted-foreground">Em breve</span>:<Link className="inline-flex min-h-10 items-center justify-between text-sm font-semibold text-primary" to={a.rota}>{a.acao}<ArrowRight className="h-4 w-4"/></Link>}</Card>})}</div>
 </>
}
