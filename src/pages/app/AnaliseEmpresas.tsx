import { modalidadesLiberadas } from '@/lib/filtrosLiberacao'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, Building, ExternalLink, Search } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { useModulos, useRecursos } from '@/hooks/useModulos'
import { useOrg } from '@/providers/OrgProvider'
import ResumoBuscaEmpresa from '@/components/ResumoBuscaEmpresa'
import { Button, CabecalhoPagina, Card, Input, Select, Vazio } from '@/components/ui'
import { linkContratosPNCP, pesquisarFornecedores } from '@/lib/fornecedores'
import { formatarCnpj, formatarData, formatarMoeda } from '@/lib/format'

const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')

export default function AnaliseEmpresas() {
  const { estado } = useRecursos()
  const {estados} = useModulos()
  const escopo=estados ? modalidadesLiberadas(estados).map(Number).sort((a,b)=>a-b).join(',') : null
  const { org } = useOrg()
  const detalhesLiberados = estado('recurso-analise-detalhes-empresa') === 'liberado'
  const [sp,setSp]=useSearchParams()
  const qTermo=sp.get('q')?.trim()??'', qUf=UFS.includes(sp.get('uf')??'')?sp.get('uf')!:'',ordem=sp.get('ordem')==='valor_asc'?'valor_asc':'valor_desc'
  const consulta=qTermo.length>=3?{termo:qTermo,uf:qUf}:null
  const cnpjExato = /^[0-9./-]{14,18}$/.test(qTermo) && qTermo.replace(/\D/g,'').length===14 ? qTermo.replace(/\D/g,'') : null
  const pagina=Math.max(1,Math.min(500,Math.trunc(Number(sp.get('pg')))||1))
  const [termo,setTermo]=useState(qTermo),[uf,setUf]=useState(qUf),restaurada=useRef('')
  const chaveEndereco=sp.toString(),chaveRolagem=`lf-empresas-rolagem:${chaveEndereco}`
  useEffect(()=>{setTermo(qTermo);setUf(qUf)},[qTermo,qUf])
  const mudar=(valores:Record<string,string>)=>setSp(atual=>{const p=new URLSearchParams(atual);for(const[k,v]of Object.entries(valores)){if(v)p.set(k,v);else p.delete(k)}return p},{replace:true})
  const [aviso, setAviso] = useState('')
  const q = useQuery({
    queryKey: ['fornecedores', consulta, pagina, ordem], enabled: !!consulta, retry: 1, staleTime: 5 * 60_000, gcTime: 30 * 60_000,
    queryFn: ({ signal }) => pesquisarFornecedores(consulta!.termo, consulta!.uf, pagina, signal, ordem),
  })
  const lista = q.data?.data ?? [], status = q.data?.status, totalPaginas = Math.max(1, q.data?.totalPaginas ?? 1)
  useEffect(()=>{if(!q.isSuccess||restaurada.current===chaveEndereco)return;let valor=0;try{valor=Number(sessionStorage.getItem(chaveRolagem))||0}catch{/* sem armazenamento */}const el=document.getElementById('conteudo-principal');const frame=requestAnimationFrame(()=>{if(el){el.scrollTop=valor;restaurada.current=chaveEndereco}});return()=>cancelAnimationFrame(frame)},[q.isSuccess,chaveEndereco,chaveRolagem])
  function guardarRolagem(){try{sessionStorage.setItem(chaveRolagem,String(document.getElementById('conteudo-principal')?.scrollTop??0))}catch{/* sem armazenamento */}}
  function pesquisar(e: FormEvent) {
    e.preventDefault()
    const nova = { termo: termo.trim(), uf }
    // Sem nome ou CNPJ não pesquisa: a lista do Brasil inteiro não ajuda a analisar um concorrente.
    if (nova.termo.replace(/[^\p{L}\p{N}]/gu, '').length < 3) { setAviso('Digite o nome ou o CNPJ da empresa (pelo menos 3 letras ou números).'); return }
    setAviso('')
    // Mesma pesquisa na primeira página: busca de novo em vez de mostrar o resultado guardado.
    if (consulta && pagina === 1 && consulta.termo === nova.termo && consulta.uf === nova.uf) { void q.refetch(); return }
    mudar({q:nova.termo,uf:nova.uf,pg:''})
  }
  return <>
    <CabecalhoPagina titulo="Análise de empresas" descricao="Veja quanto cada empresa já vendeu para o governo, segundo os contratos públicos publicados." />
    <Card className="mb-5 p-4">
      <form onSubmit={pesquisar} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" aria-label="Nome ou CNPJ da empresa" placeholder="Nome ou CNPJ. Ex.: papelaria, 11.222.333/0001-44" value={termo} onChange={e => { setTermo(e.target.value); if (aviso) setAviso('') }} maxLength={128} required minLength={3} aria-invalid={!!aviso} aria-describedby={aviso ? 'aviso-empresa' : undefined} /></div>
        <Select aria-label="UF do órgão contratante" className="sm:w-48" value={uf} onChange={e => setUf(e.target.value)}><option value="">Brasil inteiro</option>{UFS.map(u => <option key={u} value={u}>{u}</option>)}</Select>
        <Button type="submit" carregando={q.isFetching} disabled={termo.trim().length < 3}>Pesquisar</Button>
      </form>
      {aviso && <p id="aviso-empresa" role="alert" className="mt-2 text-sm font-medium text-destructive">{aviso}</p>}
    </Card>
    {!consulta ? <Vazio icone={Building} titulo="Conheça seus concorrentes" texto="Digite o nome ou o CNPJ da empresa para ver contratos, vitórias, marcas e penalidades." /> : <>
      {detalhesLiberados && cnpjExato && <Card className="mb-4 space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">CNPJ <strong>{formatarCnpj(cnpjExato)}</strong></p>
          <Link onClick={guardarRolagem} to={`/app/analise-empresas/${cnpjExato}`} className="lf-degrade inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white hover:brightness-110"><BarChart3 className="h-4 w-4" />Analisar este CNPJ</Link>
        </div>
        {org && escopo!==null && <ResumoBuscaEmpresa key={`${cnpjExato}:${qUf}`} org={org.id} escopo={escopo} cnpj={cnpjExato} uf={qUf} automatico/>}
      </Card>}
      <div className="mb-3 flex flex-wrap items-center gap-2"><label htmlFor="ordem-empresas" className="text-sm">Ordenar pelo valor total dos contratos</label><Select id="ordem-empresas" className="w-full sm:w-auto" value={ordem} onChange={e=>mudar({ordem:e.target.value,pg:''})}><option value="valor_desc">Maior para menor valor</option><option value="valor_asc">Menor para maior valor</option></Select></div>
      <div role="status" aria-live="polite" className="mb-4 space-y-1">
        {q.isFetching ? <p className="text-sm text-muted-foreground">Pesquisando...</p>
          : q.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive"><p>{q.error.message}</p><Button tamanho="sm" variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button></div>
          : <p className="text-sm font-medium">{(q.data?.totalRegistros ?? 0).toLocaleString('pt-BR')} {q.data?.totalRegistros === 1 ? 'empresa encontrada' : 'empresas encontradas'}</p>}
        {status && <p className="text-xs text-muted-foreground">
          Contratos no índice: janela de coleta planejada de {status.dias_planejados} dias. {status.dias_coletados < status.dias_planejados && `A coleta registrou ${status.dias_coletados} de ${status.dias_planejados} dias processados, com cobertura parcial.`} Não é um período garantido para todos os contratos.
          {status.ultima_coleta_em && ` Atualizada em ${new Date(status.ultima_coleta_em).toLocaleString('pt-BR')}.`}
        </p>}
      </div>
      {!q.isFetching && !q.isError && lista.length === 0 ? <Vazio titulo={cnpjExato ? "Nenhum contrato localizado no índice" : "Nenhuma empresa encontrada no índice"} texto="Confira o nome ou o CNPJ, ou tente sem filtro de UF." /> : <div className="space-y-3">{lista.map(f =>
        <Card key={f.cnpj} className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><h2 className="break-words text-sm font-semibold sm:text-base">{estado('recurso-analise-detalhes-empresa') === 'liberado' ? <Link onClick={guardarRolagem} to={`/app/analise-empresas/${f.cnpj}`} className="text-sky-700 hover:underline dark:text-sky-300">{f.nome}</Link> : f.nome}</h2><p className="text-xs text-muted-foreground">CNPJ {formatarCnpj(f.cnpj)}</p></div>
            <div className="flex flex-wrap items-center gap-3"><RecursoLiberado id="recurso-analise-detalhes-empresa"><Link onClick={guardarRolagem} to={`/app/analise-empresas/${f.cnpj}`} className="lf-degrade inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold text-white hover:brightness-110"><BarChart3 className="h-4 w-4" />Ver análise completa</Link></RecursoLiberado><RecursoLiberado id="recurso-analise-contratos-pncp"><a className="inline-flex items-center gap-1 text-sm text-primary hover:underline" href={linkContratosPNCP(f.cnpj)} target="_blank" rel="noopener noreferrer">Ver contratos <ExternalLink className="h-3.5 w-3.5" /></a></RecursoLiberado></div>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-muted-foreground">Contratos no índice</dt><dd className="font-medium">{f.contratos.toLocaleString('pt-BR')}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Valor total no índice</dt><dd className="font-medium">{formatarMoeda(f.valor_total)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Maior contrato no índice</dt><dd>{formatarMoeda(f.maior_valor)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Datas no índice</dt><dd>{formatarData(f.primeiro)} a {formatarData(f.ultimo)}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">{f.ufs.length ? `Vendeu para órgãos de: ${f.ufs.join(', ')}` : 'UF dos órgãos não informada'}{f.orgao_ultimo && ` · Último órgão: ${f.orgao_ultimo}`}</p>
          {org && escopo!==null && detalhesLiberados && f.cnpj!==cnpjExato && <div className="mt-3"><ResumoBuscaEmpresa key={`${f.cnpj}:${qUf}`} org={org.id} escopo={escopo} cnpj={f.cnpj} uf={qUf}/></div>}
        </Card>)}</div>}
      {totalPaginas > 1 && <div className="mt-5 flex items-center justify-between gap-2"><Button variante="contorno" disabled={pagina <= 1} onClick={() => mudar({pg:String(pagina-1)})}>Anterior</Button><span className="text-sm">{pagina} / {totalPaginas}</span><Button variante="contorno" disabled={pagina >= totalPaginas} onClick={() => mudar({pg:String(pagina+1)})}>Próxima</Button></div>}
    </>}
  </>
}
