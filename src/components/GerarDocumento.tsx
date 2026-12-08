import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Abas, Button, Campo, Input, Select, Textarea } from '@/components/ui'
import { useOrg } from '@/providers/OrgProvider'
import { useLista, useSalvar } from '@/hooks/useDados'
import { supabase, mensagemErro } from '@/lib/supabase'
import { CAMPOS_MODELO, MODELOS_DOCUMENTO, OPCOES_DOCUMENTO, gerarDocumento, totaisProposta, validarOpcoesDocumento, type DadosDocumento, type ItemProposta, type ModeloDocumento, type OpcoesDocumento } from '@/lib/documentosPadronizados'
import { gerarPdfDocumento } from '@/lib/documentoPdf'
import type { Documento, Processo, ProcessoItem } from '@/types/db'

const vazio = (): ItemProposta => ({ numero: '', descricao: '', unidade: 'UN', marca: '', quantidade: '1', valor: '' })
const numero = (n: number | null | undefined) => n == null ? '' : String(n).replace('.', ',')
const ROTULOS: Record<keyof DadosDocumento, string> = { razao_social: 'Razão social', cnpj: 'CNPJ', endereco: 'Endereço', email: 'E-mail', telefone: 'Telefone', representante: 'Representante / signatário', orgao: 'Órgão destinatário', processo: 'Número do processo / edital', objeto: 'Objeto', local: 'Cidade / UF', data: 'Data', validade: 'Validade da proposta', entrega: 'Condições de entrega', pagamento: 'Condições de pagamento' }
const ROTULOS_ITEM = { numero: 'Número / lote', descricao: 'Descrição', unidade: 'Unidade', marca: 'Marca / modelo', quantidade: 'Quantidade', valor: 'Preço unitário (R$)' }

export function GerarDocumento({ processo }: { processo?: Processo }) {
  const { org, empresa, empresas, podeEditar } = useOrg()
  const qc = useQueryClient()
  const [aba, setAba] = useState('identidade')
  const [identidades, setIdentidades] = useState<Record<string, OpcoesDocumento>>({})
  const [empresaId, setEmpresaId] = useState(processo?.empresa_id ?? empresa?.id ?? (empresas.length === 1 ? empresas[0].id : ''))
  const inicial = empresas.find((e) => e.id === empresaId)
  const [dados, setDados] = useState<DadosDocumento>(() => ({
    razao_social: inicial?.razao_social ?? '', cnpj: inicial?.cnpj ?? '', endereco: Object.values(inicial?.endereco ?? {}).filter(Boolean).join(', '), email: inicial?.email ?? '', telefone: inicial?.telefone ?? '', representante: '', orgao: processo?.orgao_nome ?? '', processo: processo?.numero ?? '', objeto: processo?.objeto ?? '', local: [inicial?.municipio, inicial?.uf].filter(Boolean).join(' / '), data: new Date().toLocaleDateString('pt-BR'), validade: '', entrega: '', pagamento: '',
  }))
  const [modelo, setModelo] = useState<ModeloDocumento>({ ...MODELOS_DOCUMENTO[0] })
  const [itens, setItens] = useState<ItemProposta[]>([vazio()])
  const [ocupado, setOcupado] = useState(false)
  const [preview, setPreview] = useState('')
  const quadro = useRef<HTMLIFrameElement>(null)
  const modelos = useLista<Documento>('documentos', { porEmpresa: false, chave: ['modelos-padronizados'], filtro: (q) => q.eq('tipo', 'modelo_padronizado'), ordem: ['nome'] })
  const itensProcesso = useLista<ProcessoItem>('processo_itens', { porEmpresa: false, habilitado: !!processo, chave: ['modelo', processo?.id], filtro: (q) => q.eq('processo_id', processo?.id), ordem: ['numero_item'] })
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
  const mudarOpcoes = (parcial: Partial<OpcoesDocumento>) => { setIdentidades((atual) => ({ ...atual, [empresaId]: { ...opcoes, ...parcial } })); setPreview('') }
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
    setDados((d) => ({ ...d, razao_social: e?.razao_social ?? '', cnpj: e?.cnpj ?? '', endereco: Object.values(e?.endereco ?? {}).filter(Boolean).join(', '), email: e?.email ?? '', telefone: e?.telefone ?? '', local: [e?.municipio, e?.uf].filter(Boolean).join(' / '), representante: '' })); setPreview('')
  }
  async function escolher(id: string) {
    const padrao = MODELOS_DOCUMENTO.find((m) => m.id === id)
    setPreview('')
    setAba('dados')
    if (padrao) { setModelo({ ...padrao }); return }
    const doc = modelos.data?.find((m) => m.id === id)
    if (!doc?.storage_path) return
    setOcupado(true)
    try {
      const { data, error } = await supabase.storage.from('arquivos').download(doc.storage_path)
      if (error) throw error
      const m = JSON.parse(await data.text())
      if (!m || typeof m.nome !== 'string' || typeof m.texto !== 'string' || !['proposta', 'declaracao'].includes(m.categoria)) throw new Error('Modelo inválido.')
      setModelo({ id, nome: m.nome, texto: m.texto, categoria: m.categoria })
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  async function guardar(blob: Blob, nome: string, comoModelo: boolean, tipo?: string) {
    if (!podeEditar || !org) throw new Error('Sem permissão para salvar.')
    const caminho = `${org.id}/documentos/${crypto.randomUUID()}.${comoModelo ? 'json' : 'pdf'}`
    const { error } = await supabase.storage.from('arquivos').upload(caminho, blob, { contentType: blob.type })
    if (error) throw error
    try {
      await salvar.mutateAsync({ dados: { nome, categoria: modelo.categoria, tipo: tipo ?? (comoModelo ? 'modelo_padronizado' : 'documento_padronizado'), storage_path: caminho, tamanho_bytes: blob.size, mime_type: blob.type, empresa_id: comoModelo && tipo !== 'identidade_proposta' ? null : empresaId, processo_id: comoModelo ? null : processo?.id ?? null } })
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
  function documentoAtual() {
    if (identidade.isLoading) throw new Error('Aguarde o carregamento da identidade do cliente.')
    if (identidade.isError && !identidades[empresaId]) throw new Error('Não foi possível carregar a identidade. Selecione as opções novamente antes de gerar.')
    if (!empresas.some((e) => e.id === empresaId)) throw new Error('Selecione o cliente do documento.')
    if (processo && empresaId !== processo.empresa_id) throw new Error('Use a empresa vinculada ao processo.')
    if (!modelo.nome.trim() || !modelo.texto.trim()) throw new Error('Preencha o nome e o texto do documento.')
    return gerarDocumento(modelo, dados, itens, opcoes)
  }
  function visualizar() { try { setPreview(documentoAtual()); setAba('previa') } catch (e) { toast.error(mensagemErro(e)) } }
  async function salvarDocumento() {
    setOcupado(true)
    try {
      const html = documentoAtual()
      const pdf = await gerarPdfDocumento(modelo, dados, itens, opcoes)
      await guardar(new Blob([pdf], { type: 'application/pdf' }), `${modelo.nome} · ${dados.razao_social} · ${dados.processo}.pdf`, false)
      setPreview(html); toast.success('Documento salvo na lista deste cliente ou processo.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  function baixar() {
    try {
      const url = URL.createObjectURL(new Blob([documentoAtual()], { type: 'text/html;charset=utf-8' }))
      const a = document.createElement('a'); a.href = url; a.download = `${modelo.categoria}-${dados.cnpj.replace(/\D/g, '')}.html`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { toast.error(mensagemErro(e)) }
  }
  async function baixarPdf() {
    setOcupado(true)
    try {
      documentoAtual()
      const pdf = await gerarPdfDocumento(modelo, dados, itens, opcoes)
      const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))
      const a = document.createElement('a'); a.href = url; a.download = `${modelo.categoria}-${dados.cnpj.replace(/\D/g, '')}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  const alterar = (k: keyof DadosDocumento, v: string) => { setDados((d) => ({ ...d, [k]: v })); setPreview('') }
  const alterarItem = (n: number, k: keyof ItemProposta, v: string) => { setItens((lista) => lista.map((i, j) => j === n ? { ...i, [k]: v } : i)); setPreview('') }
  let total: number | null = null
  try { total = totaisProposta(itens.filter((i) => i.incluir !== false)).total } catch { /* valores ainda em edição */ }
  const selecionados = itens.filter((i) => i.incluir !== false).length
  const mover = (n: number, delta: number) => { setItens((lista) => { const proxima = [...lista]; [proxima[n], proxima[n + delta]] = [proxima[n + delta], proxima[n]]; return proxima }); setPreview('') }
  return <fieldset disabled={ocupado} className="min-w-0 space-y-5">
    <div className="rounded-xl bg-slate-900 p-5 text-white"><p className="text-[10px] font-semibold uppercase tracking-[.25em] text-slate-400">Estúdio de documentos</p><h3 className="mt-1 text-xl font-semibold">A sua empresa, bem apresentada.</h3><p className="mt-2 text-sm text-slate-300">Personalize a identidade, escolha os itens e confira a proposta antes de salvar ou exportar.</p></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo rotulo="Cliente" htmlFor="gd-empresa"><Select id="gd-empresa" value={empresaId} disabled={!!processo || ocupado} onChange={(e) => mudarEmpresa(e.target.value)}><option value="">Selecione…</option>{empresas.map((e) => <option key={e.id} value={e.id}>{e.razao_social}</option>)}</Select></Campo>
      <Campo rotulo="Modelo" htmlFor="gd-modelo"><Select id="gd-modelo" value={modelo.id} onChange={(e) => void escolher(e.target.value)}><optgroup label="Modelos do sistema">{MODELOS_DOCUMENTO.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>{!!modelos.data?.length && <optgroup label="Modelos da organização">{modelos.data.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>}</Select></Campo>
    </div>
    {(modelos.isError || identidade.isError) && <p role="alert" className="text-sm text-destructive">Não foi possível carregar um dos padrões salvos. Tente novamente antes de gerar o documento.</p>}
    <Abas abas={[{ id: 'identidade', rotulo: 'Identidade visual' }, { id: 'dados', rotulo: 'Dados e condições' }, ...(modelo.categoria === 'proposta' ? [{ id: 'itens', rotulo: `Itens (${selecionados})` }] : []), { id: 'texto', rotulo: 'Texto e modelo' }, { id: 'previa', rotulo: 'Prévia' }]} atual={aba} aoTrocar={setAba} />
    {aba === 'identidade' && <div className="space-y-4">
      <fieldset disabled={!empresaId || identidade.isLoading} className="space-y-4">
        {!empresaId && <p className="text-sm text-muted-foreground">Selecione o cliente para personalizar a identidade.</p>}
        <div className="flex flex-wrap items-center gap-5 rounded-xl border p-4">
          <div className="flex h-24 w-44 items-center justify-center rounded-lg border border-dashed bg-white">{opcoes.logo ? <img src={opcoes.logo} alt="Logo deste cliente" className="max-h-20 max-w-40 object-contain" /> : <span className="px-3 text-center text-xs text-slate-400">Sua logo na proposta</span>}</div>
          <div className="space-y-2"><Campo rotulo="Logo do cliente" htmlFor="gd-logo" ajuda="PNG ou JPG, até 2 MB. A proporção da imagem será preservada."><Input id="gd-logo" type="file" accept="image/png,image/jpeg" onChange={(e) => void carregarLogo(e.target.files?.[0])} /></Campo>{opcoes.logo && <button type="button" className="text-xs text-destructive" onClick={() => mudarOpcoes({ logo: '' })}>Remover logo</button>}</div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2"><Campo rotulo="Estilo de apresentação" htmlFor="gd-estilo"><Select id="gd-estilo" value={opcoes.estilo} onChange={(e) => mudarOpcoes({ estilo: e.target.value as OpcoesDocumento['estilo'] })}><option value="executivo">Executivo · destaque para sua marca</option><option value="classico">Clássico · elegante para impressão</option></Select></Campo><Campo rotulo="Cor da empresa" htmlFor="gd-cor"><div className="flex items-center gap-3"><input id="gd-cor" type="color" value={opcoes.cor} onChange={(e) => mudarOpcoes({ cor: e.target.value })} className="h-10 w-16 cursor-pointer rounded border" />{['#17334b','#175247','#523b68','#303b49'].map((cor) => <button key={cor} type="button" title={cor} aria-label={`Usar cor ${cor}`} aria-pressed={opcoes.cor === cor} className="h-7 w-7 rounded-full border-2 border-white shadow" style={{ background: cor }} onClick={() => mudarOpcoes({ cor })} />)}</div></Campo></div>
        <div className="flex flex-wrap gap-5 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={opcoes.mostrarMarca} onChange={(e) => mudarOpcoes({ mostrarMarca: e.target.checked })} />Exibir marca e modelo dos itens</label><label className="flex items-center gap-2"><input type="checkbox" checked={opcoes.mostrarAssinatura} onChange={(e) => mudarOpcoes({ mostrarAssinatura: e.target.checked })} />Incluir bloco de assinatura</label></div>
        {podeEditar && <Button variante="contorno" onClick={() => void salvarIdentidade()}>Salvar identidade e padrões deste cliente</Button>}
        <p className="text-xs text-muted-foreground">A logo e as cores ficam vinculadas a este cliente. Os modelos de texto podem ser reutilizados com outras empresas.</p>
      </fieldset>
    </div>}
    {aba === 'dados' && <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2">{CAMPOS_MODELO.filter((k) => modelo.categoria === 'proposta' || !['validade','entrega','pagamento'].includes(k)).map((k) => <Campo key={k} rotulo={ROTULOS[k]} htmlFor={`gd-${k}`}><Input id={`gd-${k}`} value={dados[k]} onChange={(e) => alterar(k,e.target.value)} /></Campo>)}</div><Campo rotulo="Condições adicionais / garantia" htmlFor="gd-observacoes"><Textarea id="gd-observacoes" rows={3} value={opcoes.observacoes} onChange={(e) => mudarOpcoes({ observacoes: e.target.value })} placeholder="Informações complementares desta proposta" /></Campo><Campo rotulo="Dados bancários (opcional)" htmlFor="gd-banco"><Textarea id="gd-banco" rows={2} value={opcoes.dadosBancarios} onChange={(e) => mudarOpcoes({ dadosBancarios: e.target.value })} placeholder="Banco, agência, conta e titular" /></Campo></div>}
    {aba === 'texto' && <div className="space-y-4"><Campo rotulo="Título do documento" htmlFor="gd-titulo"><Input id="gd-titulo" value={modelo.nome} onChange={(e) => { setModelo((m) => ({ ...m,nome:e.target.value }));setPreview('') }} /></Campo><Campo rotulo="Texto padronizado" htmlFor="gd-texto" ajuda="Os campos entre chaves duplas são preenchidos com os dados do cliente e da licitação."><Textarea id="gd-texto" rows={10} value={modelo.texto} onChange={(e) => {setModelo((m) => ({...m,texto:e.target.value}));setPreview('')}} /></Campo><p className="break-words text-xs text-muted-foreground">Campos: {CAMPOS_MODELO.map((k) => `{{${k}}}`).join(', ')}</p>{podeEditar && <Button variante="contorno" onClick={() => void salvarModelo()}>Salvar como novo modelo de texto</Button>}<p className="text-xs text-muted-foreground">Confira as exigências do edital antes de assinar a proposta ou declaração.</p></div>}
    {aba === 'itens' && modelo.categoria === 'proposta' && <div className="space-y-4">
      <div className="flex flex-wrap gap-2">{processo && <Button tamanho="sm" variante="contorno" disabled={itensProcesso.isLoading || itensProcesso.isError || !itensProcesso.data?.length} onClick={() => {setItens(itensProcesso.data!.map((i) => ({numero:[i.numero_item,i.lote && `Lote ${i.lote}`].filter((v)=>v!=null&&v!=='').join(' / '),descricao:i.descricao,unidade:i.unidade||'UN',marca:i.marca_modelo||'',quantidade:numero(i.quantidade),valor:numero(i.preco_proposto_unit??i.lance_final_unit),incluir:true})));setPreview('')}}>Carregar itens do processo</Button>}<Button tamanho="sm" variante="contorno" onClick={() => {setItens((l)=>[...l,vazio()]);setPreview('')}}>Adicionar item</Button><Button tamanho="sm" variante="fantasma" onClick={()=>{setItens(l=>l.map(i=>({...i,incluir:true})));setPreview('')}}>Selecionar todos</Button><Button tamanho="sm" variante="fantasma" onClick={()=>{setItens(l=>l.map(i=>({...i,incluir:false})));setPreview('')}}>Desmarcar todos</Button></div>
      {itens.map((i,n) => <div key={n} className={`space-y-3 rounded-xl border p-4 ${i.incluir===false?'bg-muted/40 opacity-60':''}`}><div className="flex flex-wrap items-center gap-3 text-sm"><label className="mr-auto flex items-center gap-2 font-semibold"><input type="checkbox" checked={i.incluir!==false} onChange={(e)=>{setItens(l=>l.map((v,j)=>j===n?{...v,incluir:e.target.checked}:v));setPreview('')}} />Incluir item {n+1}</label><button type="button" disabled={n===0} className="text-xs disabled:opacity-30" onClick={()=>mover(n,-1)}>Subir</button><button type="button" disabled={n===itens.length-1} className="text-xs disabled:opacity-30" onClick={()=>mover(n,1)}>Descer</button><button type="button" className="text-xs text-destructive" onClick={()=>{setItens(l=>l.filter((_,j)=>j!==n));setPreview('')}}>Remover</button></div><div className="grid gap-3 sm:grid-cols-3">{(Object.keys(ROTULOS_ITEM) as (keyof typeof ROTULOS_ITEM)[]).map(k=><Campo key={k} rotulo={ROTULOS_ITEM[k]} htmlFor={`gd-i-${n}-${k}`}><Input id={`gd-i-${n}-${k}`} inputMode={k==='quantidade'||k==='valor'?'decimal':undefined} value={i[k]} onChange={e=>alterarItem(n,k,e.target.value)} /></Campo>)}</div></div>)}
      <div className="flex items-center justify-between rounded-xl bg-slate-900 px-5 py-4 text-white"><span className="text-sm">{selecionados} item(ns) selecionado(s)</span><strong className="text-xl">{total==null?'Complete os preços':total.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong></div>
    </div>}
    {aba === 'previa' && (preview ? <div className="space-y-3"><iframe ref={quadro} title="Prévia do documento" sandbox="allow-same-origin allow-modals" srcDoc={preview} className="h-[38rem] w-full rounded-xl border bg-slate-100" /><p className="text-xs text-muted-foreground">O PDF mantém a identidade visual, repete os cabeçalhos e numera as páginas.</p></div> : <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Preencha os dados e clique em Visualizar para conferir a proposta.</div>)}
    <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t bg-card py-3"><Button variante="contorno" onClick={visualizar}>Visualizar</Button><Button variante="contorno" onClick={() => void baixarPdf()}>Baixar PDF</Button><Button variante="fantasma" onClick={baixar}>Baixar HTML</Button>{podeEditar && <Button className="sm:ml-auto" carregando={ocupado} onClick={() => void salvarDocumento()}>Salvar documento no cliente</Button>}</div>
  </fieldset>
}
