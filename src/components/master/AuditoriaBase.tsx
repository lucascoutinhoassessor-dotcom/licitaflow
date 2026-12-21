import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Aviso, Button, Input, Select } from '@/components/ui'
import { formatarDataHora as hora } from '@/lib/format'
import { MODALIDADES } from '@/lib/filtrosOportunidades'
import { supabase } from '@/lib/supabase'
import type { EstadoTurso, RotinasStatus } from '@/lib/rotinas'

export default function AuditoriaBase({dados,turso}:{dados:RotinasStatus['coleta'];turso?:EstadoTurso}) {
  const [periodo, setPeriodo] = useState('')
  const [modalidade, setModalidade] = useState('6')
  const [intervalo,setIntervalo] = useState('5')
  const qc = useQueryClient()
  const acao = useMutation({
    mutationFn:async (operacao:string) => {
      if (operacao==='desertos') {
        const {data,error}=await supabase.rpc('master_reprocessar_desertos')
        if (error) throw new Error('Não foi possível retomar as verificações.')
        return `${data} verificações voltaram à fila.`
      }
      const {data}=await supabase.auth.getSession()
      const r=await fetch('/api/oportunidades?acao=turso-reparo',{method:'POST',
        headers:{Authorization:`Bearer ${data.session?.access_token}`,'Content-Type':'application/json'},
        body:JSON.stringify({operacao,periodo,modalidade:Number(modalidade),intervalo:Number(intervalo)})})
      if (!r.ok) throw new Error((await r.json()).error)
      return 'Recuperação histórica atualizada.'
    },
    onSuccess:msg=>toast.success(msg),
    onError:e=>toast.error(e.message),
    onSettled:()=>Promise.all(['master-rotinas','turso-situacao'].map(key=>qc.invalidateQueries({queryKey:[key]}))),
  })
  const a=turso?.auditoria, r=turso?.reparo, c=turso?.cobertura
  const rodando=r && r.estado!=='concluido'
  return <section className="mb-5 space-y-3 rounded-lg border p-4 text-sm">
    <h3 className="font-semibold">Cobertura e recuperação de dados</h3>
    {!dados && <Aviso>Diagnóstico de filas indisponível. Verifique a atualização do banco.</Aviso>}
    {!!dados?.alertas.length && <Aviso><ul>{dados.alertas.map(x=><li key={x}>{x}</li>)}</ul></Aviso>}
    {dados && <p>PostgreSQL · {(dados.bytes/1048576).toFixed(1)} MiB {dados.limite ? `de ${(dados.limite/1048576).toFixed(0)} MiB` : '· limite não configurado'}</p>}
    {turso?.cota && <p>Turso · consumo estimado do ciclo em leituras {(100*turso.cota.usoLeituras).toFixed(1)}% e escritas {(100*turso.cota.usoEscritas).toFixed(1)}% · {turso.cota.nivel}</p>}
    <h4 className="font-medium">Editais do PNCP</h4>
    {a ? <>
      <p>Última tentativa em {hora(a.tentativa)} · última página final de uma modalidade em {hora(a.sucesso)} · última gravação em {hora(a.escrita)} · publicação mais recente observada em {hora(a.ultimaPublicacao)}</p>
      <p className="text-xs text-muted-foreground">Leituras acumuladas em {a.dia.split('-').reverse().join('/')} (Brasília). O mesmo edital pode ser consultado várias vezes. Duplicados são repetições na mesma página.</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.entries(a.hoje).map(([k,n])=><div key={k} className="rounded bg-muted/50 p-2"><dt className="text-xs capitalize">{({requisicoes:'requisições',invalidos:'inválidos'} as Record<string,string>)[k]??k}</dt><dd className="font-semibold tabular-nums">{n.toLocaleString('pt-BR')}</dd></div>)}</dl>
      {c && <p>Itens disponíveis para {c.com.toLocaleString('pt-BR')} de {c.total.toLocaleString('pt-BR')} editais com prazo em até 30 dias · medição de {hora(c.em)}</p>}
      <details><summary className="cursor-pointer font-medium">Modalidades e últimas falhas</summary>
        <ul className="my-2 space-y-1">{MODALIDADES.map(([id,nome])=>{
          const m=a.modalidades[id]
          const cursor=turso?.cursores?.find(x=>x.modalidade===Number(id))
          return <li key={id}>{nome} · {m?`página ${m.pagina} (${m.total} na fonte), último fim de lista em ${hora(m.fim)}`:'sem leitura confirmada'} · histórico {cursor ? cursor.cursor??'pendente':'fora do escopo'}</li>
        })}</ul>
        <p className="text-xs text-muted-foreground">O histórico indica dia de publicação, próxima página e total de páginas conhecido.</p>
        {a.incidentes.map((x,i)=><p key={i}>{hora(x.em)} · {x.etapa} · {x.tipo}</p>)}
      </details>
    </> : <p>Sem telemetria confirmada do coletor.</p>}
    {dados && <details open={dados.alertas.length>0}><summary className="cursor-pointer font-medium">Filas do índice de reserva e das cargas parciais</summary>
      <ul className="divide-y">{dados.filas.map(f=><li key={f.tipo} className="py-2">{f.tipo} · {f.pendentes} pendentes · {f.erros} com erro, incluindo {f.esgotados} encerradas com erro
        <p className="text-xs text-muted-foreground">Tentativa em {hora(f.tentativa)} · conclusão sem erro em {hora(f.sucesso)}</p>
        {f.tipo==='desertos' && f.esgotados>0 && <Button tamanho="sm" variante="contorno" carregando={acao.isPending} onClick={()=>acao.mutate('desertos')}>Retomar até 10 falhas temporárias</Button>}
      </li>)}
      {dados.cargas.map(f=><li key={f.base} className="py-2">{f.base} · {f.automatico?'automática':'pausada'} · {f.pendentes} pendentes · {f.falhas} falhas em 24 h
        <p className="text-xs text-muted-foreground">Tentativa em {hora(f.tentativa)} · confirmação em {hora(f.confirmada)} · dados até {f.atualizado_ate??'data desconhecida'}</p></li>)}</ul>
    </details>}
    <h4 className="font-medium">Recuperar publicações no Turso</h4>
    <p className="text-xs text-muted-foreground">Uma página por rodada dentro da cota. Período limitado aos últimos três anos até ontem. Pausar mantém o progresso.</p>
    {r && <p role="status">{r.periodo} · modalidade {r.modalidade} · {r.estado} · {r.paginas} páginas processadas · {r.gravados} gravações · {r.falhas} falhas seguidas {r.tentarEm && r.estado==='pendente' && `· nova tentativa a partir de ${hora(r.tentarEm)}`}</p>}
    {rodando ? <Button tamanho="sm" variante="contorno" carregando={acao.isPending} onClick={()=>acao.mutate(r.estado==='pendente'?'pausar':'retomar')}>{r.estado==='pendente'?'Pausar recuperação':'Retomar recuperação'}</Button> :
      <div className="flex flex-wrap items-end gap-2">
        <label>Mês ou ano<Input placeholder="AAAA-MM ou AAAA" maxLength={7} value={periodo} onChange={e=>setPeriodo(e.target.value)} /></label>
        <label>Modalidade<Select value={modalidade} onChange={e=>setModalidade(e.target.value)}>{MODALIDADES.filter(([id])=>!['8','9'].includes(id)).map(([id,n])=><option key={id} value={id}>{n}</option>)}</Select></label>
        <label>Intervalo mínimo<Select value={intervalo} onChange={e=>setIntervalo(e.target.value)}>{[1,5,15,30,60].map(i=><option key={i} value={i}>{i} min</option>)}</Select></label>
        <Button tamanho="sm" disabled={!turso?.coletaAgendada || !/^20\d{2}(-\d{2})?$/.test(periodo)} carregando={acao.isPending} onClick={()=>acao.mutate('iniciar')}>Agendar recuperação</Button>
      </div>}
    <Link className="inline-block text-primary underline" to="/master/integracoes">Sincronizar editais, homologações ou PCA e consultar o histórico</Link>
  </section>
}
