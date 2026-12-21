import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { Badge, Button, Card } from '@/components/ui'
import { supabase } from '@/lib/supabase'

type Base = 'homologadas' | 'pca'
type Rodada = { estado:'na_fila'|'em_andamento'|'concluida'|'falhou'; solicitado_em:string; motivo:string|null; encerrado_em?:string|null }
type Pedido = Rodada & { id:string; origem:'manual'|'automatica' }
type Janela = { hora:1|7|10|13|16|19|22; pedido:Rodada|null; sem_registro:'ainda_nao'|'agenda_pausada'|'nenhum_pedido'|null }
type Historico = { dia:string; hoje:string; bases:{ base:Base; automaticas:Janela[]; manuais:Rodada[] }[] }
type Status = { base:Base; automatico:boolean; worker_disponivel:boolean; ultimo_sucesso:string|null; atualizado_ate:string|null; linhas:number|null; pedido:Pedido|null }
type Resposta = {acao:'agendada'|'ja_na_fila'|'aguarde'|'indisponivel'|'processada'|'ocupada_outra'; tentar_em?:string; pedido?:string}
const CHAVE = ['master-dados-mercado-carga']
const CHAVE_HISTORICO = ['master-dados-mercado-historico']
const NOMES:Record<Base,string> = {homologadas:'Compras homologadas',pca:'Contratações futuras'}
const HORARIOS = '7h, 10h, 13h, 16h, 19h, 22h e 1h da madrugada, horário de Brasília (a de 1h aparece no dia em que acontece)'
const ALCANCE:Record<Base,string> = {
  homologadas:'Atualiza os quadros do panorama na abertura da Análise de mercado. A análise por item já consulta o Compras.gov na hora.',
  pca:'Atualiza a busca por produto ou serviço em Contratações futuras. A busca por órgão já consulta o PNCP na hora.',
}
const MENSAGENS:Record<Pedido['estado'],string> = {
  na_fila:'Pedido na fila.', em_andamento:'Carga em andamento.', concluida:'Carga validada e disponível.',
  falhou:'A rodada não foi concluída. A última versão válida foi mantida.',
}

const formatarDataHora=(v:string)=>new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})
const formatarEmBrasilia=(v:string)=>new Date(v).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const descreverRodada = (p:Rodada) => p.estado === 'concluida'
  ? (p.motivo === 'sem_alteracao' ? 'Concluída, sem dados novos' : 'Concluída, nova versão validada')
  : p.estado === 'falhou' ? (p.motivo === 'fonte' ? 'Falhou: fonte indisponível' : p.motivo === 'expirou' ? 'Falhou: rodada expirou' : 'Falhou na validação')
  : p.estado === 'na_fila' ? 'Na fila' : 'Em andamento'
const janelaSemPedido:Record<NonNullable<Janela['sem_registro']>,string> = {
  ainda_nao:'Horário ainda não chegou', agenda_pausada:'Sem registro · agenda pausada', nenhum_pedido:'Sem rodada registrada',
}

function HistoricoBase({ h }: { h:Historico['bases'][number] }) {
  return <section className="space-y-2 border-t pt-3 text-xs" aria-label={`Histórico de rodadas: ${NOMES[h.base]}`}>
    <h4 className="font-semibold">Rodadas automáticas</h4>
    <ul className="space-y-1">
      {h.automaticas.map(j=><li key={j.hora} className="grid grid-cols-[2.3rem_1fr] gap-x-1">
        <span className="font-semibold tabular-nums">{j.hora}h</span>
        <span>{j.pedido ? <>{descreverRodada(j.pedido)}{j.pedido.encerrado_em && ` às ${formatarEmBrasilia(j.pedido.encerrado_em)}`}</>
          : janelaSemPedido[j.sem_registro ?? 'nenhum_pedido']}</span>
      </li>)}
    </ul>
    <h4 className="pt-2 font-semibold">Rodadas manuais</h4>
    {h.manuais.length ? <ul className="space-y-1">{h.manuais.map((m,i)=><li key={`${m.solicitado_em}-${i}`}>
      Pedido às {formatarEmBrasilia(m.solicitado_em)} · {descreverRodada(m)}{m.encerrado_em && ` às ${formatarEmBrasilia(m.encerrado_em)}`}
    </li>)}</ul> : <p>Nenhuma rodada manual registrada neste dia.</p>}
  </section>
}

function CargaMercadoLinha({ base,status,historico,statusAntigo=false }: {base:Base;status?:Status;historico?:Historico['bases'][number];statusAntigo?:boolean}) {
  const query = useQueryClient()
  const pedir = useMutation({
    mutationFn:async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) throw new Error('Entre no Master antes de solicitar a atualização.')
      const r = await fetch('/api/mercado?acao=carga',{method:'POST',headers:{
        Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json',
      },body:JSON.stringify({base}),signal:AbortSignal.timeout(115_000)})
      if (!r.ok) throw new Error('Não foi possível confirmar a atualização. Confira o estado da rodada abaixo.')
      return await r.json() as Resposta
    },
    onSettled:()=>Promise.all([query.invalidateQueries({queryKey:CHAVE}),query.invalidateQueries({queryKey:CHAVE_HISTORICO})]),
  })
  const p = status?.pedido
  const ocupado = p?.estado==='na_fila'||p?.estado==='em_andamento'
  const a=pedir.data?.acao
  const preparando=a==='agendada' && !!pedir.data?.pedido && p?.id!==pedir.data.pedido
  const espera=a==='aguarde' && !!pedir.data?.tentar_em && Date.parse(pedir.data.tentar_em)>Date.now()
  return <div className="min-w-0 space-y-2 rounded-lg border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{NOMES[base]}</h3>
      <Badge cor={status?.automatico&&status.worker_disponivel&&status.atualizado_ate&&Date.now()-Date.parse(status.atualizado_ate)<3*86400000&&p?.estado!=='falhou'?'verde':'amarelo'}>
        {!status ? 'Agenda não confirmada' : !status.automatico ? 'Automática pausada' : status.worker_disponivel ? 'Automática ativa' : 'Agenda ligada · coletor sem sinal recente'}
      </Badge>
    </div>
    <p className="text-xs">{ALCANCE[base]}</p>
    {status?.atualizado_ate && Date.now()-Date.parse(status.atualizado_ate)>3*86400000 && <p role="status" className="text-sm font-medium">Atualização atrasada no recorte parcial. O horário da execução não indica até quando há dados.</p>}
    <p className="text-xs text-muted-foreground">{status?.ultimo_sucesso
      ? `Última versão publicada pelo coletor: ${formatarDataHora(status.ultimo_sucesso)}.${status.atualizado_ate ? ` Dados até ${status.atualizado_ate.split('-').reverse().join('/')}.` : ''}`
      : 'Ainda não houve publicação de uma nova versão por este coletor. O recorte já publicado continua disponível. Uma consulta sem dados novos não muda a versão.'}</p>
    <Button tamanho="sm" type="button" aria-label={`Atualizar base agora: ${NOMES[base]}`} carregando={pedir.isPending}
      disabled={!status || statusAntigo || ocupado || preparando || pedir.isPending || espera} onClick={()=>pedir.mutate()}>
      <RefreshCw className="h-4 w-4" aria-hidden="true" /> Atualizar base agora
    </Button>
    <div role="status" className="space-y-1 text-xs text-muted-foreground">
      {!status && <p>Indisponível até que o coletor separado esteja conectado.</p>}
      {p && <p>{p.estado==='concluida' && p.motivo==='sem_alteracao' ? 'Consulta concluída sem alterações no recorte consultado. A base foi mantida.'
        : p.estado==='concluida' ? 'Carga validada e disponível. As telas mostram a versão nova em até 3 minutos.' : MENSAGENS[p.estado]} {p.origem==='manual'?'Manual':'Automática'} · {formatarDataHora(p.solicitado_em)}</p>}
      {status?.linhas != null && <p>Registros na versão ativa: {status.linhas.toLocaleString('pt-BR')}.</p>}
      {a==='ocupada_outra' && <p>A outra base está sendo atualizada. Tente novamente em instantes.</p>}
      {a==='ja_na_fila' && <p>Já existe uma atualização em curso. Nenhum pedido duplicado foi criado.</p>}
      {preparando && <p>Pedido registrado, aguardando o coletor.</p>}
      {a==='indisponivel' && <p>Nenhum pedido foi criado: o coletor está indisponível.</p>}
      {espera && <p>Aguarde até {formatarDataHora(pedir.data!.tentar_em!)} para solicitar outra atualização.</p>}
      {pedir.isError && <p className="text-destructive" role="alert">{pedir.error.message}</p>}
    </div>
    {historico && <HistoricoBase h={historico} />}
  </div>
}

export default function AtualizacaoDadosMercado() {
  const [dia,setDia] = useState('')
  const h=useQuery({
    queryKey:[...CHAVE_HISTORICO,dia],retry:false,queryFn:async()=>{
      const {data,error}=await supabase.rpc('admin_dados_mercado_historico',{p_dia:dia||null})
      if(error||!Array.isArray(data?.bases)||!data?.dia||!data?.hoje)throw new Error('Histórico de rodadas indisponível no momento.')
      return data as Historico
    },
    refetchInterval:()=>dia ? false : 60_000,
  })
  const q=useQuery({
    queryKey:CHAVE,retry:false,queryFn:async()=>{
      const {data,error}=await supabase.rpc('admin_dados_mercado_status')
      if(error||!Array.isArray(data?.bases))throw new Error('Ainda não foi possível consultar o coletor de mercado.')
      return data as {bases:Status[]}
    },
    refetchInterval:({state})=>state.data?.bases.some(b=>b.pedido?.estado==='na_fila'||b.pedido?.estado==='em_andamento')?10000:60000,
  })
  return <Card className="mb-6 space-y-3 p-5">
    <h2 className="font-semibold">Base da Análise de mercado</h2>
    <p className="text-sm text-muted-foreground">
      Homologações às {HORARIOS}. PCA às 7h03, 10h03, 13h03, 16h03 e 19h03. O botão antecipa a próxima rodada. A base permanece igual quando não há mudança confirmada.
    </p>
    <p className="text-xs text-muted-foreground">
      Este botão não mexe em Oportunidades (coletor próprio, de hora em hora, no card “Catálogo de oportunidades”), no Histórico de preços
      (consulta ao vivo) nem na Análise de empresas (arquivo publicado com o site e derrotas carregadas aos domingos).
    </p>
    {q.isError && <p className="text-xs text-muted-foreground" role="alert">{q.error.message} {q.data && 'Exibindo o último estado confirmado; aguarde a reconexão antes de atualizar.'} <button type="button" className="underline" onClick={()=>q.refetch()}>Tentar novamente</button></p>}
    {h.data?.hoje && <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>Rodadas do dia (horário de Brasília)</span>
      <input type="date" aria-label="Dia das rodadas" className="min-w-0 rounded border bg-card px-2 py-1"
        value={dia||h.data.dia} min={new Date(Date.parse(h.data.hoje)-29*86400000).toISOString().slice(0,10)} max={h.data.hoje}
        onChange={e=>setDia(e.target.value===h.data.hoje?'':e.target.value)} />
    </label>}
    {h.isError && <p className="text-xs text-muted-foreground" role="alert">{h.error.message} <button type="button" className="underline" onClick={()=>{if(dia)setDia('');else void h.refetch()}}>Tentar novamente</button></p>}
    {h.isLoading && <p className="text-xs text-muted-foreground" role="status">Consultando histórico de rodadas.</p>}
    <div className="grid gap-3 md:grid-cols-2">{(Object.keys(NOMES) as Base[]).map(b=><CargaMercadoLinha key={b} base={b}
      status={q.data?.bases.find(x=>x.base===b)} statusAntigo={q.isError} historico={h.data?.bases.find(x=>x.base===b)}/>)}</div>
  </Card>
}
