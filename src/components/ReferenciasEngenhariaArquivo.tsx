import { useMemo, useRef, useState } from 'react'
import {
  CABECALHO_CSV_REFERENCIA, LIMITE_BYTES_REFERENCIA, filtrarReferencia, itemAdotavel, lerCsvEngenharia, lerSnapshotEngenharia,
  type ItemReferenciaArquivo, type ReferenciaEngenhariaArquivo, type TipoReferencia,
} from '../lib/referenciasEngenhariaArquivo'

type Props = {aoAdicionar?: (item:ItemReferenciaArquivo,lote:Omit<ReferenciaEngenhariaArquivo,'itens'>)=>void}
const PAGINA=12
const regimeNome:Record<string,string>={com_desoneracao:'Com desoneração',sem_desoneracao:'Sem desoneração',nao_identificado:'Não identificado'}
const dinheiro=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:6})
const campo='w-full min-w-0 rounded border border-border bg-background p-2'
const btn='rounded border border-border px-3 py-1.5 hover:bg-muted disabled:opacity-50'

/** Sem chaves de armazenamento: o pai deve montar sob a mesma chave de organização/empresa do orçamento. */
export default function ReferenciasEngenhariaArquivo({aoAdicionar}:Props) {
  const seq=useRef(0)
  const [permitido,setPermitido]=useState(false)
  const [lote,setLote]=useState<ReferenciaEngenhariaArquivo|null>(null)
  const [erro,setErro]=useState('')
  const [carregando,setCarregando]=useState(false)
  const [pesquisa,setPesquisa]=useState('')
  const [tipo,setTipo]=useState<TipoReferencia|''>('')
  const [pagina,setPagina]=useState(0)
  const resultados=useMemo(()=>lote?filtrarReferencia(lote.itens,pesquisa,tipo):[],[lote,pesquisa,tipo])
  const limpar=()=>{
    seq.current++;setLote(null);setErro('');setCarregando(false);setPesquisa('');setTipo('');setPagina(0)
  }
  async function ler(f:File|undefined){
    if(!f||!permitido)return
    const id=++seq.current
    setLote(null);setPagina(0);setErro('');setPesquisa('');setTipo('');setCarregando(true)
    try{
      if(!/\.(csv|json)$/i.test(f.name)||f.size>LIMITE_BYTES_REFERENCIA)throw new Error('Use CSV ou JSON de até 32 MB.')
      const t=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())
      const novo=/\.csv$/i.test(f.name)?lerCsvEngenharia(t,f.name):lerSnapshotEngenharia(t)
      if(id===seq.current)setLote(novo)
    }catch(e){if(id===seq.current)setErro(e instanceof Error&&!(e instanceof SyntaxError)?e.message:'Não foi possível ler o arquivo no formato esperado.')}
    finally{if(id===seq.current)setCarregando(false)}
  }
  function adotar(i:ItemReferenciaArquivo){
    if(!lote||!aoAdicionar||!itemAdotavel(lote,i))return
    const {itens: _itens,...meta}=lote
    aoAdicionar(i,meta)
  }
  return <section className="my-4 min-w-0 space-y-3 rounded-md border border-border p-3" aria-label="Referências locais do orçamento">
    <h3 className="text-base font-semibold">Referências de custo de um arquivo</h3>
    <p className="text-sm text-muted-foreground">Carregue um CSV de composições próprias ou um snapshot JSON preparado para avaliação. O arquivo fica nesta sessão, sem envio ao servidor ou atualização automática de orçamento.</p>
    <details className="text-sm"><summary className="cursor-pointer">Formato do CSV próprio</summary><p className="my-1">Use UTF-8, separador ponto e vírgula e uma competência por arquivo. Tipos: composicao, insumo. Regimes: com_desoneracao, sem_desoneracao, nao_identificado.</p><code className="break-all">{CABECALHO_CSV_REFERENCIA}</code></details>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={permitido} onChange={e=>{setPermitido(e.target.checked); if(!e.target.checked)limpar()}}/>Tenho autorização para usar este arquivo.</label>
    <label className="block text-sm">Arquivo de referência <input className={campo} type="file" accept=".csv,.json" disabled={!permitido||carregando} onChange={e=>{void ler(e.target.files?.[0]);e.target.value=''}}/></label>
    {carregando&&<p role="status">Lendo o arquivo local…</p>}
    {erro&&<p role="alert" className="text-sm text-red-500">{erro}</p>}
    {lote&&<>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <p><strong>{lote.fonte} · {lote.uf} · {lote.competencia}</strong> · {regimeNome[lote.regime]} · {lote.itens.length.toLocaleString('pt-BR')} registros do arquivo</p>
        <button type="button" className={btn} onClick={limpar}>Remover referência</button>
      </div>
      {lote.fonte!=='PRÓPRIA'&&<p className="text-sm text-muted-foreground">Lote para avaliação local, sem confirmação de que seja a edição vigente. Os preços não podem ser aplicados ao orçamento.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Código, descrição, categoria ou unidade <input className={campo} value={pesquisa} maxLength={180} onChange={e=>{setPesquisa(e.target.value);setPagina(0)}}/></label>
        <label className="text-sm">Tipo <select className={campo} value={tipo} onChange={e=>{setTipo(e.target.value as TipoReferencia|'');setPagina(0)}}><option value="">Todos</option><option value="composicao">Composição</option><option value="insumo">Insumo</option></select></label>
      </div>
      {resultados.length===0?<p className="text-sm text-muted-foreground">Nenhum item encontrado neste arquivo.</p>:<ul className="divide-y">
        {resultados.slice(pagina*PAGINA,(pagina+1)*PAGINA).map(i=><li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={i.tipo+':'+i.codigo}>
          <span className="min-w-0 break-words"><strong>{i.codigo}</strong> · {i.descricao} · {i.unidade} · {i.custoDecimal===null?'Custo não informado':dinheiro.format(Number(i.custoDecimal))}</span>
          {aoAdicionar&&itemAdotavel(lote,i)&&<button type="button" className={btn} onClick={()=>adotar(i)}>Adicionar ao orçamento</button>}
        </li>)}
      </ul>}
      {resultados.length>PAGINA&&<div className="flex flex-wrap items-center gap-2 text-sm">
        <button className={btn} type="button" disabled={pagina===0} onClick={()=>setPagina(p=>p-1)}>Anterior</button>
        <span aria-live="polite">{pagina+1} de {Math.ceil(resultados.length/PAGINA)}</span>
        <button className={btn} type="button" disabled={(pagina+1)*PAGINA>=resultados.length} onClick={()=>setPagina(p=>p+1)}>Próxima</button>
      </div>}
    </>}
  </section>
}
