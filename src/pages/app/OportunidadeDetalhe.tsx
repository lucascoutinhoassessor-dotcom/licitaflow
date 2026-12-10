import { categoriasGeracaoDocumento } from '@/lib/recursosDocumentais'
import { TarefasProcesso } from '@/components/TarefasProcesso'
import { EnviarAosMentorados } from '@/components/EnviarAosMentorados'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ExternalLink, FilePenLine, FileSearch, Plus, Share2, Users } from 'lucide-react'
import { linkPublicoOportunidade } from '@/lib/oportunidadePublica'
import { useModulos, useRecursos } from '@/hooks/useModulos'
import { rotaLeitor } from '@/lib/leitor'
import { toast } from 'sonner'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { Badge, Button, Card, Carregando, Modal, Vazio } from '@/components/ui'
import { SeletorEmpresa, useEmpresaPadrao } from '@/components/Situacoes'
import ItensAcordeao from '@/components/ItensAcordeao'
import PotenciaisItem from '@/components/PotenciaisItem'
import IconePortal from '@/components/IconePortal'
import { IconeFuncionalidade } from '@/components/IconeFuncionalidade'
import CodigoComprasnet from '@/components/CodigoComprasnet'
import EmpresasDisputa from '@/components/EmpresasDisputa'
import ArquivosEdital, { BotaoArquivos } from '@/components/ArquivosEdital'
import { AnotacoesOportunidade } from '@/components/AnotacoesOportunidade'
import { chaveAnotacoes } from '@/lib/anotacoes'
import CategoriasObjeto from '@/components/CategoriasObjeto'
import { useOrg } from '@/providers/OrgProvider'
import { useLista } from '@/hooks/useDados'
import { linkCompra, type CompraPNCP } from '@/lib/pncp'
import { buscarCompra, consultarItensDoEdital } from '@/lib/importarOportunidade'
import { useAdicionarOportunidade } from '@/hooks/useAdicionarOportunidade'
import { itensDoEdital } from '@/lib/itensIndice'
import { nomeModoDisputa } from '@/lib/filtrosOportunidades'
import { codigoComprasnet, portalCompra, urlOrigem } from '@/lib/portais'
import { formatarMoeda } from '@/lib/format'
import type { Processo } from '@/types/db'
import ContagemDisputa from '@/components/ContagemDisputa'
import { ConcorrentesEdital, ConcorrentesGrupo, itemParaConcorrentes, PropostasDaCompra } from '@/components/ConcorrentesItem'
import EnviarAta from '@/components/EnviarAta'
import { atasDaCompra, atasEnviadas, juntarAtas } from '@/lib/atas'
import { identificacaoGrupo } from '@/lib/itensEdital'
import { CartaoTermometro } from '@/components/Termometro'
import { alvoPeloNome, alvoPeloPncp } from '@/lib/termometro'
import { idCompraComprasnet, resultadosDoEdital } from '@/lib/resultadosEdital'
import { oportunidadeParaDocumento, type OportunidadeDocumento } from '@/lib/oportunidadeDocumento'

const GerarDocumento = lazy(() => import('@/components/GerarDocumento').then(m => ({ default: m.GerarDocumento })))

export default function OportunidadeDetalhe() {
  const { cnpj = '', ano = '', seq = '' } = useParams()
  const local = useLocation()
  const estado = local.state as { compra?: CompraPNCP } | null
  const navigate = useNavigate()
  const { podeEditar } = useOrg()
  const { estado: estadoModulo } = useModulos()
  const { estado: estadoRecurso } = useRecursos()
  const agentes = estadoModulo('/app/agentes') === 'liberado'
  const concorrentes = estadoRecurso('recurso-concorrentes-edital') === 'liberado'
  const arquivos = estadoRecurso('recurso-arquivos-edital') === 'liberado'
  const geraDocumentos = estadoRecurso('recurso-gerar-propostas-declaracoes')
  const categorias = categoriasGeracaoDocumento(estadoRecurso)
  const acaoDocumento = categorias.propostas && categorias.declaracoes ? 'Preparar proposta e declarações'
    : categorias.propostas ? 'Preparar proposta' : 'Preparar declarações'
  const padrao = useEmpresaPadrao()
  const [empresaId, setEmpresaId] = useState(padrao)
  const [editalDocumento, setEditalDocumento] = useState<{ dados: OportunidadeDocumento; processo?: Processo } | null>(null)
  const valida = /^\d{14}$/.test(cnpj) && /^\d{4}$/.test(ano) && /^\d+$/.test(seq)
  const compraEstado = estado?.compra && estado.compra.orgaoEntidade.cnpj === cnpj && String(estado.compra.anoCompra) === ano && String(estado.compra.sequencialCompra) === seq ? estado.compra : undefined
  const q = useQuery({ queryKey: ['oportunidade', cnpj, ano, seq], enabled: valida && !compraEstado, queryFn: ({ signal }) => buscarCompra(cnpj, ano, seq, signal), staleTime: 300_000, retry: 1 })
  const compra = compraEstado ?? q.data
  const consultaItens = useQuery({ queryKey: ['itens-edital-cobertura', compra?.numeroControlePNCP], enabled: !!compra, queryFn: ({ signal }) => consultarItensDoEdital(compra!, signal), staleTime: 300_000, retry: 1 })
  const itens = { ...consultaItens, data: consultaItens.data?.itens }
  const encerrada = !!compra?.dataEncerramentoProposta && new Date(compra.dataEncerramentoProposta) < new Date()
  const temResultado = !!itens.data?.some((i) => i.temResultado)
  const resultados = useQuery({ queryKey: ['resultados-edital', compra?.numeroControlePNCP], enabled: concorrentes && temResultado, queryFn: ({ signal }) => resultadosDoEdital(compra!, itens.data!, signal), staleTime: 600_000, retry: 1 })
  // Mesmas consultas do quadro de empresas e da página da compra (cache compartilhado): atas do PNCP e propostas enviadas.
  const idCompra = compra ? idCompraComprasnet(compra) : null
  const atasPncp = useQuery({ queryKey: ['atas-compra', compra?.numeroControlePNCP], enabled: concorrentes && !!compra && (encerrada || temResultado || !compra.dataEncerramentoProposta), staleTime: 3_600_000, retry: 1, queryFn: ({ signal }) => atasDaCompra(compra!.numeroControlePNCP, signal) })
  const enviadas = useQuery({ queryKey: ['atas-enviadas', idCompra], enabled: concorrentes && !!idCompra, staleTime: 300_000, retry: 1, queryFn: ({ signal }) => atasEnviadas(idCompra!, signal) })
  const atasJuntas = juntarAtas(atasPncp.data, enviadas.data)
  const mostrarConcorrentes = concorrentes && (encerrada || temResultado || Boolean(atasJuntas?.itens?.some((secao) => secao.empresas.length)))
  const carregandoPropostas = atasPncp.isLoading || enviadas.isLoading || resultados.isLoading
  const temHomologados = new Set(resultados.data?.map(r => r.item))
  const tentarNovamente = atasPncp.isError || enviadas.isError || resultados.isError ? () => {
    if (atasPncp.isError) void atasPncp.refetch()
    if (enviadas.isError) void enviadas.refetch()
    if (resultados.isError) void resultados.refetch()
  } : undefined
  const processos = useLista<Processo>('processos', { porEmpresa: false })
  const importacao = useAdicionarOportunidade()
  // "Ver itens" na lista abre a página já na seção de itens.
  useEffect(() => {
    if (local.hash === '#itens' && itens.isSuccess) document.getElementById('itens')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [local.hash, itens.isSuccess])

  if (!valida) return <Vazio titulo="Edital não encontrado" texto="O endereço deste edital está incompleto." acao={<Link to="/app/oportunidades"><Button variante="contorno">Voltar às oportunidades</Button></Link>} />
  if (!compra) return q.isError ? <Vazio titulo="Não foi possível abrir o edital" texto={(q.error as Error).message} acao={<Button variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button>} /> : <Carregando />

  const existente = processos.data?.find((p) => p.empresa_id === (empresaId || padrao) && p.pncp_controle === compra.numeroControlePNCP)
  const origem = urlOrigem(compra)
  const modo = nomeModoDisputa(compra.modoDisputaId)
  const podeGerarDocumento = podeEditar && estadoModulo('/app/documentos') === 'liberado' && categorias.alguma && geraDocumentos === 'liberado'
  const podeImportar = estadoRecurso('recurso-importar-oportunidade') === 'liberado'
  function abrirDocumentos() {
    if (!compra || !podeGerarDocumento) return
    setEditalDocumento({
      dados: {
        ...oportunidadeParaDocumento(compra, itens.data ?? [], codigoComprasnet(compra)?.numero),
        empresaId: empresaId || padrao,
        falhouItens: itens.isError,
      },
      processo: existente,
    })
  }
  async function adicionar() {
    if (!podeImportar || !podeEditar) return
    const empresa = empresaId || padrao
    if (!empresa) { toast.error('Selecione a empresa.'); return }
    try { const p = await importacao.adicionar(compra!, empresa); navigate(`/app/processos/${p.id}`) } catch { /* useSalvar mostra o erro */ }
  }
  // Link público: quem recebe vê o resumo com valores e itens, sem login e sem os arquivos.
  async function compartilhar() {
    const url = linkPublicoOportunidade(cnpj, ano, seq)
    const titulo = `${compra!.modalidadeNome} – ${compra!.orgaoEntidade.razaoSocial}`
    const texto = compra!.valorTotalEstimado ? `${titulo} · ${formatarMoeda(compra!.valorTotalEstimado)}` : titulo
    if (navigator.share) {
      try { await navigator.share({ title: titulo, text: texto, url }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
    }
    try { await navigator.clipboard.writeText(url); toast.success('Link copiado. Quem abrir vê a oportunidade sem precisar entrar.') }
    catch { window.prompt('Copie o link da oportunidade:', url) }
  }

  return (
    <>
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/app/oportunidades'))} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Voltar às oportunidades
      </button>

      <Card className="mb-5 p-5 text-center sm:p-8">
        <p className="flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground"><IconePortal id={portalCompra(compra)[0]} nome={portalCompra(compra)[1]} className="h-5 w-5" />{portalCompra(compra)[1]}</p>
        <h1 className="mt-1 text-lg font-bold sm:text-2xl">{compra.modalidadeNome} Nº {codigoComprasnet(compra)?.numero ?? compra.numeroCompra}</h1>
        <CodigoComprasnet compra={compra} className="mt-2 justify-center" />
        <p className="mt-1 text-sm font-semibold uppercase text-muted-foreground">{compra.orgaoEntidade.razaoSocial} · {compra.unidadeOrgao.municipioNome}/{compra.unidadeOrgao.ufSigla}</p>
        <p className="mx-auto mt-4 max-w-4xl whitespace-pre-wrap break-words text-sm font-medium sm:text-base">{compra.objetoCompra}</p>
        <CategoriasObjeto objeto={compra.objetoCompra} className="mt-3 justify-center" />
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Badge cor="verde">{compra.valorTotalEstimado ? `Valor total estimado: ${formatarMoeda(compra.valorTotalEstimado)}` : 'Valor não divulgado'}</Badge>
          {compra.srp && <Badge cor="amarelo">Registro de preço</Badge>}
          {modo && <Badge>{modo}</Badge>}
        </div>
        {compra.dataEncerramentoProposta && (
          <ContagemDisputa data={compra.dataEncerramentoProposta} className="mt-4 justify-center" />
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {origem && estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a href={origem} target="_blank" rel="noopener noreferrer"><Button variante="contorno" tamanho="sm"><ExternalLink className="h-4 w-4" />Acessar no portal</Button></a>}
          <RecursoLiberado id="recurso-arquivos-edital"><BotaoArquivos /></RecursoLiberado>
          <Button variante="contorno" tamanho="sm" onClick={compartilhar}><Share2 className="h-4 w-4" />Compartilhar</Button>
          {podeEditar && categorias.alguma && estadoModulo('/app/documentos') === 'liberado' && <RecursoLiberado id="recurso-gerar-propostas-declaracoes"><Button variante="contorno" tamanho="sm" data-realca-icone disabled={(categorias.propostas && itens.isLoading) || processos.isLoading} onClick={abrirDocumentos}><IconeFuncionalidade icone={FilePenLine} compacto />{acaoDocumento}</Button></RecursoLiberado>}
          {agentes && estadoRecurso('recurso-agente-leitor') === 'liberado' && <Link to={rotaLeitor(compra.numeroControlePNCP)}><Button tamanho="sm"><FileSearch className="h-4 w-4" />Ler edital com IA</Button></Link>}
          {agentes && estadoRecurso('recurso-fornecedores-ia') === 'liberado' && <Link to={`/app/agentes/fornecedores?controle=${encodeURIComponent(compra.numeroControlePNCP)}`}><Button variante="contorno" tamanho="sm"><Users className="h-4 w-4" />Encontrar fornecedores</Button></Link>}
          <EnviarAosMentorados compra={compra} />
        </div>
      </Card>

      {podeGerarDocumento && editalDocumento && editalDocumento.dados.controle === compra.numeroControlePNCP && <Modal aberto aoFechar={() => setEditalDocumento(null)} titulo={`${acaoDocumento} deste edital`} largo>
        <Suspense fallback={<Carregando texto="Abrindo o editor de documentos…" />}>
          <GerarDocumento
            key={compra.numeroControlePNCP}
            processo={editalDocumento.processo}
            oportunidade={{...editalDocumento.dados,itens:oportunidadeParaDocumento(compra,itens.data??[]).itens,
              falhouItens:itens.isError,parcialItens:consultaItens.data?.parcial}}
            consultandoItens={consultaItens.isFetching}
            atualizarItens={() => void consultaItens.refetch()}
          />
        </Suspense>
      </Modal>}

      {(existente || podeImportar) && <Card className="mb-5 flex flex-col items-center gap-3 p-5 text-center">
        {existente ? (
          <>
            <p className="text-sm text-muted-foreground">Este edital já está nos seus processos.</p>
            <Link to={`/app/processos/${existente.id}`}><Button>Abrir processo</Button></Link>
          </>
        ) : podeEditar ? (
          <>
            <p className="text-sm text-muted-foreground">Para acompanhar prazos, itens e documentos deste edital, adicione-o aos seus processos.</p>
            <div className="w-full max-w-sm"><SeletorEmpresa id="detalhe-empresa" valor={empresaId || padrao} aoMudar={setEmpresaId} /></div>
            <Button onClick={adicionar} carregando={importacao.ocupado} disabled={processos.isLoading}><Plus className="h-4 w-4" />Adicionar aos processos</Button>
          </>
        ) : <p className="text-sm text-muted-foreground">Peça a um administrador para adicionar este edital aos processos.</p>}
      </Card>}

      {/* Termômetro de Pagamento: nota CAPAG do órgão comprador (esfera e IBGE do PNCP; sem eles, pelo nome); federal, prazos pela UG. */}
      {estadoRecurso('recurso-agente-termometro') === 'liberado' && (() => {
        const alvoPncp = alvoPeloPncp(compra.orgaoEntidade.esferaId, compra.unidadeOrgao?.codigoIbge, compra.unidadeOrgao?.ufSigla, compra.unidadeOrgao?.codigoUnidade)
        const alvo = alvoPncp ?? alvoPeloNome(compra.orgaoEntidade.razaoSocial, compra.unidadeOrgao?.ufSigla, compra.unidadeOrgao?.municipioNome)
        return <CartaoTermometro alvo={alvo} peloNome={!alvoPncp} className="mb-5" />
      })()}

      {/* Anotações da equipe (as mesmas do processo deste edital); a IA usa nas análises. */}
      <AnotacoesOportunidade chave={chaveAnotacoes({ controle: compra.numeroControlePNCP })} />

      {/* Depois da abertura das propostas, as atas publicadas no PNCP mostram quem disputou. */}
      {mostrarConcorrentes && <EmpresasDisputa controle={compra.numeroControlePNCP} colocacoes={resultados.data} portal={(enviadas.data ?? []).flatMap((a) => a.resultado.itens ?? []).filter((i) => i.fonte === 'portal')} carregandoResultados={resultados.isLoading && resultados.fetchStatus !== 'idle'} />}

      {existente && <details className="mb-5 rounded-xl border p-4"><summary className="cursor-pointer font-semibold">Tarefas e checklist deste certame</summary><div className="mt-4"><TarefasProcesso processo={existente} podeEditar={podeEditar}/></div></details>}

      {arquivos && <div id="arquivos" className="scroll-mt-20"><ArquivosEdital cnpj={compra.orgaoEntidade.cnpj} ano={compra.anoCompra} seq={compra.sequencialCompra} linkFonte={linkCompra(compra)} /></div>}

      <section id="itens">
        <h2 className="mb-3 text-lg font-semibold">Itens do edital</h2>
        {mostrarConcorrentes && idCompra && <EnviarAta idCompra={idCompra} controle={compra.numeroControlePNCP} enviadas={enviadas.data ?? []} />}
        {itens.isLoading ? <Carregando texto="Carregando itens…" /> : itens.isError ? (
          <Card className="p-5 text-sm">Não foi possível carregar os itens agora. <button className="font-semibold text-primary underline" onClick={() => itens.refetch()}>Tentar novamente</button></Card>
        ) : <PropostasDaCompra key={compra.numeroControlePNCP} idCompra={mostrarConcorrentes ? idCompra : null} itens={(itens.data ?? []).map((i) => i.numeroPortal ?? i.numeroItem)}
          temPropostas={Boolean(atasJuntas?.itens?.some((sec) => sec.fonte === 'portal' && sec.empresas.length > 0))}>
          <ItensAcordeao itens={itens.data ?? []} tipoEdital={compra.materialOuServico} abrirItem={i => mostrarConcorrentes && ((itens.data?.length ?? 0) === 1 || temHomologados.has(i.numeroItem) || Boolean(atasJuntas?.itens?.some(sec =>
            sec.tipo === 'item' && sec.numero === (sec.fonte === 'portal' ? i.numeroPortal ?? i.numeroItem : i.numeroItem) && sec.empresas.length > 0,
          )))} extra={(i) => <>
            <PotenciaisItem item={i} tipoEdital={compra.materialOuServico} />
            {mostrarConcorrentes && <ConcorrentesEdital item={i} todos={itens.data ?? []} colocacoes={resultados.data} atas={atasJuntas} carregando={carregandoPropostas} tentarNovamente={tentarNovamente} />}
          </>} extraGrupo={(tipo, id) => mostrarConcorrentes && /^\d+$/.test(id) && <ConcorrentesGrupo tipo={tipo} numero={Number(id)} membros={(itens.data ?? []).filter((i) => identificacaoGrupo(i, tipo) === id).map((i) => itemParaConcorrentes(i, resultados.data))} atas={atasJuntas} carregando={carregandoPropostas} tentarNovamente={tentarNovamente} />} />
        </PropostasDaCompra>}
      </section>
    </>
  )
}
