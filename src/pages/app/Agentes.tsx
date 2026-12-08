import {useState,type FormEvent} from 'react'
import {Link,useNavigate} from 'react-router-dom'
import {ArrowRight,BellRing,Calculator,FileSearch,Gavel,Pause,Play,Radar,Users,Wallet} from 'lucide-react'
import {Badge,Button,CabecalhoPagina,Campo,Card,Input,Modal} from '@/components/ui'
import {useLista} from '@/hooks/useDados'
import {useEstadosAgentes} from '@/hooks/useEstadosAgentes'
import {useRecursos} from '@/hooks/useModulos'
import {controleDe,rotaLeitor} from '@/lib/leitor'
import type {Processo} from '@/types/db'
import PushAgentes from '@/components/PushAgentes'
import {IconeAssistente,type TomAssistente} from '@/components/IconeAssistente'

const AGENTES:{id:string;nome:string;icone:typeof Users;rota:string;descricao:string;acao:string;modo:string;tom:TomAssistente;recurso:`recurso-${string}`}[]=[
 {id:'sentinela',recurso:'recurso-agente-sentinela',tom:'esmeralda',nome:'Sentinela',icone:BellRing,rota:'/app/agentes/sentinela',descricao:'Acompanhe publicações, mensagens disponíveis e prazos dos seus processos.',acao:'Ver acompanhamento',modo:'Acompanhamento'},
 {id:'radar',recurso:'recurso-agente-radar',tom:'ciano',nome:'Radar de oportunidades',icone:Radar,rota:'/app/agentes/radar',descricao:'Oportunidades encontradas para o perfil das suas empresas.',acao:'Ver oportunidades',modo:'Busca diária'},
 {id:'cotador',recurso:'recurso-agente-cotador',tom:'ambar',nome:'Estudo de preços',icone:Calculator,rota:'/app/agentes/cotador',descricao:'Pesquise referências de mercado e compare os preços dos itens.',acao:'Pesquisar preços',modo:'Por processo'},
 {id:'fornecedores-ia',tom:'violeta',nome:'Fornecedores com IA',icone:Users,rota:'/app/agentes/fornecedores',descricao:'Quem já vendeu os itens ao governo, com aderência, contatos e pedido de cotação pronto.',acao:'Encontrar fornecedores',modo:'Limite por plano',recurso:'recurso-fornecedores-ia' as const},
 {id:'leitor-editais',recurso:'recurso-agente-leitor',tom:'azul',nome:'Leitor de editais',icone:FileSearch,rota:'#leitor',descricao:'Exigências, documentos e riscos com os trechos usados na análise.',acao:'Analisar edital',modo:'Sob demanda'},
 {id:'juridico',recurso:'recurso-agente-juridico',tom:'rosa',nome:'Jurídico',icone:Gavel,rota:'/app/juridico/impugnacao',descricao:'Consulte peças publicadas e prepare suas minutas para revisão.',acao:'Abrir Jurídico',modo:'Sob demanda'},
 {id:'termometro',recurso:'recurso-agente-termometro',tom:'laranja',nome:'Saúde financeira do órgão',icone:Wallet,rota:'/app/agentes/termometro',descricao:'Consulte a referência financeira oficial do órgão comprador.',acao:'Consultar órgão',modo:'Consulta'},
]

const CHAVE_ANIMACOES = 'lf-animacoes-assistentes-pausadas'

export default function Agentes(){
 const navigate=useNavigate(),[entrada,setEntrada]=useState(''),[erro,setErro]=useState(''),[notificacoes,setNotificacoes]=useState(false)
 const [animacoesPausadas, mudarAnimacoes] = useState(() => {
  try { return localStorage.getItem(CHAVE_ANIMACOES) === '1' } catch { return false }
 })
 function alternarAnimacoes() {
  const pausadas = !animacoesPausadas
  mudarAnimacoes(pausadas)
  try { localStorage.setItem(CHAVE_ANIMACOES, pausadas ? '1' : '0') } catch { /* preferências indisponíveis neste navegador */ }
 }
 const recursos=useRecursos(),estados=useEstadosAgentes()
 // Oculto não renderiza, em breve mostra o cartão sem ação.
 const visiveis=AGENTES.map(a=>({...a,liberacao:recursos.estado(a.recurso)})).filter(a=>a.liberacao!=='oculto')
 const leitorLiberado=recursos.estado('recurso-agente-leitor')==='liberado'
 const sentinelaLiberada=recursos.estado('recurso-agente-sentinela')==='liberado'
 const processos=useLista<Processo>('processos',{porEmpresa:false,habilitado:leitorLiberado})
 const comEdital=(processos.data??[]).filter(p=>p.pncp_controle).slice(0,8)
 const listaEstados=Object.values(estados.data??{}).flatMap(v=>Object.values(v)),falhas=listaEstados.filter(s=>s.estado==='falha'||s.estado==='parado').length,fila=listaEstados.filter(s=>s.estado==='na_fila').length
 function abrir(e:FormEvent){e.preventDefault();if(!leitorLiberado)return;const controle=controleDe(entrada);if(!controle){setErro('Cole o link do edital ou seu número de controle.');return}navigate(rotaLeitor(controle))}
 const alertaFalhas=<Badge cor="amarelo">{falhas} acompanhamento(s) precisam de atenção</Badge>
 return <>
  <CabecalhoPagina titulo="Central de assistentes" descricao="Acompanhamento dos processos, pesquisa e análise em um só lugar." acoes={<div className="flex flex-wrap gap-2">
    <Button className="lf-pausar-assistentes" tamanho="sm" variante="contorno" onClick={alternarAnimacoes}>{animacoesPausadas ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}{animacoesPausadas ? 'Retomar animações' : 'Pausar animações'}</Button>
    <Button tamanho="sm" variante="contorno" onClick={()=>setNotificacoes(true)}><BellRing className="h-4 w-4"/>Notificações</Button>
  </div>}/>
  {estados.isError?<Card className="mb-4 p-3 text-sm">Não foi possível atualizar o estado dos agentes. <button className="underline" onClick={()=>estados.refetch()}>Tentar novamente</button></Card>:falhas>0||fila>0?<div className="mb-4 flex flex-wrap gap-2 text-sm">{falhas>0&&(sentinelaLiberada?<Link to="/app/agentes/sentinela">{alertaFalhas}</Link>:alertaFalhas)}{fila>0&&<Badge cor="azul">{fila} na fila</Badge>}</div>:null}
  <div className="lf-assistentes mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-animacoes={animacoesPausadas ? 'pausadas' : 'ativas'}>{visiveis.map((a,ordem)=>{const deAgente=Object.values(estados.data??{}).map(v=>v[a.id]).filter(Boolean),problemas=deAgente.filter(s=>s.estado==='falha'||s.estado==='parado').length;return <Card key={a.id} data-realca-icone className="flex min-w-0 flex-col gap-3 p-4"><div className="flex items-center gap-3"><IconeAssistente icone={a.icone} tom={a.tom} ordem={ordem}/><div className="min-w-0"><h2 className="font-semibold">{a.nome}</h2><p className="text-xs text-muted-foreground">{a.modo}</p></div></div><p className="flex-1 text-sm text-muted-foreground">{a.descricao}</p>{problemas>0&&<p className="text-xs text-amber-700 dark:text-amber-300">{problemas} processo(s) com pendência</p>}{a.liberacao==='em_breve'?<span className="inline-flex min-h-10 items-center text-sm font-semibold text-muted-foreground">Em breve</span>:a.rota.startsWith('#')?<button className="inline-flex min-h-10 items-center justify-between text-left text-sm font-semibold text-primary" onClick={()=>document.getElementById('leitor')?.scrollIntoView({behavior:'smooth',block:'start'})}>{a.acao}<ArrowRight className="h-4 w-4"/></button>:<Link className="inline-flex min-h-10 items-center justify-between text-sm font-semibold text-primary" to={a.rota}>{a.acao}<ArrowRight className="h-4 w-4"/></Link>}</Card>})}</div>
  {leitorLiberado&&<Card id="leitor" className="scroll-mt-5 space-y-4 p-4"><h2 className="flex items-center gap-2 font-semibold"><FileSearch className="h-5 w-5 text-primary"/>Analisar um edital</h2><form onSubmit={abrir} className="flex flex-col gap-3 sm:flex-row sm:items-end"><div className="min-w-0 flex-1"><Campo rotulo="Link do edital ou número de controle" htmlFor="leitor-entrada" erro={erro}><Input id="leitor-entrada" value={entrada} onChange={e=>{setEntrada(e.target.value);setErro('')}} placeholder="Cole o link da oportunidade"/></Campo></div><Button type="submit">Abrir análise</Button></form>{comEdital.length>0&&<details><summary className="cursor-pointer text-sm font-medium">Escolher entre meus processos ({comEdital.length})</summary><ul className="mt-2 divide-y">{comEdital.map(p=><li key={p.id}><Link className="flex min-w-0 items-center gap-2 py-3 text-sm" to={rotaLeitor(p.pncp_controle!)}><span className="min-w-0 flex-1 truncate">{p.numero?`${p.numero} · `:''}{p.objeto}</span><ArrowRight className="h-4 w-4 shrink-0"/></Link></li>)}</ul></details>}</Card>}
  <Modal aberto={notificacoes} aoFechar={()=>setNotificacoes(false)} titulo="Notificações dos assistentes" largo><PushAgentes/></Modal>
 </>
}
