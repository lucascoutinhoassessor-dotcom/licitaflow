import {useEffect,useRef,useState} from 'react'
import {
  abrirOrcamento, FalhaPersistencia, historicoOrcamento, lerRascunho, listarOrcamentos, salvarOrcamento,
  type EscopoOrcamento, type OrcamentoSalvo, type RascunhoOrcamento, type VersaoOrcamento,
} from '@/lib/persistenciaOrcamentoEngenharia'

type Ativo={id:string;revisao:number;revisaoAtual:number}
type Pedido=Parameters<typeof salvarOrcamento>[1]
const botao='rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-55'
const data=(v:string)=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(v))
const falha=(e:unknown)=>e instanceof FalhaPersistencia?e:new FalhaPersistencia('incerto','A operação não foi confirmada. Tente novamente.')
const serial=(x:RascunhoOrcamento)=>JSON.stringify(lerRascunho(x)??x)
export default function OrcamentosEngenhariaSalvos({
  org,empresa,rascunho,onAplicar,onNovo,
}:EscopoOrcamento&{rascunho:RascunhoOrcamento;onAplicar:(r:RascunhoOrcamento)=>void;onNovo:()=>RascunhoOrcamento}){
  const escopo={org,empresa}
  const base=useRef(serial(rascunho))
  const pendente=useRef<{p:Pedido;assinatura:string}|null>(null)
  const controle=useRef<AbortController|null>(null)
  const [lista,setLista]=useState<OrcamentoSalvo[]>([])
  const [versoes,setVersoes]=useState<VersaoOrcamento[]>([])
  const [ativo,setAtivo]=useState<Ativo|null>(null)
  const [liberado,setLiberado]=useState(false)
  const [ocupado,setOcupado]=useState(false)
  const [status,setStatus]=useState('')
  const [erro,setErro]=useState<string|null>(null)
  const [incerto,setIncerto]=useState(false)
  const [historicoIndisponivel,setHistoricoIndisponivel]=useState(false)
  const [recarregar,setRecarregar]=useState(0)
  const assinatura=serial(rascunho)
  const atual=useRef(assinatura)
  useEffect(()=>{atual.current=assinatura},[assinatura])
  const alterado=assinatura!==base.current
  const antiga=!!ativo&&ativo.revisao<ativo.revisaoAtual
  const podeTrocar=()=>!alterado||window.confirm('Há alterações locais sem salvar. Quer descartá-las?')

  useEffect(()=>{
    const c=new AbortController()
    setLiberado(false);setLista([]);setErro(null);setOcupado(true)
    listarOrcamentos({org,empresa},c.signal).then(x=>{
      if(!c.signal.aborted){setLista(x);setLiberado(true)}
    }).catch(e=>{if(!c.signal.aborted)setErro(falha(e).message)})
      .finally(()=>{if(!c.signal.aborted)setOcupado(false)})
    return ()=>{c.abort();controle.current?.abort();controle.current=null}
  },[org,empresa,recarregar])

  async function executar(fn:(c:AbortController)=>Promise<void>){
    if(controle.current||ocupado||!liberado)return
    const c=new AbortController()
    controle.current=c;setOcupado(true);setErro(null);setStatus('')
    try{await fn(c)}
    catch(e){
      if(!c.signal.aborted){
        const f=falha(e);setErro(f.message)
        if(f.estado==='acesso'||f.estado==='ausente'){
          setLiberado(false);setLista([]);setVersoes([]);setAtivo(null);setStatus('')
          pendente.current=null;setIncerto(false)
        }
      }
    }
    finally{if(controle.current===c){controle.current=null;setOcupado(false)}}
  }
  async function historico(id:string,sinal:AbortSignal){
    try{
      const v=await historicoOrcamento(escopo,id,sinal)
      if(!sinal.aborted){setVersoes(v);setHistoricoIndisponivel(false)}
    }catch(e){if(!sinal.aborted){
      const f=falha(e)
      if(f.estado==='acesso'||f.estado==='ausente')throw f
      setVersoes([]);setHistoricoIndisponivel(true)
    }}
  }
  async function atualizarLista(sinal:AbortSignal){
    try{const l=await listarOrcamentos(escopo,sinal);if(!sinal.aborted)setLista(l)}
    catch(e){if(!sinal.aborted){
      const f=falha(e)
      if(f.estado==='acesso'||f.estado==='ausente')throw f
      setErro('A lista não pôde ser atualizada. Recarregue para buscar todos os orçamentos.')
    }}
  }
  const abrir=(id:string,rev:number|null=null)=>{
    if(incerto||!podeTrocar())return
    void executar(async c=>{
      const r=await abrirOrcamento(escopo,id,rev,c.signal)
      if(c.signal.aborted)return
      if(atual.current!==assinatura){setErro('Você alterou o orçamento enquanto o servidor respondia. As alterações locais foram mantidas.');return}
      base.current=serial(r.dados)
      setAtivo({id:r.id,revisao:r.revisao,revisaoAtual:r.revisaoAtual})
      setVersoes([]);onAplicar(r.dados)
      setStatus(r.revisao===r.revisaoAtual?'Orçamento reaberto do servidor.':'Versão anterior aberta para consulta.')
      await historico(r.id,c.signal)
    })
  }
  const salvar=(restaurar=false)=>{
    void executar(async c=>{
      if(!pendente.current){
        if(restaurar&&(!antiga||!ativo||alterado))return
        if(!restaurar&&antiga)return
        const dados=lerRascunho(rascunho)
        if(!dados){setErro('Informe um título e confira os campos antes de salvar.');return}
        const revisao=ativo?.revisaoAtual??0
        const p:Pedido={id:ativo?.id??null,revisao,operacao:crypto.randomUUID(),
          ...(restaurar&&ativo?{restaurar:ativo.revisao}:{dados})}
        pendente.current={p,assinatura:serial(dados)}
      }
      const tentativa=pendente.current
      let r
      try{r=await salvarOrcamento(escopo,tentativa.p,c.signal)}
      catch(e){
        if(!c.signal.aborted){
          const f=falha(e)
          const manter=f.estado==='incerto'
          if(!manter)pendente.current=null
          setIncerto(manter)
        }
        throw e
      }
      if(c.signal.aborted)return
      pendente.current=null;setIncerto(false)
      base.current=tentativa.assinatura
      setAtivo({id:r.id,revisao:r.revisao,revisaoAtual:r.revisao})
      setStatus(tentativa.p.restaurar?'Versão restaurada e confirmada no servidor.':'Salvamento confirmado pelo servidor.')
      await atualizarLista(c.signal)
      await historico(r.id,c.signal)
    })
  }
  function novo(){
    if(!podeTrocar())return
    pendente.current=null;setAtivo(null);setVersoes([]);setErro(null);setStatus('Novo orçamento local.');setHistoricoIndisponivel(false)
    base.current=serial(onNovo())
  }

  return <section aria-label="Orçamentos salvos" className="mt-4 space-y-3 rounded-md border border-border p-3">
    <h3 className="font-medium">Orçamentos salvos desta empresa</h3>
    <p className="text-sm text-muted-foreground">Salvar é opcional. O logo não é armazenado com o orçamento. Os custos ficam na versão gravada e não mudam com novas referências.</p>
    {ocupado&&<p role="status" className="text-sm">Consultando o servidor…</p>}
    {erro&&<p role="alert" className="text-sm text-red-500">{erro}</p>}
    {status&&!erro&&<p role="status" className="text-sm">{status}{alterado&&' Ainda há alterações locais.'}</p>}
    {!liberado&&!ocupado&&<button type="button" className={botao} onClick={()=>setRecarregar(x=>x+1)}>Verificar acesso novamente</button>}
    {liberado&&<>
      <div className="flex flex-wrap gap-2">
        {incerto?<button type="button" className={botao} disabled={ocupado} onClick={()=>salvar()}>Confirmar última tentativa</button>:
        <>
          <button type="button" className={botao} disabled={ocupado||antiga} onClick={()=>salvar()}>Salvar orçamento</button>
          {antiga&&<button type="button" className={botao} disabled={ocupado||alterado} onClick={()=>salvar(true)}>Restaurar esta versão</button>}
          <button type="button" className={botao} disabled={ocupado} onClick={novo}>Novo orçamento</button>
        </>}
        <button type="button" className={botao} disabled={ocupado||incerto} onClick={()=>void executar(async c=>atualizarLista(c.signal))}>Atualizar lista</button>
      </div>
      {lista.length?<ul className="space-y-1">{lista.map(x=><li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 p-2 text-sm">
        <span className="min-w-0 break-words">{x.titulo} · versão {x.revisao} · {data(x.alteradoEm)}</span>
        <button type="button" className={botao} aria-label={'Abrir orçamento '+x.titulo} disabled={ocupado||incerto} onClick={()=>abrir(x.id)}>Abrir</button>
      </li>)}</ul>:<p className="text-sm text-muted-foreground">Nenhum orçamento salvo para esta empresa.</p>}
      {ativo&&<div className="space-y-2">
        <h4 className="text-sm font-medium">Histórico de versões</h4>
        {historicoIndisponivel&&<button type="button" className={botao} disabled={ocupado} onClick={()=>void executar(async c=>historico(ativo.id,c.signal))}>Recarregar histórico</button>}
        {antiga&&<p className="text-sm">O original foi preservado. Para aplicar esta versão, use Restaurar; isso cria uma revisão nova se houver diferença.</p>}
        {versoes.length>0&&<ul className="flex flex-wrap gap-2">{versoes.map(v=><li key={v.revisao}>
          <button className={botao} type="button" aria-pressed={ativo.revisao===v.revisao} disabled={ocupado||incerto}
            onClick={()=>abrir(ativo.id,v.revisao)}>Versão {v.revisao}{v.restauradaDe&&' (restaurada)'}</button>
        </li>)}</ul>}
      </div>}
    </>}
  </section>
}
