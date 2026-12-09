import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Download, Eye, FilePenLine, Save } from 'lucide-react'
import { Abas, Button, Campo, Input, Select, Textarea } from '@/components/ui'
import { useOrg } from '@/providers/OrgProvider'
import { useRecursos } from '@/hooks/useModulos'
import { categoriasGeracaoDocumento } from '@/lib/recursosDocumentais'
import { useLista, useSalvar } from '@/hooks/useDados'
import { supabase, mensagemErro } from '@/lib/supabase'
import { CAMPOS_MODELO, MODELOS_DOCUMENTO, OPCOES_DOCUMENTO, gerarDocumento, nomeArquivoDocumento, totaisProposta, validarOpcoesDocumento, type DadosDocumento, type ItemProposta, type ModeloDocumento, type OpcoesDocumento } from '@/lib/documentosPadronizados'
import { DocumentoPrevia } from '@/components/DocumentoPrevia'
import { IconeFuncionalidade } from '@/components/IconeFuncionalidade'
import { gerarPdfColetanea, gerarPdfDocumento, gerarPdfPacote } from '@/lib/documentoPdf'
import type { Documento, Processo, ProcessoItem } from '@/types/db'
import { itensParaProposta, juntarItensDaProposta, oportunidadeParaDocumento, type ItemEditavel, type OportunidadeDocumento } from '@/lib/oportunidadeDocumento'
import { buscarCompra, consultarItensDoEdital, partesControle } from '@/lib/importarOportunidade'

type TipoSaida = 'documento' | 'coletanea' | 'pacote'
const TITULO_COLETANEA = 'Coletânea de declarações'
const TITULO_PACOTE = 'Proposta e declarações'
const ITENS_POR_PAGINA = 12
const vazio = (): ItemProposta => ({ numero: '', descricao: '', unidade: 'UN', marca: '', quantidade: '1', valor: '' })
const ROTULOS: Record<keyof DadosDocumento, string> = { razao_social: 'Razão social', cnpj: 'CNPJ', endereco: 'Endereço', email: 'E-mail', telefone: 'Telefone', representante: 'Representante / signatário', orgao: 'Órgão destinatário', processo: 'Número do processo / edital', objeto: 'Objeto', local: 'Cidade / UF', data: 'Data', validade: 'Validade da proposta', entrega: 'Condições de entrega', pagamento: 'Condições de pagamento' }
const ROTULOS_ITEM = { numero: 'Número / lote', descricao: 'Descrição', unidade: 'Unidade', marca: 'Marca / modelo', quantidade: 'Quantidade', valor: 'Preço unitário (R$)' }

type EditorProps = { processo?: Processo; oportunidade?: OportunidadeDocumento; atualizarItens?: () => void; consultandoItens?: boolean }

export function GerarDocumento(props: EditorProps) {
  const { estado } = useRecursos()
  const { propostas, declaracoes, alguma } = categoriasGeracaoDocumento(estado)
  if (estado('recurso-gerar-propostas-declaracoes') !== 'liberado' || !alguma) return null
  // Uma versão só contém rascunhos da combinação de categorias para a qual foi montada.
  return <EditorDocumento key={`${propostas}/${declaracoes}`} {...props} propostas={propostas} declaracoes={declaracoes} />
}

function EditorDocumento({ processo, oportunidade, atualizarItens, consultandoItens, propostas, declaracoes }: EditorProps & { propostas: boolean; declaracoes: boolean }) {
  const permiteCategoria = (categoria: string) => categoria === 'proposta' ? propostas : categoria === 'declaracao' && declaracoes
  const { org, empresa, empresas, podeEditar } = useOrg()
  const qc = useQueryClient()
  const [aba, setAba] = useState(oportunidade ? 'dados' : 'identidade')
  const [identidades, setIdentidades] = useState<Record<string, OpcoesDocumento>>({})
  const [empresaId, setEmpresaId] = useState(processo?.empresa_id ?? (empresas.some(e => e.id === oportunidade?.empresaId) ? oportunidade?.empresaId : undefined) ?? empresa?.id ?? (empresas.length === 1 ? empresas[0].id : ''))
  const inicial = empresas.find((e) => e.id === empresaId)
  const [dados, setDados] = useState<DadosDocumento>(() => ({
    razao_social: inicial?.razao_social ?? '', cnpj: inicial?.cnpj ?? '', endereco: Object.values(inicial?.endereco ?? {}).filter(Boolean).join(', '), email: inicial?.email ?? '', telefone: inicial?.telefone ?? '', representante: '', orgao: oportunidade?.dados.orgao ?? processo?.orgao_nome ?? '', processo: oportunidade?.dados.processo ?? processo?.numero ?? '', objeto: oportunidade?.dados.objeto ?? processo?.objeto ?? '', local: [inicial?.municipio, inicial?.uf].filter(Boolean).join(' / '), data: new Date().toLocaleDateString('pt-BR'), validade: '', entrega: '', pagamento: '',
  }))
  const [modelo, setModelo] = useState<ModeloDocumento>(() => ({ ...MODELOS_DOCUMENTO.find(m => permiteCategoria(m.categoria))! }))
  const [rascunho, setRascunho] = useState<ItemEditavel[] | null>(null)
  const [buscaItem, setBuscaItem] = useState('')
  const [grupoItem, setGrupoItem] = useState('')
  const [paginaItens, setPaginaItens] = useState(0)
  const [ocupado, setOcupado] = useState(false)
  const [preview, setPreview] = useState<Uint8Array | null>(null)
  const [tipoPrevia, setTipoPrevia] = useState<TipoSaida>('documento')
  const [coletanea, setColetanea] = useState<ModeloDocumento[]>([])
  const textoRef = useRef<HTMLTextAreaElement>(null)
  const itensDaPrevia=useRef('')
  const modelosEditados = useRef<Record<string, ModeloDocumento>>({})
  const modelos = useLista<Documento>('documentos', {
    porEmpresa: false, chave: ['modelos-padronizados', propostas, declaracoes],
    filtro: q => q.eq('tipo', 'modelo_padronizado').in('categoria', ['proposta', 'declaracao'].filter(permiteCategoria)), ordem: ['nome'],
  })
  const modelosDaOrganizacao = (modelos.data ?? []).filter(m => permiteCategoria(m.categoria))
  const itensProcesso = useQuery({queryKey:['processo_itens',org?.id,'proposta-todos',processo?.id],enabled:propostas&&!!org&&!!processo,queryFn:async({signal})=>{
    const lista:ProcessoItem[]=[]
    for(let i=0;i<=100;i++){
      const {data,error}=await supabase.from('processo_itens').select('*').eq('org_id',org!.id).eq('processo_id',processo!.id)
        .order('numero_item',{nullsFirst:false}).order('id').range(i*200,i*200+199).abortSignal(signal)
      if(error)throw error
      if(!data?.length)return lista
      if(i===100)break
      lista.push(...data as ProcessoItem[])
    }
    throw new Error('Limite de páginas dos itens do processo atingido.')
  }})
  const controle=partesControle(processo?.pncp_controle)
  const editalProcesso=useQuery({queryKey:['itens-edital-proposta',processo?.pncp_controle],enabled:propostas&&!!controle&&!oportunidade,queryFn:async({signal})=>{
    const c=await buscarCompra(controle!.cnpj,controle!.ano,controle!.seq,signal)
    const consulta=await consultarItensDoEdital(c,signal)
    return {itens:oportunidadeParaDocumento(c,consulta.itens).itens, parcial:consulta.parcial}
  }})
  const oficiais=oportunidade?.itens??editalProcesso.data?.itens??[]
  const catalogo=itensParaProposta(oficiais,itensProcesso.data??[])
  const itens=juntarItensDaProposta(rascunho,catalogo,vazio)
  const setItens=(f:(lista:ItemEditavel[])=>ItemEditavel[])=>setRascunho(l=>f(juntarItensDaProposta(l,catalogo,vazio)))
  const fonteIncompleta=oportunidade?.parcialItens||editalProcesso.data?.parcial
  const falhaConsulta=oportunidade?.falhouItens||editalProcesso.isError||itensProcesso.isError
  const consultando=consultandoItens||editalProcesso.isFetching||itensProcesso.isFetching
  function tentarItens(){
    setPreview(null)
    if(atualizarItens)atualizarItens()
    if(controle&&!oportunidade)void editalProcesso.refetch()
    if(processo)void itensProcesso.refetch()
  }
  const { salvar } = useSalvar('documentos')
  const identidade = useQuery({ queryKey: ['identidade-proposta', org?.id, empresaId], enabled: !!org && !!empresaId, staleTime: Infinity, queryFn: async () => {
    const { data, error } = await supabase.from('documentos').select('storage_path').eq('org_id', org!.id).eq('empresa_id', empresaId).eq('tipo', 'identidade_proposta').order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw error
    if (!data?.storage_path) return { ...OPCOES_DOCUMENTO }
    const arquivo = await supabase.storage.from('arquivos').download(data.storage_path)
    if (arquivo.error) throw arquivo.error
    return validarOpcoesDocumento(JSON.parse(await arquivo.data.text()))
  } })
  const opcoes = identidades[empresaId] ?? identidade.data ?? OPCOES_DOCUMENTO
  const mudarOpcoes = (parcial: Partial<OpcoesDocumento>) => { setIdentidades((atual) => ({ ...atual, [empresaId]: { ...opcoes, ...parcial } })); setPreview(null) }
  async function carregarLogo(file?: File) {
    if (!file) return
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024) return toast.error('Use uma logo PNG ou JPG de até 2 MB.')
    setOcupado(true)
    try {
      const imagem = await createImageBitmap(file)
      const grande = imagem.width * imagem.height > 16_000_000; imagem.close()
      if (grande) throw new Error('A logo deve ter no máximo 16 megapixels.')
      const logo = await new Promise<string>((resolve, reject) => { const leitor = new FileReader(); leitor.onload = () => resolve(String(leitor.result)); leitor.onerror = () => reject(new Error('Não foi possível ler a logo.')); leitor.readAsDataURL(file) })
      validarOpcoesDocumento({ ...opcoes, logo }); mudarOpcoes({ logo })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  async function salvarIdentidade() {
    if (!empresaId) return toast.error('Selecione o cliente.')
    setOcupado(true)
    try { await guardar(new Blob([JSON.stringify(validarOpcoesDocumento(opcoes))], { type: 'application/json' }), `Identidade visual · ${dados.razao_social}`, true, 'identidade_proposta'); await qc.invalidateQueries({ queryKey: ['identidade-proposta', org?.id, empresaId] }); toast.success('Logo e padrões salvos para este cliente.') }
    catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  function mudarEmpresa(id: string) {
    setEmpresaId(id)
    const e = empresas.find((x) => x.id === id)
    setDados((d) => ({ ...d, razao_social: e?.razao_social ?? '', cnpj: e?.cnpj ?? '', endereco: Object.values(e?.endereco ?? {}).filter(Boolean).join(', '), email: e?.email ?? '', telefone: e?.telefone ?? '', local: [e?.municipio, e?.uf].filter(Boolean).join(' / '), representante: '' })); setPreview(null)
  }
  async function escolher(id: string, revisar = false) {
    modelosEditados.current[modelo.id] = modelo
    const disponivel = modelosEditados.current[id] ?? MODELOS_DOCUMENTO.find(m => m.id === id)
    setPreview(null)
    setAba(revisar || disponivel?.condicional ? 'texto' : 'dados')
    if (disponivel) { if (permiteCategoria(disponivel.categoria)) setModelo({ ...disponivel }); return }
    const doc = modelosDaOrganizacao.find(m => m.id === id)
    if (!doc?.storage_path) return
    setOcupado(true)
    try {
      const { data, error } = await supabase.storage.from('arquivos').download(doc.storage_path)
      if (error) throw error
      const m = JSON.parse(await data.text())
      if (!m || typeof m.nome !== 'string' || typeof m.texto !== 'string' || !permiteCategoria(m.categoria) || m.categoria !== doc.categoria) throw new Error('Modelo inválido.')
      setModelo({ id, nome: m.nome, texto: m.texto, categoria: m.categoria })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  async function guardar(blob: Blob, nome: string, comoModelo: boolean, tipo?: string, categoria = modelo.categoria) {
    if (!podeEditar || !org || !permiteCategoria(categoria)) throw new Error('Sem permissão para salvar.')
    const caminho = `${org.id}/documentos/${crypto.randomUUID()}.${comoModelo ? 'json' : 'pdf'}`
    const { error } = await supabase.storage.from('arquivos').upload(caminho, blob, { contentType: blob.type })
    if (error) throw error
    try {
      await salvar.mutateAsync({ dados: { nome, categoria, tipo: tipo ?? (comoModelo ? 'modelo_padronizado' : 'documento_padronizado'), storage_path: caminho, tamanho_bytes: blob.size, mime_type: blob.type, empresa_id: comoModelo && tipo !== 'identidade_proposta' ? null : empresaId, processo_id: comoModelo ? null : processo?.id ?? null } })
    } catch (e) { await supabase.storage.from('arquivos').remove([caminho]); throw e }
  }
  async function salvarModelo() {
    if (!modelo.nome.trim() || !modelo.texto.trim()) return toast.error('Preencha o nome e o texto do modelo.')
    setOcupado(true)
    try {
      const desconhecidos = [...modelo.texto.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].filter((m) => !(CAMPOS_MODELO as readonly string[]).includes(m[1]))
      if (desconhecidos.length) throw new Error(`Campo desconhecido: ${desconhecidos[0][1]}`)
      await guardar(new Blob([JSON.stringify(modelo)], { type: 'application/json' }), modelo.nome.trim(), true)
      toast.success('Modelo salvo na organização para reutilizar com qualquer cliente.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  function validarCliente() {
    if (identidade.isLoading) throw new Error('Aguarde o carregamento da identidade do cliente.')
    if (identidade.isError && !identidades[empresaId]) throw new Error('Não foi possível carregar a identidade. Selecione as opções novamente antes de gerar.')
    if (!empresas.some((e) => e.id === empresaId)) throw new Error('Selecione o cliente do documento.')
    if (processo && empresaId !== processo.empresa_id) throw new Error('Use a empresa vinculada ao processo.')
  }
  function documentoAtual() {
    if (!permiteCategoria(modelo.categoria)) throw new Error('Este tipo de documento não está liberado.')
    validarCliente()
    if (!modelo.nome.trim() || !modelo.texto.trim()) throw new Error('Preencha o nome e o texto do documento.')
    return gerarDocumento(modelo, dados, itens, opcoes)
  }
  function tituloSaida(tipo: TipoSaida) {
    return tipo === 'pacote' ? TITULO_PACOTE : tipo === 'coletanea' ? TITULO_COLETANEA : modelo.nome
  }
  async function prepararPdf(tipo: TipoSaida) {
    if ((tipo === 'pacote' && (!propostas || !declaracoes || modelo.categoria !== 'proposta'))
      || (tipo === 'coletanea' && !declaracoes)
      || (tipo === 'documento' && !permiteCategoria(modelo.categoria))) throw new Error('Este tipo de documento não está liberado.')
    validarCliente()
    const temProposta=tipo==='pacote'||tipo==='documento'&&modelo.categoria==='proposta'
    if(temProposta&&consultando)throw new Error('Aguarde a consulta aos itens antes de gerar a proposta.')
    if (preview && tipoPrevia === tipo && (!temProposta||itensDaPrevia.current===JSON.stringify(itens))) return preview
    if (tipo === 'coletanea') return gerarPdfColetanea(coletanea, dados, opcoes)
    if (tipo === 'pacote') return gerarPdfPacote(modelo, coletanea, dados, itens, opcoes)
    if (!modelo.nome.trim() || !modelo.texto.trim()) throw new Error('Preencha o nome e o texto do documento.')
    return gerarPdfDocumento(modelo, dados, itens, opcoes)
  }
  async function visualizar(tipo: TipoSaida = 'documento') {
    setOcupado(true)
    try { setPreview(await prepararPdf(tipo)); itensDaPrevia.current=JSON.stringify(itens); setTipoPrevia(tipo); setAba('previa') }
    catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  function adicionarDeclaracao(declaracao = modelo) {
    if (!declaracoes) return
    if (declaracao.categoria !== 'declaracao' || !declaracao.nome.trim() || !declaracao.texto.trim()) return toast.error('Preencha o título e o texto da declaração.')
    if (coletanea.length >= 30 && !coletanea.some(m => m.id === declaracao.id)) return toast.error('Use até 30 declarações por coletânea.')
    setColetanea(lista => lista.some(m => m.id === declaracao.id) ? lista.map(m => m.id === declaracao.id ? { ...declaracao } : m) : [...lista, { ...declaracao }])
    setPreview(null); setAba('coletanea')
    toast.success('Declaração incluída na coletânea.')
  }
  function inserirCampo(campo: string) {
    const el = textoRef.current, inicio = el?.selectionStart ?? modelo.texto.length, fim = el?.selectionEnd ?? inicio
    const token = '{{' + campo + '}}'
    setModelo(m => ({ ...m, texto: m.texto.slice(0, inicio) + token + m.texto.slice(fim) })); setPreview(null)
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(inicio + token.length, inicio + token.length) })
  }
  async function salvarDocumento(tipo: TipoSaida = 'documento') {
    setOcupado(true)
    try {
      const pdf = await prepararPdf(tipo)
      const categoria = tipo === 'coletanea' ? 'declaracao' : tipo === 'pacote' ? 'proposta' : modelo.categoria
      await guardar(new Blob([pdf], { type: 'application/pdf' }), `${tituloSaida(tipo)} · ${dados.razao_social} · ${dados.processo}.pdf`, false, undefined, categoria)
      setPreview(pdf); itensDaPrevia.current=JSON.stringify(itens); setTipoPrevia(tipo); toast.success('Documento salvo na lista deste cliente ou processo.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  function baixar() {
    try {
      const url = URL.createObjectURL(new Blob([documentoAtual()], { type: 'text/html;charset=utf-8' }))
      const a = document.createElement('a'); a.href = url; a.download = nomeArquivoDocumento(modelo.nome, dados.processo, 'html'); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { toast.error(mensagemErro(e)) }
  }
  async function baixarPdf(tipo: TipoSaida = 'documento') {
    setOcupado(true)
    try {
      const pdf = await prepararPdf(tipo)
      const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))
      const a = document.createElement('a'); a.href = url; a.download = nomeArquivoDocumento(tituloSaida(tipo), dados.processo, 'pdf'); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const alterar = (k: keyof DadosDocumento, v: string) => { setDados((d) => ({ ...d, [k]: v })); setPreview(null) }
  const alterarItem = (n: number, k: keyof typeof ROTULOS_ITEM, v: string) => { setItens((lista) => lista.map((i, j) => j === n ? { ...i, [k]: v } : i)); setPreview(null) }
  let total: number | null = null
  try { total = totaisProposta(itens.filter((i) => i.incluir !== false)).total } catch { /* valores ainda em edição */ }
  const selecionados = itens.filter((i) => i.incluir !== false).length
  const normalizar=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
  const gruposDe=(i:ItemEditavel)=>[i.grupoEdital&&`Grupo ${i.grupoEdital}`,i.loteEdital&&`Lote ${i.loteEdital}`].filter((x):x is string=>!!x)
  const grupos=[...new Set(itens.flatMap(gruposDe))].sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:true}))
  const alvos=itens.map((i,n)=>({i,n})).filter(({i})=>(!grupoItem||gruposDe(i).includes(grupoItem))&&normalizar(`${i.numero} ${i.descricao}`).includes(normalizar(buscaItem)))
  const indices=new Set(alvos.map(({n})=>n))
  function selecionarItens(incluir:boolean){setItens(l=>l.map((i,n)=>indices.has(n)?{...i,incluir}:i));setPreview(null)}
  const filtrando=!!(buscaItem.trim()||grupoItem)
  const totalPaginas = Math.max(1, Math.ceil(alvos.length / ITENS_POR_PAGINA))
  const paginaAtual = Math.min(paginaItens, totalPaginas - 1)
  const primeiroItem = paginaAtual * ITENS_POR_PAGINA
  const saidaAtiva = aba === 'previa' && preview ? tipoPrevia : 'documento'
  const declaracoesSistema = MODELOS_DOCUMENTO.filter(m => m.categoria === 'declaracao')
  const gerais = declaracoesSistema.filter(m => !m.condicional)
  const condicionais = declaracoesSistema.filter(m => m.condicional)
  const foraDaColetanea = (m: ModeloDocumento) => !coletanea.some(c => c.id === m.id)
  const modelosRapidos = gerais.filter(foraDaColetanea)
  const modelosParaRevisar = condicionais.filter(foraDaColetanea)
  function moverDeclaracao(n: number, delta: number) {
    setColetanea(lista => {
      if (n + delta < 0 || n + delta >= lista.length) return lista
      const proxima = [...lista]
      proxima[n] = lista[n + delta]
      proxima[n + delta] = lista[n]
      return proxima
    })
    setPreview(null)
  }
  const mover = (n: number, delta: number) => { setItens((lista) => { const proxima = [...lista]; [proxima[n], proxima[n + delta]] = [proxima[n + delta], proxima[n]]; return proxima }); setPreview(null) }
  return <fieldset disabled={ocupado} className="min-w-0 space-y-5">
    <div className="flex items-start gap-3 rounded-xl border bg-card p-4 sm:p-5"><IconeFuncionalidade icone={FilePenLine} /><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Estúdio de documentos</p><h3 className="mt-1 text-xl font-semibold">A sua empresa, bem apresentada.</h3><p className="mt-2 text-sm text-muted-foreground">{propostas ? 'Personalize a identidade, escolha os itens e confira a proposta antes de salvar ou exportar.' : 'Personalize a identidade e confira as declarações antes de salvar ou exportar.'}</p></div></div>
    {oportunidade && <div className="space-y-1 rounded-xl border bg-muted/40 p-4 text-sm">
      <p className="font-semibold">Dados da oportunidade · {oportunidade.controle}</p>
      <p className="text-muted-foreground">Revise os dados do edital e da sua empresa antes de exportar. Nenhum documento é enviado ao portal.</p>
      {propostas && <p className="text-muted-foreground">{oficiais.length} item(ns) trazido(s) do edital. Na aba Itens, escolha o que vai ofertar e informe seus próprios preços.</p>}
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo rotulo={oportunidade ? 'Empresa proponente' : 'Cliente'} htmlFor="gd-empresa"><Select id="gd-empresa" value={empresaId} disabled={!!processo || ocupado} onChange={(e) => mudarEmpresa(e.target.value)}><option value="">Selecione…</option>{empresas.map((e) => <option key={e.id} value={e.id}>{e.razao_social}</option>)}</Select></Campo>
      <Campo rotulo="Modelo" htmlFor="gd-modelo" ajuda="Escolha entre os modelos liberados. Confira o texto e o edital antes de usar.">
        <Select id="gd-modelo" value={modelo.id} onChange={(e) => void escolher(e.target.value)}>
          {propostas && <optgroup label="Proposta do sistema">{MODELOS_DOCUMENTO.filter(m => m.categoria === 'proposta').map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>}
          {declaracoes && <optgroup label="Declarações mais comuns">{gerais.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>}
          {declaracoes && condicionais.length > 0 && <optgroup label="Declarações conforme o edital ou a empresa">{condicionais.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>}
          {modelosDaOrganizacao.length > 0 && <optgroup label="Modelos da organização">{modelosDaOrganizacao.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>}
        </Select>
      </Campo>
    </div>
    {modelo.categoria === 'declaracao' && <div className="space-y-1 rounded-xl border bg-muted/30 p-3 text-sm">
      <p className="font-semibold">Confira a declaração antes de usar</p>
      {modelo.quandoUsar && <p className="text-muted-foreground">{modelo.quandoUsar}</p>}
      <p className="text-muted-foreground">O LicitaForce preenche os dados, mas não verifica as afirmações feitas pela empresa. Se o edital pedir texto próprio ou preenchimento no portal, siga a instrução do edital.</p>
    </div>}
    {(modelos.isError || identidade.isError) && <p role="alert" className="text-sm text-destructive">Não foi possível carregar um dos padrões salvos. Tente novamente antes de gerar o documento.</p>}
    <Abas abas={[{ id: 'identidade', rotulo: 'Identidade visual' }, { id: 'dados', rotulo: 'Dados e condições' }, ...(modelo.categoria === 'proposta' ? [{ id: 'itens', rotulo: `Itens (${selecionados})` }] : []), { id: 'texto', rotulo: 'Texto e modelo' }, ...(declaracoes ? [{ id: 'coletanea', rotulo: `Coletânea (${coletanea.length})` }] : []), { id: 'previa', rotulo: 'Prévia' }]} atual={aba} aoTrocar={setAba} />
    {aba === 'identidade' && <div className="space-y-4">
      <fieldset disabled={!empresaId || identidade.isLoading} className="space-y-4">
        {!empresaId && <p className="text-sm text-muted-foreground">Selecione o cliente para personalizar a identidade.</p>}
        <div className="flex flex-wrap items-center gap-5 rounded-xl border p-4">
          <div className="flex h-24 w-44 items-center justify-center rounded-lg border border-dashed bg-white">{opcoes.logo ? <img src={opcoes.logo} alt="Logo deste cliente" className="max-h-20 max-w-40 object-contain" /> : <span className="px-3 text-center text-xs text-slate-400">Sua logo na proposta</span>}</div>
          <div className="space-y-2"><Campo rotulo="Logo do cliente" htmlFor="gd-logo" ajuda="PNG ou JPG, até 2 MB. A proporção da imagem será preservada."><Input id="gd-logo" type="file" accept="image/png,image/jpeg" onChange={(e) => void carregarLogo(e.target.files?.[0])} /></Campo>{opcoes.logo && <button type="button" className="text-xs text-destructive" onClick={() => mudarOpcoes({ logo: '' })}>Remover logo</button>}</div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2"><Campo rotulo="Estilo de apresentação" htmlFor="gd-estilo"><Select id="gd-estilo" value={opcoes.estilo} onChange={(e) => mudarOpcoes({ estilo: e.target.value as OpcoesDocumento['estilo'] })}><option value="executivo">Executivo · destaque para sua marca</option><option value="classico">Clássico · elegante para impressão</option></Select></Campo><Campo rotulo="Cor da empresa" htmlFor="gd-cor"><div className="flex items-center gap-3"><input id="gd-cor" type="color" value={opcoes.cor} onChange={(e) => mudarOpcoes({ cor: e.target.value })} className="h-10 w-16 cursor-pointer rounded border" />{['#17334b','#175247','#523b68','#303b49'].map((cor) => <button key={cor} type="button" title={cor} aria-label={`Usar cor ${cor}`} aria-pressed={opcoes.cor === cor} className="h-7 w-7 rounded-full border-2 border-white shadow" style={{ background: cor }} onClick={() => mudarOpcoes({ cor })} />)}</div></Campo></div>
        <div className="flex flex-wrap gap-5 text-sm">{propostas && <label className="flex items-center gap-2"><input type="checkbox" checked={opcoes.mostrarMarca} onChange={(e) => mudarOpcoes({ mostrarMarca: e.target.checked })} />Exibir marca e modelo dos itens</label>}<label className="flex items-center gap-2"><input type="checkbox" checked={opcoes.mostrarAssinatura} onChange={(e) => mudarOpcoes({ mostrarAssinatura: e.target.checked })} />Incluir bloco de assinatura</label></div>
        {podeEditar && <Button variante="contorno" onClick={() => void salvarIdentidade()}>Salvar identidade e padrões deste cliente</Button>}
        <p className="text-xs text-muted-foreground">A logo e as cores ficam vinculadas a este cliente. Os modelos de texto podem ser reutilizados com outras empresas.</p>
      </fieldset>
    </div>}
    {aba === 'dados' && <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2">{CAMPOS_MODELO.filter((k) => modelo.categoria === 'proposta' || !['validade','entrega','pagamento'].includes(k)).map((k) => <Campo key={k} rotulo={ROTULOS[k]} htmlFor={`gd-${k}`}>{['objeto', 'entrega', 'pagamento'].includes(k) ? <Textarea id={`gd-${k}`} rows={3} value={dados[k]} onChange={e => alterar(k,e.target.value)} /> : <Input id={`gd-${k}`} value={dados[k]} onChange={(e) => alterar(k,e.target.value)} />}</Campo>)}</div><Campo rotulo="Condições adicionais / garantia" htmlFor="gd-observacoes"><Textarea id="gd-observacoes" rows={3} value={opcoes.observacoes} onChange={(e) => mudarOpcoes({ observacoes: e.target.value })} placeholder={modelo.categoria === "proposta" ? "Informações complementares desta proposta" : "Informações complementares deste documento"} /></Campo><Campo rotulo="Dados bancários (opcional)" htmlFor="gd-banco"><Textarea id="gd-banco" rows={2} value={opcoes.dadosBancarios} onChange={(e) => mudarOpcoes({ dadosBancarios: e.target.value })} placeholder="Banco, agência, conta e titular" /></Campo></div>}
    {aba === 'texto' && <div className="space-y-4"><Campo rotulo="Título do documento" htmlFor="gd-titulo"><Input id="gd-titulo" value={modelo.nome} onChange={(e) => { const nome = e.target.value; setModelo(m => ({ ...m, nome })); setPreview(null) }} /></Campo><Campo rotulo="Texto padronizado" htmlFor="gd-texto" ajuda="Os campos entre chaves duplas são preenchidos com os dados do cliente e da licitação."><Textarea ref={textoRef} id="gd-texto" rows={10} value={modelo.texto} onChange={(e) => { const texto = e.target.value; setModelo(m => ({ ...m, texto })); setPreview(null) }} /></Campo><div className="space-y-2"><p className="text-xs text-muted-foreground">Clique para inserir um campo no ponto do texto em que estiver o cursor.</p><div className="flex flex-wrap gap-2">{CAMPOS_MODELO.filter(k => propostas || !["validade","entrega","pagamento"].includes(k)).map(k => <button key={k} type="button" className="rounded-md border px-2 py-1 text-xs hover:bg-muted" onClick={() => inserirCampo(k)}>{ROTULOS[k]}</button>)}</div></div>{modelo.categoria === 'declaracao' && <Button variante="contorno" onClick={() => adicionarDeclaracao()}>{coletanea.some(m => m.id === modelo.id) ? 'Atualizar na coletânea' : 'Adicionar à coletânea'}</Button>}{podeEditar && <Button variante="contorno" onClick={() => void salvarModelo()}>Salvar como novo modelo de texto</Button>}<p className="text-xs text-muted-foreground">Confira as exigências do edital antes de assinar a proposta ou declaração.</p></div>}
    {aba === 'itens' && modelo.categoria === 'proposta' && <div className="space-y-4">
      {consultando && <p role="status" className="text-sm text-muted-foreground">Consultando os itens do edital e do processo…</p>}
      {(fonteIncompleta||falhaConsulta||(controle||oportunidade)&&!consultando&&!oficiais.length) && <div role="status" className="space-y-2 rounded-md border p-3 text-sm">
        <p>{fonteIncompleta?'Exibindo os itens disponíveis. A consulta ao PNCP ficou incompleta; pode haver outros no edital.':falhaConsulta?'Não foi possível carregar uma das fontes dos itens. Confira o edital e tente novamente.':'A fonte oficial não retornou itens. Confira o edital e adicione manualmente se necessário.'}</p>
        <Button tamanho="sm" variante="contorno" disabled={consultando} onClick={tentarItens}>Tentar carregar itens novamente</Button>
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button tamanho="sm" variante="contorno" onClick={()=>{setBuscaItem('');setGrupoItem('');setItens(l=>[...l,vazio()]);setPaginaItens(Math.floor(itens.length/ITENS_POR_PAGINA));setPreview(null)}}>Adicionar item manual</Button>
        <Button tamanho="sm" variante="fantasma" disabled={!alvos.length} onClick={()=>selecionarItens(true)}>{filtrando?'Incluir itens do filtro':'Selecionar todos'}</Button>
        <Button tamanho="sm" variante="fantasma" disabled={!alvos.length} onClick={()=>selecionarItens(false)}>{filtrando?'Excluir itens do filtro':'Desmarcar todos'}</Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Campo rotulo="Buscar item" htmlFor="gd-buscar-item"><Input id="gd-buscar-item" value={buscaItem} onChange={e=>{setBuscaItem(e.target.value);setPaginaItens(0)}} placeholder="Número ou descrição" /></Campo>
        {grupos.length>0&&<Campo rotulo="Grupo ou lote" htmlFor="gd-grupo-item"><Select id="gd-grupo-item" value={grupoItem} onChange={e=>{setGrupoItem(e.target.value);setPaginaItens(0)}}><option value="">Todos os grupos e lotes</option>{grupos.map(g=><option key={g}>{g}</option>)}</Select></Campo>}
      </div>
      {!alvos.length&&<p className="text-sm text-muted-foreground">Nenhum item corresponde ao filtro.</p>}
      {totalPaginas > 1 && <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="Páginas dos itens">
        <Button tamanho="sm" variante="contorno" disabled={paginaAtual === 0} onClick={() => setPaginaItens(paginaAtual - 1)}>Itens anteriores</Button>
        <span>Página {paginaAtual + 1} de {totalPaginas} · {alvos.length} itens</span>
        <Button tamanho="sm" variante="contorno" disabled={paginaAtual === totalPaginas - 1} onClick={() => setPaginaItens(paginaAtual + 1)}>Próximos itens</Button>
      </div>}
      {alvos.slice(primeiroItem, primeiroItem + ITENS_POR_PAGINA).map(({i,n}) => {
        return <div key={i.origemId??n} className={`space-y-3 rounded-xl border p-4 ${i.incluir===false?'bg-muted/40 opacity-60':''}`}><div className="flex flex-wrap items-center gap-3 text-sm"><label className="mr-auto flex items-center gap-2 font-semibold"><input type="checkbox" checked={i.incluir!==false} onChange={(e)=>{setItens(l=>l.map((v,j)=>j===n?{...v,incluir:e.target.checked}:v));setPreview(null)}} />Incluir item {i.numero||n+1}</label>{gruposDe(i).length>0&&<span className="text-xs text-muted-foreground">{gruposDe(i).join(' · ')}</span>}<button type="button" disabled={filtrando||n===0} className="text-xs disabled:opacity-30" onClick={()=>mover(n,-1)}>Subir</button><button type="button" disabled={filtrando||n===itens.length-1} className="text-xs disabled:opacity-30" onClick={()=>mover(n,1)}>Descer</button><button type="button" className="text-xs text-primary" onClick={()=>{setItens(l=>[...l.slice(0,n+1),{...i,origemId:undefined,numero:''},...l.slice(n+1)]);setPreview(null)}}>Duplicar</button><button type="button" className="text-xs text-destructive" onClick={()=>{setItens(l=>i.origemId?l.map((v,j)=>j===n?{...v,incluir:v.incluir===false}:v):l.filter((_,j)=>j!==n));setPreview(null)}}>{i.origemId?(i.incluir===false?'Reincluir':'Excluir da proposta'):'Remover'}</button></div><div className="grid gap-3 sm:grid-cols-3">{(Object.keys(ROTULOS_ITEM) as (keyof typeof ROTULOS_ITEM)[]).map(k=><div key={k} className={k === 'descricao' ? 'sm:col-span-3' : undefined}><Campo rotulo={ROTULOS_ITEM[k]} htmlFor={`gd-i-${n}-${k}`}>{k === 'descricao' ? <Textarea id={`gd-i-${n}-${k}`} rows={3} value={i[k]} onChange={e=>alterarItem(n,k,e.target.value)} /> : <Input id={`gd-i-${n}-${k}`} inputMode={k==='quantidade'||k==='valor'?'decimal':undefined} value={i[k]} onChange={e=>alterarItem(n,k,e.target.value)} />}</Campo></div>)}</div></div>
      })}
      <div className="flex items-center justify-between rounded-xl bg-slate-900 px-5 py-4 text-white"><span className="text-sm">{selecionados} item(ns) selecionado(s)</span><strong className="text-xl">{total==null?'Complete os preços':total.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong></div>
    </div>}
    {declaracoes && aba === 'coletanea' && <div className="space-y-4">
      <div className="rounded-xl bg-muted/50 p-4 text-sm"><strong>Organize os anexos da licitação.</strong><p className="mt-1 text-muted-foreground">{propostas ? 'Gere só as declarações ou reúna a proposta e as declarações em um único PDF.' : 'Reúna as declarações em um único PDF.'} Todas usam os dados do cliente selecionado.</p></div>
      {!!modelosRapidos.length && coletanea.length < 30 && <div className="space-y-2">
        <p className="text-sm font-semibold">Adicionar modelos do sistema</p>
        <div className="flex flex-wrap gap-2">{modelosRapidos.map(m => <Button key={m.id} tamanho="sm" variante="contorno" onClick={() => adicionarDeclaracao(modelosEditados.current[m.id] ?? (modelo.id === m.id ? modelo : m))}>{m.nome}</Button>)}</div>
      </div>}
      {modelosParaRevisar.length > 0 && coletanea.length < 30 && <div className="space-y-2 rounded-xl border p-3">
        <h4 className="text-sm font-semibold">Revisar conforme o edital ou a empresa</h4>
        <p className="text-xs text-muted-foreground">Abra o modelo, confira se ele se aplica e só então adicione à coletânea.</p>
        <div className="grid gap-2 sm:grid-cols-2">{modelosParaRevisar.map(m => <div key={m.id} className="min-w-0 rounded-lg border p-2.5">
          <p className="break-words text-sm font-medium">{m.nome}</p>
          {m.quandoUsar && <p className="mt-1 text-xs text-muted-foreground">{m.quandoUsar}</p>}
          <Button className="mt-2" tamanho="sm" variante="contorno" onClick={() => void escolher(m.id, true)} aria-label={`Revisar: ${m.nome}`}>Revisar modelo</Button>
        </div>)}</div>
      </div>}
      {coletanea.length ? <ol className="space-y-3">{coletanea.map((m, n) => <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
        <span className="mr-auto text-sm font-semibold">{n + 1}. {m.nome}</span>
        <button type="button" className="text-xs text-primary" onClick={() => { modelosEditados.current[modelo.id] = modelo; setModelo({ ...m }); setAba('texto'); setPreview(null) }}>Editar texto</button>
        <button type="button" aria-label={`Subir: ${m.nome}`} className="text-xs disabled:opacity-30" disabled={n === 0} onClick={() => moverDeclaracao(n, -1)}>Subir</button>
        <button type="button" aria-label={`Descer: ${m.nome}`} className="text-xs disabled:opacity-30" disabled={n === coletanea.length - 1} onClick={() => moverDeclaracao(n, 1)}>Descer</button>
        <button type="button" aria-label={`Remover: ${m.nome}`} className="text-xs text-destructive" onClick={() => { setColetanea(lista => lista.filter((_, j) => j !== n)); setPreview(null) }}>Remover</button>
      </li>)}</ol> : <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Nenhuma declaração incluída. Para usar um modelo da organização, selecione-o e adicione-o na aba Texto e modelo.</p>}
      <div className="flex flex-wrap gap-2"><Button variante="contorno" disabled={!coletanea.length} onClick={() => void visualizar('coletanea')}>Visualizar coletânea</Button><Button variante="contorno" disabled={!coletanea.length} onClick={() => void baixarPdf('coletanea')}>Baixar coletânea PDF</Button>{podeEditar && <Button disabled={!coletanea.length} onClick={() => void salvarDocumento('coletanea')}>Salvar coletânea no cliente</Button>}</div>
      <p className="text-xs text-muted-foreground">Ao editar uma declaração incluída, clique em Atualizar na coletânea para aplicar o novo texto. As edições do modelo são preservadas enquanto esta janela estiver aberta.</p>
      {propostas && !!coletanea.length && <div className="space-y-2 rounded-xl border p-4">
        <strong className="text-sm">Proposta e declarações em um único PDF</strong>
        {modelo.categoria === 'proposta' ? <>
          <p className="text-sm text-muted-foreground">A proposta fica na frente; as declarações seguem na ordem acima. Condições adicionais e dados bancários da proposta não são repetidos nos anexos.</p>
          <div className="flex flex-wrap gap-2"><Button variante="contorno" onClick={() => void visualizar('pacote')}>Visualizar proposta e declarações</Button></div>
        </> : <p className="text-sm text-muted-foreground">Selecione seu modelo de proposta no topo e volte a esta aba para montar o PDF completo.</p>}
      </div>}
    </div>}
    {aba === 'previa' && (preview ? <div className="space-y-2"><h4 className="font-semibold">{tituloSaida(tipoPrevia)}</h4><DocumentoPrevia bytes={preview} /></div> : <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Preencha os dados e clique em Visualizar para conferir o PDF final.</div>)}
    <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t bg-card py-3"><Button variante="contorno" data-realca-icone onClick={() => void visualizar()}><IconeFuncionalidade icone={Eye} compacto />Visualizar documento</Button><Button variante="contorno" data-realca-icone onClick={() => void baixarPdf(saidaAtiva)}><IconeFuncionalidade icone={Download} compacto ordem={1} />{saidaAtiva === 'pacote' ? 'Baixar pacote PDF' : saidaAtiva === 'coletanea' ? 'Baixar coletânea PDF' : 'Baixar PDF'}</Button>{saidaAtiva === 'documento' && <Button variante="fantasma" onClick={baixar}>Baixar HTML</Button>}{podeEditar && <Button className="sm:ml-auto" data-realca-icone carregando={ocupado} onClick={() => void salvarDocumento(saidaAtiva)}>{!ocupado && <IconeFuncionalidade icone={Save} compacto corHerdada ordem={2} />}{saidaAtiva === 'pacote' ? 'Salvar pacote no cliente' : saidaAtiva === 'coletanea' ? 'Salvar coletânea no cliente' : 'Salvar documento no cliente'}</Button>}</div>
  </fieldset>
}
