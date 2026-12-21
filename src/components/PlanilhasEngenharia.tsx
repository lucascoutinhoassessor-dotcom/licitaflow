import { useEffect, useRef, useState } from 'react'
import { FileSpreadsheet, Plus, Trash2 } from 'lucide-react'
import { calcularOrcamento, decimalCusto, formatarMoeda, formatarPercentual, incluirComposicaoPropria, LIMITE_ITENS_ORCAMENTO, novaLinha, nomeRegimeReferencia, situacaoCustoReferencia, type LinhaOrcamento } from '@/lib/orcamentoEngenharia'
import { CAMPOS_BDI, FORMULA_BDI, REFERENCIA_BDI, calcularMemoriaBdi, componentesBdiVazios, formatarTaxaBdi } from '@/lib/memoriaBdi'
import { type IdentidadeOrcamento } from '@/lib/orcamentoEngenhariaExport'
import { useOrg } from '@/providers/OrgProvider'
import { useAuth } from '@/providers/AuthProvider'
import { PERSISTENCIA_ORCAMENTOS, type EscopoOrcamento, type RascunhoOrcamento } from '@/lib/persistenciaOrcamentoEngenharia'
import OrcamentosEngenhariaSalvos from './OrcamentosEngenhariaSalvos'
import { Card } from '@/components/ui'
import { toast } from 'sonner'
import ReferenciasEngenhariaArquivo from './ReferenciasEngenhariaArquivo'
import { solicitarDownloadLocal, revogarUrlLocalDepois } from '@/lib/baixarArquivoLocal'

const input = 'mt-1 block min-w-0 w-full rounded-md border border-border bg-background p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const btn = 'inline-flex w-fit items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-50'
const campos = [
  ['codigo','Código (opcional)'], ['descricao','Serviço ou item'], ['unidade','Unidade'],
  ['quantidade','Quantidade'], ['mes','Mês da execução'], ['materiais','Materiais / un. (R$)'],
  ['maoObra','Mão de obra / un. (R$)'], ['equipamentos','Equipamentos / un. (R$)'], ['outros','Outros custos / un. (R$)'],
] as const

type Formato = 'xlsx' | 'pdf'
type ArquivoGerado = { url:string; nome:string; formato:Formato; assinatura:string; logo:IdentidadeOrcamento['logo'] }
const TIPOS: Record<Formato,string> = {
  xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf:'application/pdf',
}
export default function PlanilhasEngenharia() {
  const {org,empresa} = useOrg()
  const {user,session}=useAuth()
  if(!org||!user?.id||session?.user.id!==user.id) return null
  const escopo=PERSISTENCIA_ORCAMENTOS&&empresa?.ativa&&empresa.org_id===org.id?{org:org.id,empresa:empresa.id}:null
  return <Calculadora key={user.id+':'+org.id+':'+(empresa?.id??'nenhuma')} empresa={empresa?.razao_social??''} cnpj={empresa?.cnpj??''} escopo={escopo}/>
}

function Calculadora({empresa,cnpj,escopo}:{empresa:string;cnpj:string;escopo:EscopoOrcamento|null}) {
  const [titulo,setTitulo]=useState('')
  const [idExtra,setIdExtra]=useState('')
  const [processo,setProcesso]=useState('')
  const [itens,setItens]=useState<LinhaOrcamento[]>([novaLinha(1)])
  const [habilitarBDI,setHabilitarBDI]=useState(false)
  const [bdi,setBdi]=useState('')
  const [modoBdi,setModoBdi]=useState<'taxa'|'componentes'>('taxa')
  const [componentes,setComponentes]=useState(componentesBdiVazios)
  const [logo,setLogo]=useState<IdentidadeOrcamento['logo']>()
  const [logoNome,setLogoNome]=useState('')
  const [tentar,setTentar]=useState(false)
  const [formatoGerando,setFormatoGerando]=useState<Formato | null>(null)
  const [arquivos,setArquivos]=useState<Partial<Record<Formato,ArquivoGerado>>>({})
  const arquivosRef=useRef<Partial<Record<Formato,ArquivoGerado>>>({})
  const gerando=useRef(false)
  const assinatura=JSON.stringify([titulo,idExtra,processo,itens,habilitarBDI,bdi,modoBdi,componentes])
  const contexto=useRef({assinatura,logo,vivo:true})
  useEffect(()=>{
    contexto.current={assinatura,logo,vivo:true}
  },[assinatura,logo])
  useEffect(()=>()=>{
    contexto.current.vivo=false
    Object.values(arquivosRef.current).forEach(x=>revogarUrlLocalDepois(x.url))
  },[])
  const proxima=useRef(2)
  const versaoLogo=useRef(0)
  const porComponentes = habilitarBDI && modoBdi === 'componentes'
  const calculoBdi = porComponentes ? calcularMemoriaBdi(componentes) : null
  const r=calcularOrcamento(itens,porComponentes?componentes:bdi,{aplicarBdi:habilitarBDI})
  const editar=(id:number,key:typeof campos[number][0]|'bdiProprio',valor:string)=>setItens((antigo)=>antigo.map(x=>x.id===id?{...x,[key]:valor}:x))
  const trocarLogo=async(f:File|undefined)=>{
    const seq=++versaoLogo.current
    setLogo(undefined);setLogoNome('')
    if(!f)return
    if(!['image/png','image/jpeg'].includes(f.type)||f.size>1024*1024){toast.error('Selecione PNG ou JPEG de até 1 MB.');return}
    try{
      const image=await createImageBitmap(f)
      const w=image.width,h=image.height
      if(w>2000||h>2000){image.close();throw new Error('Dimensão máxima excedida')}
      const escala=Math.min(1,400/Math.max(w,h))
      const canvas=document.createElement('canvas')
      canvas.width=Math.max(1,Math.round(w*escala))
      canvas.height=Math.max(1,Math.round(h*escala))
      const ctx=canvas.getContext('2d')
      if(!ctx){image.close();throw new Error('Imagem indisponível')}
      ctx.drawImage(image,0,0,canvas.width,canvas.height)
      image.close()
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
      if(!blob)throw new Error('Imagem indisponível')
      const bytes=new Uint8Array(await blob.arrayBuffer())
      if(seq!==versaoLogo.current)return
      setLogo({bytes,tipo:'png',largura:canvas.width,altura:canvas.height})
      setLogoNome(f.name)
    }catch{if(seq===versaoLogo.current)toast.error('Não foi possível abrir o logo. Use PNG ou JPEG até 2.000 × 2.000 px.')}
  }
  const exportar=async(formato:Formato)=>{
    if(gerando.current) return
    setTentar(true)
    if(r.erros.length){toast.error('Revise os campos indicados antes de baixar.');return}
    gerando.current=true
    setFormatoGerando(formato)
    try{
      const m=await import('@/lib/orcamentoEngenhariaExport')
      const identidade={titulo:titulo.trim()||'Orçamento de serviços',empresa:empresa||idExtra.trim(),cnpj,processo:processo.trim(),logo}
      const bytes=formato==='xlsx'?m.exportarOrcamentoXlsx(r,identidade):await m.exportarOrcamentoPdf(r,identidade)
      if(!contexto.current.vivo)return
      if(contexto.current.assinatura!==assinatura||contexto.current.logo!==logo){
        toast.error('O orçamento foi alterado enquanto o arquivo era preparado. Gere o arquivo novamente.')
        return
      }
      const nome='licitaforce-orcamento-'+(habilitarBDI?'com-bdi':'sem-bdi')+'.'+formato
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:TIPOS[formato]}))
      const pronto={url,nome,formato,assinatura,logo}
      const anterior=arquivosRef.current[formato]
      if(anterior)revogarUrlLocalDepois(anterior.url)
      arquivosRef.current={...arquivosRef.current,[formato]:pronto}
      setArquivos(arquivosRef.current)
      try { solicitarDownloadLocal(pronto.url,pronto.nome) } catch {
        toast.info('Arquivo pronto. Use o link abaixo para baixar.')
      }
    }catch{
      if(contexto.current.vivo)toast.error('Não foi possível gerar o arquivo. Revise os campos ou tente novamente sem o logo.')
    }
    finally{
      gerando.current=false
      if(contexto.current.vivo)setFormatoGerando(null)
    }
  }
  const rascunho:RascunhoOrcamento={formato:1,titulo,processo,itens,bdi:{habilitar:habilitarBDI,modo:modoBdi,taxa:bdi,componentes}}
  const aplicarRascunho=(d:RascunhoOrcamento)=>{
    ++versaoLogo.current;setLogo(undefined);setLogoNome('')
    setTitulo(d.titulo);setProcesso(d.processo);setItens(d.itens);setHabilitarBDI(d.bdi.habilitar)
    setBdi(d.bdi.taxa);setModoBdi(d.bdi.modo);setComponentes(d.bdi.componentes);setTentar(false)
    proxima.current=Math.max(0,...d.itens.map(l=>l.id))+1
  }
  const novoRascunho=()=>{
    const d:RascunhoOrcamento={formato:1,titulo:'',processo:'',itens:[novaLinha(1)],bdi:{habilitar:false,modo:'taxa',taxa:'',componentes:componentesBdiVazios()}}
    aplicarRascunho(d)
    return d
  }
  const arquivosProntos=Object.values(arquivos).filter(x=>x.assinatura===assinatura&&x.logo===logo)
  return <Card className="mb-5 p-4 sm:p-6">
    <details>
      <summary className="cursor-pointer text-lg font-semibold">Planilhas de serviços e engenharia</summary>
      <p className="mt-2 text-sm text-muted-foreground">Composição de custos, orçamento com ou sem BDI, Curva ABC e etapas de execução. {!PERSISTENCIA_ORCAMENTOS&&'Nenhum dado é salvo na plataforma. Baixe antes de sair ou trocar de empresa.'}</p>
      <p className="mt-2 text-sm text-muted-foreground">Não há catálogo oficial instalado nesta aba. Consulte os portais oficiais <a className="underline" target="_blank" rel="noreferrer" href="https://www.rj.gov.br/emop/catalogos-emop">EMOP-RJ</a>, <a className="underline" target="_blank" rel="noreferrer" href="https://www.caixa.gov.br/poder-publico/modernizacao-gestao/sinapi/Paginas/default.aspx">SINAPI (Caixa)</a> e <a className="underline" target="_blank" rel="noreferrer" href="https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/custos-referenciais/sistemas-de-custos/sicro/relatorios/relatorios-sicro">SICRO (DNIT)</a>.</p>
      {PERSISTENCIA_ORCAMENTOS&&(escopo?<OrcamentosEngenhariaSalvos {...escopo} rascunho={rascunho} onAplicar={aplicarRascunho} onNovo={novoRascunho}/>:
        <p className="mt-3 text-sm text-muted-foreground">Selecione uma empresa ativa para salvar ou reabrir orçamentos. Enquanto isso, exporte os arquivos localmente.</p>)}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Título do orçamento <input className={input} value={titulo} maxLength={140} onChange={e=>setTitulo(e.target.value)} placeholder="Ex.: Manutenção predial" /></label>
        <label className="text-sm">Identificação do processo (opcional) <input className={input} value={processo} maxLength={100} onChange={e=>setProcesso(e.target.value)} placeholder="Ex.: Pregão 000/2026" /></label>
        {empresa?<div className="self-center text-sm"><span className="text-muted-foreground">Empresa selecionada: </span>{empresa}</div>:<label className="text-sm">Nome da empresa para o documento (opcional)<input className={input} value={idExtra} maxLength={140} onChange={e=>setIdExtra(e.target.value)}/></label>}
        <div><label className="text-sm">Logo opcional (PNG ou JPEG, até 1 MB) <input className={input} type="file" accept="image/png,image/jpeg" onChange={e=>{void trocarLogo(e.target.files?.[0]);e.target.value=''}}/></label>{logo&&<p className="mt-2 flex flex-wrap items-center gap-2 text-sm">{logoNome}<button className={btn} onClick={()=>void trocarLogo(undefined)}>Remover logo</button></p>}</div>
        <div className="self-center">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={habilitarBDI} onChange={e=>setHabilitarBDI(e.target.checked)}/> Aplicar meu BDI</label>
          {habilitarBDI&&<label className="mt-2 block text-sm">Como definir o BDI
            <select className={input} value={modoBdi} onChange={e=>setModoBdi(e.target.value==='componentes'?'componentes':'taxa')}>
              <option value="taxa">Informar a taxa (%)</option><option value="componentes">Calcular pelos componentes</option>
            </select>
          </label>}
          {habilitarBDI&&modoBdi==='taxa'&&<label className="mt-2 block text-sm">BDI (%) <input className={input} inputMode="decimal" maxLength={12} value={bdi} onChange={e=>setBdi(e.target.value)}/></label>}
        </div>
      </div>
      {porComponentes&&<fieldset className="mt-4 min-w-0 rounded-lg border border-border p-3">
        <legend className="px-1.5 text-sm font-medium">Memória de cálculo do BDI</legend>
        <p className="mb-3 text-sm text-muted-foreground">Informe apenas taxas aplicáveis ao edital e à empresa. Digite 0 quando um componente não se aplicar. Não há alíquotas sugeridas.</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{CAMPOS_BDI.map(([key,sigla,rotulo])=><label className="text-sm" key={key}>{sigla} · {rotulo} (%)
          <input className={input} value={componentes[key]} inputMode="decimal" maxLength={11} onChange={e=>setComponentes({...componentes,[key]:e.target.value})}/>
        </label>)}</div>
        <p className="mt-3 text-sm"><a className="underline" target="_blank" rel="noreferrer" href={REFERENCIA_BDI}>Fórmula de referência (CAIXA)</a>: {FORMULA_BDI}</p>
        <p className="mt-2 text-sm" aria-live="polite">{calculoBdi?.memoria ? <>BDI calculado: <strong>{formatarTaxaBdi(calculoBdi.memoria.bdi)}</strong></> : 'O resultado aparece após o preenchimento dos componentes.'}</p>
      </fieldset>}
      <p className="mt-4 text-sm text-muted-foreground">Informe custos diretos, sem BDI embutido. A escolha de BDI é independente do regime de desoneração. Custos vazios não são considerados. Preencha pelo menos um custo por serviço; use 0 apenas para um valor realmente zero. Para dividir um serviço entre meses, distribua as quantidades em linhas separadas. O cronograma é de execução prevista, não de recebimento.</p>
      <ReferenciasEngenhariaArquivo aoAdicionar={itens.length>=LIMITE_ITENS_ORCAMENTO?undefined:(item,lote)=>{
        const id=proxima.current++
        setItens(antigo=>incluirComposicaoPropria(antigo,id,item,lote))
      }}/>
      <div className="mt-3 space-y-3">
        {itens.map((item,i)=><fieldset key={item.id} className="min-w-0 rounded-lg border border-border p-3">
          <legend className="px-1.5 text-sm font-medium">Item {i+1}</legend>
          {item.procedencia&&<p className="mb-2 break-words text-sm text-muted-foreground">
            Arquivo próprio · {item.procedencia.uf} · {item.procedencia.competencia} · {nomeRegimeReferencia(item.procedencia.regime)} · {
              [item.materiais,item.maoObra,item.equipamentos,item.outros].some(v=>v.trim() && decimalCusto(v)===null) || !item.outros.trim() ? 'Revise o custo' :
                situacaoCustoReferencia({...item,materiais:decimalCusto(item.materiais)??0,maoObra:decimalCusto(item.maoObra)??0,equipamentos:decimalCusto(item.equipamentos)??0,outros:decimalCusto(item.outros)??0})
            }
          </p>}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {campos.map(([key,label])=><label key={key} className={key==='descricao'?'text-sm lg:col-span-2':'text-sm'}>{label}
              <input className={input} value={item[key]} inputMode={key==='mes'?'numeric':key==='descricao'||key==='unidade'||key==='codigo'?'text':'decimal'} maxLength={key==='descricao'?220:key==='unidade'||key==='codigo'?25:14} onChange={e=>editar(item.id,key,e.target.value)}/>
            </label>)}
          </div>
          {habilitarBDI&&<div className="mt-3 grid gap-1">
            <label className="text-sm">BDI próprio do item (%)
              <input className={input} inputMode="decimal" maxLength={12} value={item.bdiProprio??''} placeholder="Vazio: usa o BDI geral" onChange={e=>editar(item.id,'bdiProprio',e.target.value)}/>
            </label>
            <p className="text-xs text-muted-foreground">O BDI próprio substitui o geral. Digite 0 para não aplicar BDI neste item.</p>
          </div>}
          <button className={btn+' mt-3'} aria-label={`Remover item ${i+1}`} disabled={itens.length===1} onClick={()=>setItens(itens.filter(x=>x.id!==item.id))}><Trash2 size={15}/> Remover</button>
        </fieldset>)}
        <button className={btn} disabled={itens.length>=LIMITE_ITENS_ORCAMENTO} onClick={()=>{const id=proxima.current++;setItens(anteriores=>anteriores.length>=LIMITE_ITENS_ORCAMENTO?anteriores:[...anteriores,novaLinha(id)])}}><Plus size={15}/> Adicionar item</button>
        {itens.length>=LIMITE_ITENS_ORCAMENTO&&<p className="text-sm text-muted-foreground">Limite de 60 itens por orçamento nesta versão.</p>}
      </div>
      {tentar&&r.erros.length>0&&<ul role="alert" className="mt-4 list-inside list-disc text-sm text-red-500">{r.erros.map(x=><li key={x}>{x}</li>)}</ul>}
      {!r.erros.length&&<div className="mt-5 space-y-3 rounded-lg border border-border p-3 text-sm">
        {r.bdiDiferenciado&&<p className="font-medium">O orçamento usa taxas de BDI diferentes por item.</p>}
        <p>Sem BDI: <strong>{formatarMoeda(r.direto)}</strong> · Acréscimo: <strong>{formatarMoeda(r.acrescimo)}</strong> · Total: <strong>{formatarMoeda(r.total)}</strong></p>
        <details><summary className="cursor-pointer font-medium">Curva ABC</summary><p className="py-1 text-muted-foreground">Por valor. A inclui o item que atinge 80%; B vai até o item que atinge 95%; C reúne o restante.</p><ol className="space-y-1">{r.abc.map(x=><li key={x.id}><strong>{x.faixa}</strong> · {x.descricao} · {formatarMoeda(x.total)} · {formatarPercentual(x.acumulado)} acumulado</li>)}</ol></details>
        <details><summary className="cursor-pointer font-medium">Cronograma físico-financeiro</summary><ol className="space-y-2 pt-2">{r.cronograma.map(x=><li key={x.mes}><strong>Mês {x.mes}</strong> · {formatarMoeda(x.valor)} · acumulado {formatarMoeda(x.acumulado)}
          <ul className="ml-4 text-muted-foreground">{x.servicos.map(s=><li key={s.id}>{s.descricao}: {s.qtd.toLocaleString('pt-BR')} {s.unidade}</li>)}</ul></li>)}</ol></details>
      </div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className={btn} disabled={!!formatoGerando} onClick={()=>void exportar('xlsx')}><FileSpreadsheet size={16}/> {formatoGerando==='xlsx'?'Preparando Excel…':'Baixar Excel'}</button>
        <button className={btn} disabled={!!formatoGerando} onClick={()=>void exportar('pdf')}>{formatoGerando==='pdf'?'Preparando PDF…':'Baixar PDF'}</button>
      </div>
      {arquivosProntos.length>0&&<div className="mt-3 rounded-lg border border-border bg-muted/30 p-3" aria-live="polite">
        <p className="text-sm font-medium">Arquivo pronto. Se o download não começou, use o link abaixo.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {arquivosProntos.map(arq=><a key={arq.formato} className={btn} href={arq.url} download={arq.nome}>Baixar {arq.formato==='xlsx'?'Excel':'PDF'} preparado</a>)}
        </div>
      </div>}
    </details>
  </Card>
}
