import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight, ArrowUpRight, Clock3, Info, Layers, MapPin, Package, RefreshCw, Sparkles, Target, Wrench } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/providers/AuthProvider'
import { useOrg } from '@/providers/OrgProvider'
import { diaBrasilia } from '@/lib/resumoEditais'
import { atrasoResumo, buscarResumoSeguro, chaveResumo, ErroResumo, horaResumo, incorporarResumo, intervaloResumo, lerPerfilResumo, maxIdadeResumo, modsResumo, portaisResumo, podeRetentarResumo, respeitaPausaResumo, type Indicador, type ResumoLocal } from '@/lib/resumoEditaisResiliente'
import { cn } from '@/lib/utils'
import ItensPublicadosHojeLista from './ItensPublicadosHojeLista'
import { lerPaginaItensPublicadosHoje } from '@/lib/itensPublicadosHoje'

const destino=(filtro='')=>'/app/oportunidades?publicadas=hoje'+(filtro?'&'+filtro:'')
const numero=(n:number|undefined)=>n===undefined?'—':n.toLocaleString('pt-BR')
// A métrica legada abremHoje usa o encerramento do recebimento de propostas, não a sessão.
const rotuloPrazosHoje=(n:number|undefined)=>n===undefined?'— Prazos de propostas que terminam hoje':
  n===1?'1 prazo de propostas termina hoje':`${numero(n)} prazos de propostas terminam hoje`
const compacto=(v:number)=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL',notation:'compact',maximumFractionDigits:1})
const foco='focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

function useRelogioBrasilia(){
  const [agora,setAgora]=useState(Date.now)
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>
    const atualizar=()=>{clearTimeout(timer);const t=Date.now();setAgora(t);timer=setTimeout(atualizar,intervaloResumo(t))}
    atualizar()
    document.addEventListener('visibilitychange',atualizar)
    window.addEventListener('focus',atualizar)
    return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',atualizar);window.removeEventListener('focus',atualizar)}
  },[])
  return agora
}
function Cartao({to,className,children}:{to?:string;className:string;children:ReactNode}){
  return to?<Link to={to} className={cn(className,foco)}>{children}</Link>:<div className={className}>{children}</div>
}

type PermissoesLinks={publicacao:boolean;uf:boolean;tipo:boolean;valor:boolean}
export default function ResumoEditaisHoje({termos='',modalidades=[],portais=[],links,erroRecorte=false,className}:{termos?:string;modalidades?:string[]|null;portais?:string[]|null;links?:PermissoesLinks;erroRecorte?:boolean;className?:string}){
  const {user}=useAuth()
  const {org,empresa}=useOrg()
  const qc=useQueryClient()
  const relogio=useRelogioBrasilia()
  // O relógio de React também acorda na virada mesmo que a página fique aberta.
  const agora=Math.max(relogio,Date.now())
  const dia=diaBrasilia(new Date(agora))
  const mods=modsResumo(modalidades), ports=portaisResumo(portais)
  const chave=chaveResumo(user?.id,org?.id,empresa?.id,dia,'',mods,ports)
  const chavePerfil=['perfil',...chaveResumo(user?.id,org?.id,empresa?.id,dia,termos,mods,ports)] as const
  const pronto=!!user&&!!org&&!org.suspensa&&modalidades!==null&&portais!==null
  const lerSessao=async()=>{
    const {data,error}=await supabase.auth.getSession()
    if(error&&(!error.status||error.status>=500))throw new ErroResumo('temporario')
    return !error&&data.session?{id:data.session.user.id,token:data.session.access_token}:null
  }
  const q=useQuery<ResumoLocal>({
    queryKey:chave,enabled:pronto,staleTime:60_000,gcTime:6*60*60_000,
    refetchInterval:query=>query.state.error instanceof ErroResumo&&query.state.error.tipo==='sessao'?false
      :query.state.error||query.state.data?.indisponiveis.length||query.state.data?.cacheAtrasado
        ?Math.max(60_000,query.state.error instanceof ErroResumo?query.state.error.tentarDepois:0):5*60_000,
    retry:podeRetentarResumo,retryDelay:atrasoResumo,
    refetchOnWindowFocus:respeitaPausaResumo,refetchOnReconnect:respeitaPausaResumo,refetchOnMount:respeitaPausaResumo,
    queryFn:async({signal})=>{
      const raw=await buscarResumoSeguro({usuario:user!.id,org:org!.id,dia,termos:'',mods,portais:ports,signal,sessao:lerSessao})
      return incorporarResumo(raw,dia,false,qc.getQueryData<ResumoLocal>(chave))
    },
  })
  const qp=useQuery<ReturnType<typeof lerPerfilResumo>>({
    queryKey:chavePerfil,enabled:pronto&&!!termos.trim(),staleTime:60_000,gcTime:6*60*60_000,
    refetchInterval:query=>query.state.error instanceof ErroResumo&&query.state.error.tipo==='sessao'?false
      :query.state.error?Math.max(60_000,query.state.error instanceof ErroResumo?query.state.error.tentarDepois:0):5*60_000,
    retry:false,
    refetchOnWindowFocus:respeitaPausaResumo,refetchOnReconnect:respeitaPausaResumo,refetchOnMount:respeitaPausaResumo,
    queryFn:async({signal})=>lerPerfilResumo(await buscarResumoSeguro({usuario:user!.id,org:org!.id,dia,termos,mods,portais:ports,signal,sessao:lerSessao,soPerfil:true}),dia),
  })
  if(!user||!org||org.suspensa)return null
  const sessaoFalhou=q.error instanceof ErroResumo&&q.error.tipo==='sessao'
  const s=pronto&&!sessaoFalhou&&q.data?.dia===dia?q.data:undefined
  const ind=s?.indicadores
  const n=ind?.editais?.valor, nItens=ind?.itens?.valor, detalhes=ind?.editaisComItens?.valor
  const pausado=!!s?.pausadoAte&&Date.parse(s.pausadoAte)>agora
  const antigo=!!s&&(!s.atualizadoEm||agora-Date.parse(s.atualizadoEm)>maxIdadeResumo)
  const parcialConhecido=n!==undefined&&detalhes!==undefined&&detalhes<n
  const parcial=!!s&&(s.cargaCompleta===false||parcialConhecido)
  const falhou=erroRecorte||q.isError||q.fetchStatus==='paused'
  const manterUltimo=!!s&&(falhou||s.cacheAtrasado||antigo)
  const estado=!pronto?(erroRecorte?'Filtros indisponíveis':'Preparando filtros'):!s?(falhou?'Atualização indisponível':'Carregando'):manterUltimo?'Últimos dados disponíveis'
    :pausado?'Coleta pausada':s.indisponiveis.length?'Indicadores parciais':parcial?'Em coleta':'Dados disponíveis'
  const atualizando=pronto&&(q.isFetching||q.isPending&&!falhou)
  const retentarDepois=q.error instanceof ErroResumo&&q.error.tentarDepois>0?q.errorUpdatedAt+q.error.tentarDepois:0
  const perfilSessaoFalhou=qp.error instanceof ErroResumo&&qp.error.tipo==='sessao'
  const dadosPerfil=pronto&&!sessaoFalhou&&!perfilSessaoFalhou&&qp.data?.valor.data===dia?qp.data:undefined
  const perfilAtual=!!dadosPerfil&&!qp.isError&&qp.fetchStatus!=='paused'&&!!dadosPerfil.hora&&agora-Date.parse(dadosPerfil.hora)<=maxIdadeResumo
  const textoPerfil=dadosPerfil?(perfilAtual?undefined:'Último dado: '+horaResumo(dadosPerfil.hora!))
    :pronto&&qp.isFetching?'Consultando…':'Temporariamente indisponível'
  const podeAtualizarPrincipal=pronto&&!q.isFetching&&q.fetchStatus!=='paused'&&agora>=retentarDepois
  const podeAtualizarPerfil=pronto&&!!termos.trim()&&qp.fetchStatus==='idle'&&respeitaPausaResumo({state:{error:qp.error,errorUpdatedAt:qp.errorUpdatedAt}})
  const podeAtualizar=erroRecorte||podeAtualizarPrincipal||podeAtualizarPerfil
  const atualizar=()=>{
    if(erroRecorte)void qc.refetchQueries({queryKey:['modulos-org',org.id],exact:true,type:'active'},{cancelRefetch:false})
    else {
      if(podeAtualizarPrincipal)void q.refetch({cancelRefetch:false})
      if(podeAtualizarPerfil)void qp.refetch({cancelRefetch:false})
    }
  }
  const disponivel=(campo:Indicador)=>!!ind?.[campo]&&!manterUltimo&&!pausado&&!s?.indisponiveis.includes(campo)
  const podeLink=(campo:Indicador)=>{
    if(!disponivel(campo)||links?.publicacao===false)return false
    if(campo==='ufs')return links?.uf!==false
    if(campo==='servicos'||campo==='materiais')return links?.tipo!==false
    if(campo==='ate50mil'||campo==='ate250mil'||campo==='acima250mil')return links?.valor!==false
    return true
  }
  const estadoCampo=(campo:Indicador)=>{
    const d=ind?.[campo]
    if(d&&(manterUltimo||s?.indisponiveis.includes(campo)))return d.hora?'Último dado: '+horaResumo(d.hora):'Último dado sem horário confirmado'
    if(!d)return atualizando?'Consultando…':'Temporariamente indisponível'
    return undefined
  }
  const msg=(campo:Indicador,classe='text-xs text-muted-foreground')=>{
    const t=estadoCampo(campo);return t?<p className={classe}>{t}</p>:null
  }
  const perfil=dadosPerfil?.valor, ufs=ind?.ufs?.valor
  const linkPerfil=perfilAtual&&links?.publicacao!==false
  const escopoItens=[user.id,org.id,empresa?.id??'',dia,mods,ports]
  const carregarItens=async(cursor:string|null,signal:AbortSignal)=>{
    const raw=await buscarResumoSeguro({usuario:user.id,org:org.id,dia,termos:'',mods,portais:ports,signal,sessao:lerSessao,paginacaoItens:{cursor}})
    return lerPaginaItensPublicadosHoje(raw,dia)
  }
  const blocos=[
    {k:'servicos',nome:'Licitações de serviços',filtro:'tipo=servicos',Icone:Wrench,cor:'from-emerald-500/20 to-emerald-500/5 border-emerald-500/25'},
    {k:'materiais',nome:'Licitações de materiais',filtro:'tipo=materiais',Icone:Package,cor:'from-sky-500/20 to-sky-500/5 border-sky-500/25'},
    {k:'ate50mil',nome:'Até R$ 50 mil',filtro:'faixa=ate50mil',Icone:null,cor:'from-amber-500/20 to-amber-500/5 border-amber-500/25'},
    {k:'ate250mil',nome:'R$ 50 mil a R$ 250 mil',filtro:'faixa=ate250mil',Icone:null,cor:'from-indigo-500/20 to-indigo-500/5 border-indigo-500/25'},
    {k:'acima250mil',nome:'Acima de R$ 250 mil',filtro:'faixa=acima250mil',Icone:null,cor:'from-rose-500/20 to-rose-500/5 border-rose-500/25'},
  ] as const
  return <section aria-labelledby="resumo-editais-titulo" aria-busy={q.isFetching} className={cn('min-w-0 overflow-hidden rounded-3xl border bg-card text-card-foreground shadow-sm',className)}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 sm:px-6">
      <div><h2 id="resumo-editais-titulo" className="text-lg font-semibold tracking-tight sm:text-xl">Hoje nas licitações</h2>
        <p className="text-sm text-muted-foreground">Publicações de {dia.split('-').reverse().join('/')} em todo o Brasil.</p></div>
      <div className="flex items-center gap-2">
        <span role="status" className={cn('rounded-full px-2.5 py-1 text-xs font-medium',falhou||manterUltimo||pausado||s?.indisponiveis.length?'bg-amber-500/10 text-amber-700 dark:text-amber-300':'bg-muted text-muted-foreground')}>{estado}</span>
        <button type="button" disabled={!podeAtualizar} onClick={atualizar} aria-label="Atualizar panorama de licitações" title="Atualizar" className={cn('inline-flex h-9 w-9 items-center justify-center rounded-full border hover:bg-muted disabled:opacity-50',foco)}><RefreshCw className={cn('h-4 w-4',q.isFetching&&'animate-spin')}/></button>
      </div>
    </div>
    <div className="grid gap-4 p-5 sm:p-6 md:grid-cols-2">
      <div className="flex min-h-48 flex-col justify-between overflow-hidden rounded-2xl border border-sky-400/20 bg-gradient-to-br from-slate-950 via-slate-900 to-sky-950 p-5 text-white">
        <Cartao to={podeLink('editais')?destino():undefined} className="group block rounded-sm">
          <div className="flex items-center justify-between gap-2 text-sm text-sky-200"><span className="inline-flex items-center gap-2"><Sparkles className="h-4 w-4"/>Licitações publicadas hoje</span>{podeLink('editais')&&<ArrowUpRight className="h-5 w-5"/>}</div>
          <p className="mt-3 bg-gradient-to-r from-sky-300 to-emerald-300 bg-clip-text text-6xl font-bold tabular-nums tracking-tight text-transparent" data-testid="total-editais">{numero(n)}</p>
          {msg('editais','mt-1 text-xs text-slate-300')}
        </Cartao>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
          <div>Valor estimado: {ind?.valorTotal?compacto(ind.valorTotal.valor):'—'}{msg('valorTotal','text-xs text-slate-300')}</div>
          <div><span className="inline-flex items-center gap-1"><Clock3 aria-hidden="true" className="h-3.5 w-3.5"/>{rotuloPrazosHoje(ind?.abremHoje?.valor)}</span>{msg('abremHoje','text-xs text-slate-300')}</div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {termos?<Cartao to={linkPerfil?destino('busca='+encodeURIComponent(termos)):undefined} className="flex items-center gap-4 rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/15 to-teal-500/5 p-4">
          <Target className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-300"/>
          <div className="min-w-0 flex-1"><p className="text-xs font-medium uppercase tracking-wider">Para a sua empresa</p>
            <p className="text-2xl font-semibold tabular-nums" data-testid="total-perfil">{perfil?.limitado?'+':''}{numero(perfil?.compativeis)}</p><p className="text-xs text-muted-foreground">Combinações com suas palavras-chave</p>{textoPerfil&&<p className="text-xs text-muted-foreground" aria-live="polite">{textoPerfil}</p>}</div>
          {linkPerfil&&<ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground"/>}
        </Cartao>:<Link to="/app/empresas" className={cn('flex items-center gap-4 rounded-2xl border border-dashed p-4 hover:border-primary/50',foco)}>
          <Target className="h-5 w-5 shrink-0 text-muted-foreground"/><div><p className="text-sm font-medium">Veja quantas combinam com você</p><p className="text-xs text-muted-foreground">Cadastre as palavras-chave do que sua empresa vende.</p></div>
        </Link>}
        <div className="flex-1 rounded-2xl border bg-muted/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-medium"><Layers className="h-4 w-4 text-primary"/>Itens publicados hoje</h3><span className="text-2xl font-semibold tabular-nums" data-testid="total-itens">{numero(nItens)}</span></div>
          {msg('itens','mt-1 text-xs text-muted-foreground')}
          {podeLink('itens')&&<div className="mt-2">
            <ItensPublicadosHojeLista key={JSON.stringify(escopoItens)} escopo={escopoItens} carregar={carregarItens}/>
          </div>}
          {nItens!==undefined&&disponivel('itens')&&disponivel('editais')&&n===0&&nItens===0&&<p className="mt-1 text-xs text-muted-foreground">Nenhuma licitação publicada hoje até agora.</p>}
          {n!==undefined&&n>0&&nItens!==undefined&&detalhes!==undefined&&parcialConhecido&&(['editais','itens','editaisComItens'] as const).every(disponivel)&&<>
            <p className="mt-1 text-xs text-muted-foreground">Detalhes de {numero(detalhes)} de {numero(n)} licitações; o restante ainda está em coleta.</p>
            <div role="progressbar" aria-label="Licitações com itens coletados" aria-valuenow={Math.min(100,Math.round(detalhes/n*100))} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-1.5 overflow-hidden rounded-full bg-primary/10"><div className="h-full rounded-full bg-primary" style={{width:Math.min(100,Math.round(detalhes/n*100))+'%'}}/></div>
          </>}
        </div>
      </div>
    </div>
    {[blocos.slice(0,2),blocos.slice(2)].map((linha,i)=><div key={i} className={cn('grid gap-3 px-5 sm:px-6',i===0?'grid-cols-2':'mt-3 grid-cols-1 sm:grid-cols-3')}>
      {linha.map(b=>{
        const v=ind?.[b.k]?.valor
        const parte=n&&v!==undefined&&disponivel('editais')&&disponivel(b.k)?Math.min(100,Math.round(v/n*100)):undefined
        return <Cartao key={b.k} to={podeLink(b.k)?destino(b.filtro):undefined} className={cn('rounded-2xl border bg-gradient-to-br p-4',b.cor)}>
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider"><span className="inline-flex items-center gap-1.5">{b.Icone&&<b.Icone className="h-3.5 w-3.5"/>}{b.nome}</span>{podeLink(b.k)&&<ArrowUpRight className="h-3.5 w-3.5 shrink-0"/>}</div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-foreground">{numero(v)}</p>
          {parte!==undefined&&<><div className="mt-2 h-1 overflow-hidden rounded-full bg-foreground/10"><div className="h-full rounded-full bg-current" style={{width:parte+'%'}}/></div><p className="mt-1 text-[11px] text-muted-foreground">{parte}% do dia</p></>}
          {msg(b.k,'mt-1 text-[11px] text-muted-foreground')}
        </Cartao>
      })}
    </div>)}
    <div className="px-5 pt-5 sm:px-6">
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><MapPin className="h-3.5 w-3.5"/>Publicações por estado</h3>
      {msg('ufs','mb-2 text-xs text-muted-foreground')}
      {ufs?.length===0&&<p className="text-xs text-muted-foreground">Sem publicações por estado neste recorte.</p>}
      {!!ufs?.length&&<div tabIndex={0} role="region" aria-label="Estados e publicações" className="grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">{ufs.map(u=><Cartao key={u.uf} to={podeLink('ufs')?destino('uf='+u.uf):undefined} className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
        <span className="text-sm font-semibold">{u.uf}</span><span className="text-sm tabular-nums text-muted-foreground">{numero(u.n)}</span>
      </Cartao>)}</div>}
    </div>
    {falhou&&<p role="alert" className="mx-5 mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm sm:mx-6">{erroRecorte?'Não foi possível confirmar os filtros do seu plano.':sessaoFalhou?'Não foi possível verificar o acesso ao panorama.':s?'Não foi possível atualizar agora. Os últimos dados válidos continuam visíveis.':'Não foi possível atualizar o panorama agora.'}</p>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-5 py-3 text-xs text-muted-foreground sm:px-6">
      <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5"/>{s?.atualizadoEm?'Última coleta informada: '+horaResumo(s.atualizadoEm)+' (Brasília)':'Atualização automática'}</span>
      <Link to={links?.publicacao===false?'/app/oportunidades':destino()} className={cn('font-medium underline underline-offset-2',foco)}>{links?.publicacao===false?'Abrir Oportunidades':'Ver lista atual de hoje'}</Link>
      <details className="max-w-full"><summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-foreground"><Info className="h-3.5 w-3.5"/>Sobre os números</summary><p className="mt-2 max-w-xl leading-relaxed">Os totais refletem a base coletada. Licitações mistas contam em materiais e em serviços. Valores não divulgados ficam fora das faixas. Os itens são exibidos separadamente, não como número de licitações.</p></details>
    </div>
  </section>
}

