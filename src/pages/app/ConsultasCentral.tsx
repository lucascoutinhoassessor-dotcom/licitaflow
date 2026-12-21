import {Projecao,type Financeiro} from './ProjecaoCentral'
import {resumirConsultaCentral} from '@/lib/resumoCentralPrivada'
import {perguntarCentral} from '@/lib/centralCanalApi'
import {centralChatAtivo} from '@/lib/centralGate'
import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {supabase} from '@/lib/supabase'
import {Button,Card,Input,Select} from '@/components/ui'
import {formatarDataHora} from '@/lib/format'

const filtros={
 metas:{ativas:'Ativas',dia:'Hoje',semana:'Semana',mes:'Mês'},
 certidoes:{todas:'Todas',vencidas:'Vencidas',a_vencer:'Vencem em até 15 dias',sem_validade:'Sem validade'},
 documentos:{todos:'Todos',habilitacao_juridica:'Habilitação jurídica',qualificacao_tecnica:'Qualificação técnica',declaracao:'Declarações'},
 radar:{abertas:'Recomendações abertas por compatibilidade',amanha:'Encerramento amanhã'},
 tarefas:{hoje:'Minhas tarefas com prazo hoje',atrasadas:'Minhas tarefas atrasadas',pendentes:'Minhas tarefas pendentes'},
 projecoes:{ano:'Recebimentos até dezembro'},
 processos:{parados:'Sem atualização há mais de 7 dias',ativos:'Ativos',proposta:'Proposta',disputa:'Disputa',habilitacao:'Habilitação',recurso:'Recurso'},
 agenda:{hoje:'Hoje',amanha:'Amanhã',proximos_7:'Próximos 7 dias'},
 tarefa:{},funil:{}
}
const nomes={metas:'Metas empresariais',radar:'Radar',tarefas:'Minhas tarefas em processos',projecoes:'Projeção financeira',certidoes:'Certidões',documentos:'Documentos',processos:'Processos',agenda:'Agenda',tarefa:'Criar tarefa',funil:'Adicionar ao funil'}
type Tipo=keyof typeof nomes
type Resultado={financeiro?:Financeiro;estado:string;parcial?:boolean;lista?:Record<string,string|null>[];intencao_id?:string;expira_em?:string;processo?:string;titulo?:string;controle?:string;objeto?:string}
const estados:Record<string,string>={modulo_desligado:'O módulo de metas está desligado.',recorte_nao_disponivel:'Não há recorte por empresa neste módulo.',limite:'Limite de consultas ou prévias atingido.',negada:'Acesso indisponível. Confira a empresa, o plano e suas permissões.',gravada:'Tarefa criada.',adicionada:'Oportunidade adicionada ao funil.',ja_existia:'Já estava no funil.',descartada:'Prévia descartada.',expirada:'Prévia expirada. Gere outra.',fonte_nao_confirmada:'O Radar não confirmou a oportunidade. Atualize os dados antes de tentar novamente.'}
const labels:Record<string,string>={feito:'Realizado',alvo:'Meta',periodo:'Período',processo:'Processo',compatibilidade:'Compatibilidade',uf:'UF',nome:'Nome',titulo:'Título',etapa:'Etapa',tipo:'Tipo',validade:'Validade',quando:'Data',limite:'Prazo',categoria:'Categoria'}
function mostrar(v:string|null){
 if(!v)return 'Sem registro'
 if(/^\d{4}-\d\d-\d\d$/.test(v))return v.split('-').reverse().join('/')
 return /^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v))?formatarDataHora(v):v
}

export function ConsultasCentral({org,empresa,nome}:{org:string;empresa:string;nome:string}){
 const inicial=new URLSearchParams(window.location.search).get('assistente')||''
 const [tipo,selecionar]=useState<Tipo>(Object.prototype.hasOwnProperty.call(nomes,inicial)?inicial as Tipo:'certidoes')
 const [filtro,filtrar]=useState('')
 const [titulo,escrever]=useState('')
 const [r,exibir]=useState<Resultado>()
 const [ocupado,set]=useState(false)
 const [erro,avisar]=useState(false)
 const consultar=(chave:Tipo,valor:string)=>{
   const especial=['radar','projecoes','tarefas'].includes(chave)
   return supabase.rpc(especial?'central_indicadores_painel':'central_'+chave+'_painel',{p_empresa:empresa,p_filtro:valor,p_evento:crypto.randomUUID(),...(especial?{p_indicador:chave}:{})})
 }
 const [pergunta,digitar]=useState('')
 const [mensagens,registrar]=useState<{pergunta:string;texto:string;privada:boolean}[]>([])
 async function conversar(){
   const texto=pergunta.trim()
   if(!texto||ocupado||previa)return
   set(true);avisar(false);exibir(undefined)
   try{
     const resposta=await perguntarCentral(empresa,texto)
     const assunto=resposta.assunto as Tipo
     let mensagem=resposta.texto
     let privada=false
     if(assunto&&Object.prototype.hasOwnProperty.call(nomes,assunto)){
       selecionar(assunto);escrever('')
       const valor=resposta.filtro&&Object.prototype.hasOwnProperty.call(filtros[assunto],resposta.filtro)?resposta.filtro:Object.keys(filtros[assunto])[0]||''
       filtrar(valor)
       if(assunto==='tarefa'||assunto==='funil'){
         mensagem='Escolha o registro abaixo e confira a prévia antes de confirmar.'
       }else{
         const {data,error}=await consultar(assunto,valor)
         if(error)throw error
         exibir(data??{estado:'negada'})
         mensagem=resumirConsultaCentral(assunto,data??{estado:'negada'},nomes[assunto]);privada=true
       }
     }
     registrar(anteriores=>[...anteriores.slice(-4),{pergunta:texto,texto:mensagem,privada}])
     digitar('')
   }catch{avisar(true)}finally{set(false)}
 }
 const acao=tipo==='tarefa'||tipo==='funil'
 const opcoes=useQuery({queryKey:['central-opcoes',org,empresa,tipo],enabled:acao,retry:false,gcTime:0,queryFn:async()=>{
   const consulta=tipo==='tarefa'?supabase.from('processos').select('id,objeto').is('arquivado_em',null).order('created_at',{ascending:false}):
    supabase.from('radar_sugestoes').select('id,objeto').eq('status','nova').is('arquivado_em',null).order('pontuacao',{ascending:false})
   const {data,error}=await consulta.eq('org_id',org).eq('empresa_id',empresa).limit(40)
   if(error)throw error
   return data as {id:string|number;objeto:string}[]
 }})
 const previa=r?.estado==='previa'&&!!r.intencao_id
 async function executar(etapa:'painel'|'prever'|'confirmar'|'descartar'){
   if(ocupado||(!acao&&etapa!=='painel'))return
   set(true);avisar(false)
   if(!previa)exibir(undefined)
   try{
     const parametros=
       {p_empresa:empresa,p_org:org,...(etapa==='prever'?(tipo==='tarefa'?{p_titulo:titulo.trim(),p_processo:filtro}:{p_sugestao:filtro}):
        {p_intencao:r?.intencao_id,...(etapa==='confirmar'?{p_confirmar:true}:{})})}
     const {data,error}=await (etapa==='painel'?consultar(tipo,filtro||Object.keys(filtros[tipo])[0]):supabase.rpc('central_'+tipo+'_'+etapa,parametros))
     if(error)throw error
     exibir(data??{estado:'negada'})
     if(data?.estado==='adicionada')void opcoes.refetch()
   }catch{avisar(true)}finally{set(false)}
 }
 return <Card className="space-y-3 p-4">
   <h2 className="font-semibold">Assistente · {nome}</h2>
   <p className="text-sm">As informações desta consulta ficam no painel. Cada ação exige sua confirmação.</p>
   <div aria-live="polite" className="space-y-3 text-sm">
    {mensagens.map((m,i)=><div key={i} className="space-y-2 break-words">
     <p className="ml-6 rounded-xl bg-primary/10 p-3">{m.pergunta}</p>
     <p className="whitespace-pre-wrap">{m.privada?m.texto:m.texto.split(/(https:\/\/[^\s]+)/g).map((x,j)=>/^https:\/\/(?:licitaforce\.com\.br|pncp\.gov\.br)\/app\//.test(x)?<a key={j} className="text-primary underline" href={x} target="_blank" rel="noopener noreferrer">Abrir no {x.includes('pncp.gov.br')?'PNCP':'LicitaForce'}</a>:x)}</p>
    </div>)}
   </div>
   {centralChatAtivo()&&<><form className="flex flex-col gap-2 sm:flex-row" onSubmit={e=>{e.preventDefault();void conversar()}}>
    <Input aria-label="Perguntar ao assistente" placeholder="O que você quer consultar?" value={pergunta} maxLength={1200} disabled={ocupado||previa} onChange={e=>digitar(e.target.value)}/>
    <Button type="submit" disabled={!pergunta.trim()||ocupado||previa}>Perguntar</Button>
   </form>
   <p className="text-xs text-muted-foreground">O chat exige autorização do Master. Evite enviar dados pessoais ou sigilosos.</p></>}
   <Select aria-label="Ferramenta" value={tipo} disabled={ocupado||previa} onChange={e=>{selecionar(e.target.value as Tipo);filtrar('');escrever('');exibir(undefined);avisar(false)}}>
    {Object.entries(nomes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </Select>
   <Select aria-label="Filtro ou registro" value={filtro||Object.keys(filtros[tipo])[0]||''} disabled={ocupado||previa} onChange={e=>{filtrar(e.target.value);exibir(undefined)}}>
    {acao?<><option value="">{opcoes.isError?'Falha ao carregar registros':opcoes.isLoading?'Carregando…':tipo==='tarefa'?'Selecione um processo':'Selecione uma recomendação do Radar'}</option>
    {opcoes.data?.map(o=><option key={o.id} value={o.id}>{o.objeto?.slice(0,110)}</option>)}</>:Object.entries(filtros[tipo]).map(([k,v])=><option key={k} value={k}>{v}</option>)}
   </Select>
   {tipo==='tarefa'&&<Input aria-label="Título da tarefa" placeholder="Título da tarefa" value={titulo} maxLength={120} disabled={ocupado||previa} onChange={e=>escrever(e.target.value)}/>}
   {previa?<div className="space-y-2 rounded-xl border p-3">
     <strong>{r.titulo||r.controle}</strong><p>{r.processo||r.objeto}</p>
     <p>Confirme até {formatarDataHora(r.expira_em!)}</p>
     <div className="flex flex-wrap gap-2"><Button disabled={ocupado} onClick={()=>void executar('confirmar')}>Confirmar {tipo==='tarefa'?'tarefa':'inclusão'}</Button>
     <Button variante="contorno" disabled={ocupado} onClick={()=>void executar('descartar')}>Descartar</Button></div>
   </div>:<Button disabled={ocupado||acao&&(!filtro||tipo==='tarefa'&&!titulo.trim())} onClick={()=>void executar(acao?'prever':'painel')}>{acao?'Ver prévia':'Consultar'}</Button>}
   <div aria-live="polite" className="space-y-2 break-words text-sm">
    {erro&&<p>Não foi possível confirmar o resultado. Confira o módulo antes de iniciar outra ação.</p>}
    {r&&!previa&&(r.estado==='consultado'?<>
     {r.financeiro?<Projecao dados={r.financeiro} filial/>:r.lista?.length?r.lista.map((linha,i)=><div key={i} className="rounded-lg border p-3">{Object.entries(linha).filter(([k])=>Object.prototype.hasOwnProperty.call(labels,k)).map(([k,v])=><p key={k}><strong>{labels[k]}</strong> · {mostrar(v)}</p>)}</div>):<p>Nenhum registro para esse filtro.</p>}
     {r.parcial&&<p>Exibindo os primeiros 20 registros.</p>}
    </>:<p>{estados[r.estado]||'Resultado não confirmado. Confira o módulo.'}</p>)}
   </div>
 </Card>
}
