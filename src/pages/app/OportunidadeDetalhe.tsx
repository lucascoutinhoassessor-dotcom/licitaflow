import CompartilharOportunidade from '@/components/CompartilharOportunidade'
import { categoriasGeracaoDocumento } from '@/lib/recursosDocumentais'
import { TarefasProcesso } from '@/components/TarefasProcesso'
import { EnviarAosMentorados } from '@/components/EnviarAosMentorados'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ExternalLink, FilePenLine, FileSearch, Plus, Share2, Users } from 'lucide-react'
import { linkPublicoOportunidade } from '@/lib/oportunidadePublica'
import { useModulos, useRecursos } from '@/hooks/useModulos'
import AcoesIAEdital from '@/components/AcoesIAEdital'
import { toast } from 'sonner'
import { RecursoLiberado } from '@/components/RecursoLiberado'
import { Badge, Button, Card, Carregando, Modal, Vazio } from '@/components/ui'
import { SeletorEmpresa, useEmpresaPadrao } from '@/components/Situacoes'
import ItensAcordeao from '@/components/ItensAcordeao'
import PotenciaisItem from '@/components/PotenciaisItem'
import IconePortal from '@/components/IconePortal'
import { IconeFuncionalidade } from '@/components/IconeFuncionalidade'
import CodigoComprasnet from '@/components/CodigoComprasnet'
import { idCompraPorControle } from '@/lib/compraFederal'
import { consultarComLimite } from '@/lib/conexao'
import ResultadosContratacaoDireta from './ResultadosContratacaoDireta'
import EmpresasDisputa from '@/components/EmpresasDisputa'
import ArquivosEdital, { BotaoArquivos } from '@/components/ArquivosEdital'
import { AnotacoesOportunidade } from '@/components/AnotacoesOportunidade'
import { chaveAnotacoes } from '@/lib/anotacoes'
import CategoriasObjeto from '@/components/CategoriasObjeto'
import { useOrg } from '@/providers/OrgProvider'
import { useLista } from '@/hooks/useDados'
import { contratacaoSemDisputa, linkCompra, type CompraPNCP } from '@/lib/pncp'
import { buscarCompra, consultarItensDoEdital } from '@/lib/importarOportunidade'
import { useAdicionarOportunidade } from '@/hooks/useAdicionarOportunidade'
import { itensDoEdital } from '@/lib/itensIndice'
import { nomeModoDisputa } from '@/lib/filtrosOportunidades'
import { codigoComprasnet, portalCompra, urlOrigem } from '@/lib/portais'
import { formatarMoeda } from '@/lib/format'
import type { Processo } from '@/types/db'
import ContagemDisputa from '@/components/ContagemDisputa'
import { ConcorrentesEdital, ConcorrentesGrupo, itemParaConcorrentes } from '@/components/ConcorrentesItem'
import { atasDaCompra, atasEnviadas, juntarAtas } from '@/lib/atas'
import { identificacaoGrupo } from '@/lib/itensEdital'
import { CartaoTermometro } from '@/components/Termometro'
import { alvoPeloNome, alvoPeloPncp } from '@/lib/termometro'
import { gruposDaCompra, idCompraComprasnet, resultadosDoEdital } from '@/lib/resultadosEdital'
import { fonteOficialDoItem } from '@/lib/fonteOficialItem'
import { atasDeEscopoVinculado, vincularItensDoPortal } from '@/lib/concorrentesVinculo'
import { oportunidadeParaDocumento, type OportunidadeDocumento } from '@/lib/oportunidadeDocumento'
import { PedidoConcorrentesApp } from '@/components/PedidoConcorrentesApp'
import { classificarContratacao } from '@/lib/cicloContratacao'
import { AvisoCicloContratacao, SeloCicloContratacao } from '@/components/CicloContratacao'

const GerarDocumento = lazy(() => import('@/components/GerarDocumento').then(m => ({ default: m.GerarDocumento })))

export default function OportunidadeDetalhe() {
  const { cnpj = '', ano = '', seq = '' } = useParams()
  const local = useLocation()
  const estado = local.state as { compra?: CompraPNCP; processo?: string } | null
  const navigate = useNavigate()
  // Guardado na abertura: os atalhos da própria página (#itens…) trocam o endereço e apagariam a origem.
  const [processoOrigem] = useState(estado?.processo)
  const voltarAoProcesso = processoOrigem ? <Link to={`/app/processos/${processoOrigem}`} replace className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
    <ArrowLeft className="h-4 w-4" /> Voltar ao processo
  </Link> : null
  const { podeEditar } = useOrg()
  const { estado: estadoModulo } = useModulos()
  const { estado: estadoRecurso } = useRecursos()
  const agentes = estadoModulo('/app/agentes') === 'liberado'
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
  // O registro oficial é consultado mesmo vindo da lista: só ele traz a situação (suspensa, revogada...) e as datas retificadas.
  const q = useQuery({ queryKey: ['oportunidade', cnpj, ano, seq], enabled: valida, queryFn: ({ signal }) => consultarComLimite(abort => buscarCompra(cnpj, ano, seq, abort), signal), staleTime: 300_000, retry: false, refetchOnWindowFocus: false })
  const oficial = q.data
  const compra = useMemo<CompraPNCP | undefined>(() => compraEstado
    ? oficial ? { ...compraEstado, situacaoCompraId: oficial.situacaoCompraId, situacaoCompraNome: oficial.situacaoCompraNome, existeResultado: oficial.existeResultado,
      dataAberturaProposta: oficial.dataAberturaProposta ?? compraEstado.dataAberturaProposta, dataEncerramentoProposta: oficial.dataEncerramentoProposta ?? compraEstado.dataEncerramentoProposta } : compraEstado
    : oficial, [compraEstado, oficial])
  const controleRota = `${cnpj}-1-${seq.padStart(6, '0')}/${ano}`
  const [pncpDemorou, setPncpDemorou] = useState<string | null>(null)
  useEffect(() => {
    if (!valida || compra || !q.isFetching) return
    const timer = setTimeout(() => setPncpDemorou(controleRota), 2800)
    return () => clearTimeout(timer)
  }, [compra, controleRota, q.isFetching, valida])
  const podeAbrirCompraFederal = estadoModulo('/app/compras') === 'liberado'
  const modoRecuperacao = !compra && (q.isError || pncpDemorou === controleRota)
  const viaCompras = useQuery({
    queryKey: ['compra-id-por-controle', controleRota],
    enabled: valida && /^\d{1,6}$/.test(seq) && modoRecuperacao && podeAbrirCompraFederal,
    queryFn: ({ signal }) => idCompraPorControle(controleRota, signal), staleTime: 600_000, retry: false,
  })
  const direta = contratacaoSemDisputa(compra?.modalidadeId, compra?.modalidadeNome, compra?.modoDisputaId)
  const concorrentes = !direta && estadoRecurso('recurso-concorrentes-edital') === 'liberado'
  const consultaItens = useQuery({ queryKey: ['itens-edital-cobertura', compra?.numeroControlePNCP], enabled: !!compra, queryFn: ({ signal }) => consultarItensDoEdital(compra!, signal), staleTime: 300_000, retry: 1 })
  const itensBase = consultaItens.data?.itens
  const temResultado = !!itensBase?.some((i) => i.temResultado)
  // Fase da contratação: regra única (cicloContratacao). Com a cópia da lista, só confirma depois do registro oficial.
  const ciclo = classificarContratacao({
    situacaoId: compra?.situacaoCompraId, situacaoNome: compra?.situacaoCompraNome, existeResultado: compra?.existeResultado,
    abertura: compra?.dataAberturaProposta, encerramento: compra?.dataEncerramentoProposta,
    itens: itensBase?.map((i) => ({ situacao: i.situacaoCompraItemNome, temResultado: i.temResultado })),
  })
  const cicloConfirmado = !compraEstado || !!oficial || q.isError
  const mostrarConcorrentes = concorrentes && ciclo.concorrentesPublicos
  const resultados = useQuery({ queryKey: ['resultados-edital', compra?.numeroControlePNCP], enabled: (direta || concorrentes) && temResultado, queryFn: ({ signal }) => resultadosDoEdital(compra!, itensBase!, signal), staleTime: 600_000, retry: 1 })
  // Mesmas consultas do quadro de empresas e da página da compra (cache compartilhado): atas do PNCP e propostas enviadas.
  const portalDoEdital = compra ? portalCompra(compra)[0] : null
  const idDaOrigem = compra && portalDoEdital === 'comprasnet' ? idCompraComprasnet(compra) : null
  const resolverId = useQuery({
    queryKey: ['compra-id-por-controle', compra?.numeroControlePNCP],
    enabled: concorrentes && !!compra && !idDaOrigem && (portalDoEdital === 'comprasnet' || portalDoEdital === 'outros'),
    queryFn: ({ signal }) => idCompraPorControle(compra!.numeroControlePNCP, signal),
    staleTime: 600_000, retry: false,
  })
  const idCompra = idDaOrigem ?? resolverId.data ?? null
  const vinculoExato = !idDaOrigem && !!resolverId.data
  const mapaPortal = useQuery({
    queryKey: ['mapa-itens-compra-portal', resolverId.data],
    enabled: concorrentes && vinculoExato && !!itensBase?.length,
    queryFn: ({ signal }) => gruposDaCompra(resolverId.data!, signal),
    staleTime: 600_000, retry: false,
  })
  const itens = { ...consultaItens, data: vinculoExato && mapaPortal.data && itensBase ? vincularItensDoPortal(itensBase, mapaPortal.data) : itensBase }
  const atasPncp = useQuery({ queryKey: ['atas-compra', compra?.numeroControlePNCP], enabled: mostrarConcorrentes && !!compra, staleTime: 15 * 60_000, refetchOnWindowFocus: false, retry: 1, queryFn: ({ signal }) => atasDaCompra(compra!.numeroControlePNCP, signal) })
  const enviadas = useQuery({ queryKey: ['atas-enviadas', idCompra], enabled: mostrarConcorrentes && !!idCompra, staleTime: 300_000, retry: 1, queryFn: ({ signal }) => atasEnviadas(idCompra!, signal) })
  const atasJuntas = juntarAtas(atasPncp.data, enviadas.data)
  const atasPorEscopo = (tipo: 'item' | 'grupo', numero?: number) =>
    idDaOrigem ? atasJuntas : atasDeEscopoVinculado(atasJuntas, vinculoExato && mapaPortal.data ? tipo : 'item', vinculoExato && mapaPortal.data ? numero : undefined)
  const grupoOficial = (tipo: 'grupo' | 'lote', id: string) => vinculoExato && (itens.data ?? []).some(i =>
    identificacaoGrupo(i, tipo) === id && i.numeroPortal != null && mapaPortal.data?.grupos?.[i.numeroItem] === Number(id))
  const carregandoPropostas = [atasPncp, enviadas, resolverId, mapaPortal].some(q => q.isLoading && q.fetchStatus !== 'idle')
  const carregandoResultados = consultaItens.isLoading || (resultados.isLoading && resultados.fetchStatus !== 'idle')
  const tentarNovamente = atasPncp.isError || enviadas.isError || resultados.isError || consultaItens.isError || resolverId.isError || mapaPortal.isError ? () => {
    if (resolverId.isError) void resolverId.refetch()
    if (mapaPortal.isError) void mapaPortal.refetch()
    if (consultaItens.isError) void consultaItens.refetch()
    if (atasPncp.isError) void atasPncp.refetch()
    if (enviadas.isError) void enviadas.refetch()
    if (resultados.isError) void resultados.refetch()
  } : undefined
  const processos = useLista<Processo>('processos', { porEmpresa: false })
  const importacao = useAdicionarOportunidade()
  // "Ver itens" na lista abre a página já na seção de itens.
  useEffect(() => {
    if (direta && compra && ['#contratacao', '#itens'].includes(local.hash)) document.getElementById('contratacao')?.scrollIntoView({ block: 'start' })
    else if (local.hash === '#itens' && itens.isSuccess) document.getElementById('itens')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [local.hash, itens.isSuccess, direta, compra])

  if (!valida) return <Vazio titulo="Edital não encontrado" texto="O endereço deste edital está incompleto." acao={<Link to="/app/oportunidades"><Button variante="contorno">Voltar às oportunidades</Button></Link>} />
  if (!compra) {
    if (!modoRecuperacao) return <Carregando texto="Consultando a compra…" />
    const fonte = `https://www.pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`
    return <>
      {voltarAoProcesso}
      <Card className="mb-5 p-5 text-sm" role="status">
        <h1 className="font-semibold">Consulta da compra demorando</h1>
        <p className="mt-1 text-muted-foreground">O PNCP ainda não retornou os dados desta compra. Isso não significa que a compra não exista.</p>
        <p className="mt-1 break-words text-xs text-muted-foreground">Controle PNCP: {controleRota}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {podeAbrirCompraFederal && viaCompras.data && <Link className="font-semibold text-primary underline" to={`/app/compras/${viaCompras.data}`}>Abrir compra no sistema</Link>}
          {viaCompras.isFetching && !viaCompras.data && <span>Consultando o mesmo registro no Compras.gov.br…</span>}
          {estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a className="text-sm font-semibold text-primary underline" href={fonte} target="_blank" rel="noopener noreferrer">Ver registro no PNCP</a>}
          {(q.isError || viaCompras.isError) && <Button variante="contorno" tamanho="sm" onClick={() => {
            if (q.isError) void q.refetch()
            if (viaCompras.isError) void viaCompras.refetch()
          }}>Tentar novamente</Button>}
        </div>
      </Card>
      {arquivos && <ArquivosEdital cnpj={cnpj} ano={Number(ano)} seq={Number(seq)} linkFonte={fonte} />}
    </>
  }

  if (direta) return <section id="contratacao" className="min-w-0 scroll-mt-20">
    {voltarAoProcesso ?? <Link to="/app/oportunidades" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> Voltar às oportunidades
    </Link>}
    <Card className="mb-5 p-5 sm:p-7">
      <Badge>Contratação direta</Badge>
      <h1 className="mt-2 text-xl font-bold">{compra.modalidadeNome?.trim() || (compra.modalidadeId === 9 ? 'Inexigibilidade' : 'Dispensa')} Nº {codigoComprasnet(compra)?.numero ?? compra.numeroCompra}</h1>
      <p className="text-sm text-muted-foreground">{compra.orgaoEntidade.razaoSocial} · {compra.unidadeOrgao.municipioNome}/{compra.unidadeOrgao.ufSigla}</p>
      <p className="mt-3 whitespace-pre-wrap break-words">{compra.objetoCompra}</p>
      <p className="mt-2 break-words text-xs text-muted-foreground">Controle PNCP: {compra.numeroControlePNCP}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <CompartilharOportunidade compra={compra} permiteFonteOficial={estadoRecurso('recurso-abrir-edital-portal') === 'liberado'} />
        {estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a href={linkCompra(compra)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline"><ExternalLink className="h-4 w-4" /> Ver contratação no PNCP</a>}
        {arquivos && <a href="#arquivos" className="text-sm font-semibold text-primary underline">Ver documentos publicados</a>}
        <a href="#resultado-contratacao" className="text-sm font-semibold text-primary underline">Ver resultado publicado</a>
      </div>
    </Card>
    {arquivos && <div id="arquivos" className="scroll-mt-20"><ArquivosEdital cnpj={compra.orgaoEntidade.cnpj} ano={compra.anoCompra} seq={compra.sequencialCompra} linkFonte={linkCompra(compra)} /></div>}
    <div id="resultado-contratacao" className="scroll-mt-20">
      <ResultadosContratacaoDireta resultados={resultados.data ?? []} carregando={carregandoResultados} tentarNovamente={tentarNovamente} />
    </div>
    {!!itens.data?.length && <section id="itens">
      <h2 className="mb-3 text-lg font-semibold">Itens da contratação</h2>
      <ItensAcordeao itens={itens.data} tipoEdital={compra.materialOuServico} />
    </section>}
  </section>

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
    try { await importacao.adicionar(compra!, empresa) } catch { /* useSalvar mostra o erro */ }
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
      {voltarAoProcesso ?? <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/app/oportunidades'))} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Voltar às oportunidades
      </button>}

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
        <SeloCicloContratacao ciclo={ciclo} className="mt-3 justify-center" />
        {compra.dataEncerramentoProposta && (
          <ContagemDisputa data={compra.dataEncerramentoProposta} className="mt-4 justify-center" />
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <CompartilharOportunidade compra={compra} permiteFonteOficial={estadoRecurso('recurso-abrir-edital-portal') === 'liberado'} />
          {origem && estadoRecurso('recurso-abrir-edital-portal') === 'liberado' && <a href={origem} target="_blank" rel="noopener noreferrer"><Button variante="contorno" tamanho="sm"><ExternalLink className="h-4 w-4" />Acessar no portal</Button></a>}
          {mostrarConcorrentes && <a href="#empresas-identificadas" className="inline-flex items-center px-2 text-sm font-semibold text-primary underline">Ver empresas identificadas</a>}
          <RecursoLiberado id="recurso-arquivos-edital"><BotaoArquivos /></RecursoLiberado>
          <Button variante="contorno" tamanho="sm" onClick={compartilhar}><Share2 className="h-4 w-4" />Compartilhar</Button>
          {podeEditar && categorias.alguma && estadoModulo('/app/documentos') === 'liberado' && <RecursoLiberado id="recurso-gerar-propostas-declaracoes"><Button variante="contorno" tamanho="sm" data-realca-icone disabled={(categorias.propostas && itens.isLoading) || processos.isLoading} onClick={abrirDocumentos}><IconeFuncionalidade icone={FilePenLine} compacto />{acaoDocumento}</Button></RecursoLiberado>}
          {agentes && <AcoesIAEdital controle={compra.numeroControlePNCP} leitor={estadoRecurso('recurso-agente-leitor') === 'liberado'} fornecedores={estadoRecurso('recurso-fornecedores-ia') === 'liberado'} />}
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

      {/* Mostra o que estiver disponível no sistema, inclusive quando ainda não há cobertura. */}
      {concorrentes && !mostrarConcorrentes && <AvisoCicloContratacao ciclo={ciclo} className="mb-5" />}
      {mostrarConcorrentes && <EmpresasDisputa colocacoes={resultados.data} atas={atasJuntas} carregandoAtas={carregandoPropostas} carregandoResultados={carregandoResultados} tentarNovamente={tentarNovamente} />}

      {existente && <details className="mb-5 rounded-xl border p-4"><summary className="cursor-pointer font-semibold">Tarefas e checklist deste certame</summary><div className="mt-4"><TarefasProcesso processo={existente} podeEditar={podeEditar}/></div></details>}

      {arquivos && <div id="arquivos" className="scroll-mt-20"><ArquivosEdital cnpj={compra.orgaoEntidade.cnpj} ano={compra.anoCompra} seq={compra.sequencialCompra} linkFonte={linkCompra(compra)} /></div>}

      <section id="itens">
        <h2 className="mb-3 text-lg font-semibold">Itens do edital</h2>
        {mostrarConcorrentes && cicloConfirmado && idCompra && itens.data && <PedidoConcorrentesApp ciclo={ciclo} idCompra={idCompra} itens={itens.data.map((i) => i.numeroPortal ?? i.numeroItem)} temPropostas={Boolean(atasJuntas?.itens?.some((sec) => sec.fonte === 'portal' && sec.empresas.length > 0))} />}
        {itens.isLoading ? <Carregando texto="Carregando itens…" /> : itens.isError ? (
          <Card className="p-5 text-sm">Não foi possível carregar os itens agora. <button className="font-semibold text-primary underline" onClick={() => itens.refetch()}>Tentar novamente</button></Card>
        ) : (
          <ItensAcordeao itens={itens.data ?? []} tipoEdital={compra.materialOuServico} abrirItem={() => concorrentes && (itens.data?.length ?? 0) === 1} extra={(i) => {
            const urlOficial = fonteOficialDoItem(idCompra, i, itens.data ?? [], mostrarConcorrentes && estadoRecurso('recurso-abrir-edital-portal') === 'liberado')
            return <>
              <PotenciaisItem item={i} tipoEdital={compra.materialOuServico} />
              {mostrarConcorrentes && <ConcorrentesEdital item={i} todos={itens.data ?? []} colocacoes={resultados.data} atas={atasPorEscopo('item', i.numeroPortal)} carregando={carregandoPropostas || carregandoResultados} tentarNovamente={tentarNovamente} />}
              {urlOficial && <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <a href={urlOficial} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1.5 font-semibold text-primary underline">
                  <ExternalLink aria-hidden="true" className="h-4 w-4" />Ver propostas no Compras.gov.br
                </a>
                <span>Abre a consulta oficial deste item em outra aba.</span>
              </div>}
            </>
          }} extraGrupo={(tipo, id) => mostrarConcorrentes && /^\d+$/.test(id) && <ConcorrentesGrupo tipo={tipo} numero={Number(id)} membros={(itens.data ?? []).filter((i) => identificacaoGrupo(i, tipo) === id).map((i) => itemParaConcorrentes(i, resultados.data))} atas={atasPorEscopo('grupo', grupoOficial(tipo, id) ? Number(id) : undefined)} carregando={carregandoPropostas || carregandoResultados} tentarNovamente={tentarNovamente} />} />
        )}
      </section>
    </>
  )
}
