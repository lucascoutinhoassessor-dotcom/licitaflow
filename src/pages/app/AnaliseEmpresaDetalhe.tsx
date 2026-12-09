import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Award, Building2, CalendarRange, ExternalLink, FileText, MapPin, ShieldAlert, ShieldCheck, Tag, Target, Trophy, XCircle } from 'lucide-react'
import BotaoInverterOrdem from '@/components/BotaoInverterOrdem'
import { ListaOcorrencias } from '@/components/OcorrenciasAta'
import { atasDaEmpresa, type AtasEmpresa, type OcorrenciaAta } from '@/lib/atas'
import { Badge, Button, Card, Carregando, Input, Vazio } from '@/components/ui'
import { analisarEmpresa, idCompraParaAta, rotaPorControle } from '@/lib/analiseEmpresa'
import { linkContratosPNCP } from '@/lib/fornecedores'
import { formatarCnpj, formatarData, formatarMoeda } from '@/lib/format'
import { cn } from '@/lib/utils'
import { consultarContatoFornecedor, type ContatoFornecedor } from '@/lib/compraFederal'
import { formatarWhatsapp } from '@/lib/telefone'

const iso = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
/** Preenche com zero os meses sem resultado, para o eixo do gráfico ficar contínuo. */
function mesesContinuos(porMes: { mes: string; itens: number; valor: number }[]) {
  if (!porMes.length) return []
  const por = new Map(porMes.map((m) => [m.mes, m])), saida: typeof porMes = []
  let [ano, mes] = porMes[0].mes.split('-').map(Number)
  const fim = porMes[porMes.length - 1].mes
  for (let k = 0; k < 120; k++) {
    const chave = `${ano}-${String(mes).padStart(2, '0')}`
    saida.push(por.get(chave) ?? { mes: chave, itens: 0, valor: 0 })
    if (chave >= fim) break
    if (++mes > 12) { mes = 1; ano++ }
  }
  return saida
}
function ultimosAnos(n: number) {
  const hoje = new Date(), inicio = new Date(); inicio.setFullYear(inicio.getFullYear() - n)
  return { de: iso(inicio), ate: iso(hoje) }
}

export default function AnaliseEmpresaDetalhe() {
  const { cnpj = '' } = useParams()
  const navigate = useNavigate()
  const [periodo, setPeriodo] = useState(() => ultimosAnos(1))
  const [antigosPrimeiro, setAntigosPrimeiro] = useState(false)
  const [rascunho, setRascunho] = useState(periodo)
  const valido = /^\d{14}$/.test(cnpj)
  const q = useQuery({ queryKey: ['analise-empresa-itens-v2', cnpj, periodo], enabled: valido, retry: 1, staleTime: 300_000, queryFn: ({ signal }) => analisarEmpresa(cnpj, periodo.de, periodo.ate, signal) })
  const cadastro = useQuery({ queryKey: ['contato-fornecedor', cnpj], enabled: valido, retry: false, staleTime: 3_600_000, queryFn: ({ signal }) => consultarContatoFornecedor(cnpj, signal) })
  if (!valido) return <Vazio titulo="CNPJ inválido" texto="Informe um CNPJ com 14 dígitos." acao={<Link to="/app/analise-empresas"><Button variante="contorno">Voltar</Button></Link>} />
  const a = q.data
  const compraPorControle = new Map<string, string>()
  for (const compra of a?.ultimos ?? []) {
    if (compra.idCompra && /^\d{17}$/.test(compra.idCompra)) compraPorControle.set(compra.controle, compra.idCompra)
  }
  const meses = mesesContinuos(a?.porMes ?? [])
  const maxMes = Math.max(1, ...meses.map((m) => m.valor))
  const nomeMes = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
  const indicadores = a ? [
    { rotulo: 'Itens vencidos', valor: a.itensVencidos.toLocaleString('pt-BR'), icone: Trophy, cor: 'from-emerald-500/25 to-teal-400/10 text-emerald-400 ring-emerald-500/30' },
    { rotulo: 'Licitações vencidas', valor: a.editaisVencidos.toLocaleString('pt-BR'), icone: Award, cor: 'from-sky-500/25 to-blue-500/10 text-sky-400 ring-sky-500/30' },
    { rotulo: 'Valor homologado', valor: formatarMoeda(a.valorHomologado), icone: FileText, cor: 'from-amber-500/25 to-yellow-300/10 text-amber-400 ring-amber-500/30' },
    { rotulo: 'Itens com benefício ME/EPP', valor: a.itensComBeneficioMeEpp.toLocaleString('pt-BR'), icone: Building2, cor: 'from-violet-500/25 to-fuchsia-400/10 text-violet-400 ring-violet-500/30' },
  ] : []

  return (
    <>
      <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/app/analise-empresas'))} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Voltar à pesquisa
      </button>

      <Card className="mb-5 p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-500">Empresa</p>
        <h1 className="mt-1 break-words text-xl font-bold sm:text-2xl">{cadastro.data?.razaoSocial ?? a?.nome ?? formatarCnpj(cnpj)}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>CNPJ {formatarCnpj(cnpj)}</span>{(cadastro.data?.porte ?? a?.porte) && <Badge>Porte · {cadastro.data?.porte ?? a?.porte}</Badge>}
          <a className="inline-flex items-center gap-1 text-primary hover:underline" href={linkContratosPNCP(cnpj)} target="_blank" rel="noopener noreferrer">Ver contratos <ExternalLink className="h-3.5 w-3.5" /></a>
        </div>
        <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setPeriodo(rascunho) }}>
          <label className="text-sm"><span className="mb-1 block font-medium">De</span><Input type="date" value={rascunho.de} max={rascunho.ate} onChange={(e) => setRascunho((p) => ({ ...p, de: e.target.value }))} /></label>
          <label className="text-sm"><span className="mb-1 block font-medium">Até</span><Input type="date" value={rascunho.ate} min={rascunho.de} onChange={(e) => setRascunho((p) => ({ ...p, ate: e.target.value }))} /></label>
          <Button type="submit" carregando={q.isFetching}>Atualizar</Button>
          <span className="text-xs text-muted-foreground">Período de até 6 anos.</span>
        </form>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Períodos rápidos">
          {[1, 3, 6].map((n) => {
            const p = ultimosAnos(n), ativo = periodo.de === p.de && periodo.ate === p.ate
            return <button key={n} type="button" aria-pressed={ativo} disabled={q.isFetching} onClick={() => { setRascunho(p); setPeriodo(p) }}
              className={`h-8 rounded-full border px-3.5 text-sm font-medium transition-colors disabled:opacity-60 ${ativo ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card hover:bg-muted'}`}>
              {n === 1 ? 'Último ano' : `Últimos ${n} anos`}</button>
          })}
        </div>
      </Card>

      <div className="mb-5 space-y-5">
        <Secao icone={<Building2 className="h-4 w-4 text-sky-400" />} titulo="Dados cadastrais do CNPJ">
          {cadastro.isLoading ? <Carregando texto="Consultando cadastro público…" /> : cadastro.isError ? (
            <p className="text-sm">O cadastro público está indisponível. <button className="font-semibold text-primary underline" onClick={() => cadastro.refetch()}>Tentar novamente</button></p>
          ) : cadastro.data ? <DadosCadastrais dados={cadastro.data} /> : <p className="text-sm text-muted-foreground">CNPJ não localizado no cadastro público.</p>}
          <a href="https://solucoes.receita.fazenda.gov.br/servicos/cnpjreva/Cnpjreva_Solicitacao.asp" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Consultar comprovante na Receita Federal <ExternalLink className="h-3.5 w-3.5" /></a>
        </Secao>
        {(q.isSuccess || q.isError) && <ParticipacaoEmpresa cnpj={cnpj} nome={a?.nome ?? cadastro.data?.razaoSocial ?? ''} compras={a?.compras ?? [...new Set(a?.ultimos.map((u) => u.controle) ?? [])]} compraPorControle={compraPorControle} />}
      </div>

      {q.isLoading ? <Carregando texto="Consultando resultados oficiais…" /> : q.isError ? (
        <Card className="p-5 text-sm"><p>{(q.error as Error).message}</p><Button className="mt-3" variante="contorno" onClick={() => q.refetch()}>Tentar novamente</Button></Card>
      ) : a && <>
        <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {indicadores.map((k) => (
            <Card key={k.rotulo} className="p-4 sm:p-5">
              <span className={cn('flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ring-1', k.cor)}><k.icone className="h-5 w-5" /></span>
              <div className="mt-3 break-words text-xl font-bold tabular-nums text-sky-500 dark:text-sky-300 sm:text-2xl">{k.valor}</div>
              <div className="mt-1 text-sm font-medium">{k.rotulo}</div>
            </Card>
          ))}
        </div>
        {a.incompleto && <p className="mb-4 text-xs text-muted-foreground">A empresa tem muitos resultados no período; a análise considera até 12.000 resultados, priorizando os mais recentes. Reduza o período para ver tudo.</p>}

        <div className="mb-5 space-y-5">
          <Secao icone={<Target className="h-4 w-4 text-emerald-400" />} titulo="Pontos fortes por itens vencidos"
            nota="Agrupamento pela descrição dos itens homologados para este CNPJ. A categoria geral do edital não define a especialidade da empresa.">
            {a.coberturaPerfil&&<p className="mb-3 text-xs text-muted-foreground">{a.coberturaPerfil.itensDetalhados.toLocaleString('pt-BR')} de {a.coberturaPerfil.itensVencidos.toLocaleString('pt-BR')} itens com descrição · {a.coberturaPerfil.comprasConsultadas} compras consultadas.{a.coberturaPerfil.incompleto?' Cobertura parcial; os números abaixo correspondem aos registros identificados.':''}{a.coberturaPerfil.listasLimitadas?` São exibidos até ${a.coberturaPerfil.limiteGrupos} grupos por lista; reduza o período para detalhar os demais.`:''}</p>}
            {!a.fortes?.length ? <p className="text-sm text-muted-foreground">A fonte ainda não retornou descrições suficientes para identificar a atuação.</p>
              : <RankingCompleto linhas={a.fortes.map((f) => ({ chave: `${f.tipo}:${f.nome}`, nome: f.nome, detalhe: `${f.itens.toLocaleString('pt-BR')} ${f.itens===1?'correspondência':'correspondências'}${f.tipo==='S'?' · Serviço':f.tipo==='M'?' · Produto':''}`, valor: f.valor, texto: formatarMoeda(f.valor) }))} />}
          </Secao>

          <Secao icone={<Tag className="h-4 w-4 text-sky-400" />} titulo="Marcas de produtos com que venceu"
            nota="Cada correspondência representa um item vencido deste CNPJ com marca identificada. Registros repetidos não aumentam a contagem.">
            {!a.marcas?.length ? <p className="text-sm text-muted-foreground">A fonte não informou marcas dos produtos nos itens consultados.</p>
              : <RankingCompleto linhas={a.marcas.map((m) => ({ chave: m.marca, nome: m.marca, valor: m.n, texto: `${m.n.toLocaleString('pt-BR')} ${m.n === 1 ? 'correspondência' : 'correspondências'}` }))} />}
          </Secao>

          <Secao icone={<FileText className="h-4 w-4 text-violet-400" />} titulo="Serviços com que venceu"
            nota="Descrições dos itens de serviço homologados para a empresa. A homologação não confirma, por si só, a execução do contrato.">
            {!a.servicos?.length ? <p className="text-sm text-muted-foreground">Não foram identificadas descrições de serviços nos itens consultados.</p>
              : <RankingCompleto linhas={a.servicos.map((v) => ({ chave: v.nome, nome: v.nome, detalhe: `${v.n.toLocaleString('pt-BR')} ${v.n===1?'correspondência':'correspondências'}`, valor: v.valor, texto: formatarMoeda(v.valor) }))} />}
          </Secao>

          <Secao icone={<Building2 className="h-4 w-4 text-amber-400" />} titulo="Principais órgãos compradores">
            {a.principaisOrgaos.length === 0 ? <p className="text-sm text-muted-foreground">Sem resultados no período.</p>
              : <ListaRanking linhas={a.principaisOrgaos.slice(0, 8).map((o) => ({ chave: o.cnpj, nome: `CNPJ ${formatarCnpj(o.cnpj)}`, detalhe: `${o.itens} ${o.itens === 1 ? 'item' : 'itens'}`, valor: o.valor, texto: formatarMoeda(o.valor) }))} />}
          </Secao>

          <Secao icone={<MapPin className="h-4 w-4 text-sky-400" />} titulo="Vendas por estado do órgão">
            {a.porUf.length === 0 ? <p className="text-sm text-muted-foreground">Sem resultados no período.</p>
              : <ListaRanking linhas={a.porUf.slice(0, 10).map((u) => ({ chave: u.uf, nome: u.uf, valor: u.valor, texto: formatarMoeda(u.valor) }))} total={a.porUf.reduce((t, u) => t + u.valor, 0)} />}
          </Secao>

          <Secao icone={<CalendarRange className="h-4 w-4 text-violet-400" />} titulo="Sazonalidade (valor vencido por mês)">
            {!meses.length ? <p className="text-sm text-muted-foreground">Sem resultados no período.</p> : (
              <div className={`flex h-44 items-end ${meses.length > 18 ? 'gap-px' : 'gap-1.5'}`} role="img" aria-label="Valor vencido por mês">
                {meses.map((m, i) => {
                  // Períodos longos: rótulo só na virada de cada ano, para caber.
                  const longo = meses.length > 18, rotulo = !longo ? nomeMes(m.mes) : (m.mes.endsWith('-01') || (i === 0 && m.mes.slice(5) <= '09')) ? m.mes.slice(0, 4) : ''
                  return (
                    <div key={m.mes} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${nomeMes(m.mes)}: ${formatarMoeda(m.valor)} em ${m.itens} ${m.itens === 1 ? 'item' : 'itens'}`}>
                      <div className={`w-full ${m.valor > 0 ? 'lf-degrade' : 'bg-muted'} ${longo ? 'rounded-t-sm' : 'rounded-t-md'}`} style={{ height: `${m.valor > 0 ? Math.max(4, (m.valor / maxMes) * 140) : 2}px` }} />
                      <span className={`text-[10px] text-muted-foreground ${longo ? 'overflow-visible whitespace-nowrap' : 'truncate'}`}>{rotulo || ' '}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </Secao>

          <Secao icone={a.sancoes?.length ? <ShieldAlert className="h-4 w-4 text-rose-400" /> : <ShieldCheck className="h-4 w-4 text-emerald-400" />} titulo="Penalidades e sanções">
            {!a.sancoesDisponiveis ? <p className="text-sm text-muted-foreground">A consulta de sanções ainda não foi ativada no LicitaForce.</p>
              : a.sancoes === null ? <p className="text-sm text-muted-foreground">A consulta de sanções não respondeu agora. Tente novamente em instantes.</p>
              : a.sancoes.length === 0 ? <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">Nenhuma sanção registrada.</p>
              : <ul className="space-y-2">{a.sancoes.map((s, i) => <li key={i} className="rounded-xl border border-rose-500/40 p-3 text-sm"><p className="font-semibold">{s.cadastro} · {s.tipo ?? 'Sanção'}</p><p className="text-xs text-muted-foreground">{s.orgao} · {s.inicio ?? '—'} a {s.fim ?? 'sem data final'}</p></li>)}</ul>}
          </Secao>
        </div>

        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Últimos itens vencidos</h2>
            {a.ultimos.length > 1 && <BotaoInverterOrdem invertido={antigosPrimeiro} aoMudar={setAntigosPrimeiro} normal="Mais recentes primeiro" inverso="Mais antigos primeiro" />}
          </div>
          {a.ultimos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum item vencido no período (resultados da Lei 14.133).</p> : <ul className="divide-y">
            {(antigosPrimeiro ? [...a.ultimos].reverse() : a.ultimos).map((r) => {
              const rota = rotaPorControle(r.controle)
              return <li key={`${r.controle}-${r.item}`} className="flex flex-col gap-1.5 py-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
                <span className="min-w-0 break-words sm:flex-1">{rota ? <Link to={rota} className="font-semibold text-sky-700 hover:underline dark:text-sky-300">{r.controle}</Link> : r.controle} <span className="whitespace-nowrap">· Item {r.item}</span>{r.descricao&&<span className="mt-1 block text-xs text-muted-foreground">{r.descricao}</span>}</span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-muted-foreground">{formatarData(r.data)} · {r.uf ?? '—'}</span>
                  <span className="font-semibold tabular-nums">{r.valorTotal ? formatarMoeda(r.valorTotal) : 'Valor não informado'}</span>
                  {r.marca && <Badge cor="azul">Marca: {r.marca}</Badge>}
                  {r.meEpp && <Badge cor="verde">ME/EPP</Badge>}
                  {r.idCompra && /^\d{17}$/.test(r.idCompra) && <Link to={`/app/compras/${r.idCompra}?item=${r.item}`} className="ml-auto text-xs font-semibold text-primary hover:underline">Ver compra</Link>}
                </span>
              </li>
            })}
          </ul>}
          <p className="mt-3 text-xs text-muted-foreground">Dados oficiais de compras públicas, consultados na hora.</p>
        </Card>
      </>}
    </>
  )
}

function DadosCadastrais({ dados }: { dados: ContatoFornecedor }) {
  const campos = [
    ['Nome fantasia', dados.nomeFantasia], ['Situação cadastral', dados.situacao],
    ['Início da atividade', dados.abertura ? formatarData(dados.abertura) : null],
    ['Natureza jurídica', dados.naturezaJuridica], ['Atividade principal', dados.atividadePrincipal], ['Endereço', dados.endereco],
  ]
  return <dl className="grid gap-3 text-sm sm:grid-cols-2">
    {campos.filter(([rotulo, valor]) => valor || rotulo === 'Endereço').map(([rotulo, valor]) => <div key={rotulo} className="min-w-0 break-words"><dt className="font-semibold">{rotulo}</dt><dd className="text-muted-foreground">{valor ?? 'Não informado'}</dd></div>)}
    <div><dt className="font-semibold">Telefone</dt><dd className="flex flex-wrap gap-x-3 text-muted-foreground">{dados.telefones.length ? dados.telefones.map((n) => <a className="text-primary hover:underline" key={n} href={`tel:+55${n}`}>{formatarWhatsapp(n)}</a>) : 'Não informado'}</dd></div>
    {dados.email && <div className="min-w-0 break-words"><dt className="font-semibold">E-mail</dt><dd><a className="text-primary hover:underline" href={`mailto:${dados.email}`}>{dados.email}</a></dd></div>}
  </dl>
}

function ParticipacaoEmpresa({ cnpj, nome, compras, compraPorControle }: { cnpj: string; nome: string; compras: string[]; compraPorControle: ReadonlyMap<string, string> }) {
  const lista = [...new Set(compras.filter((c) => /^\d{14}-1-\d+\/\d{4}$/.test(c)))].slice(0, 15)
  const q = useQuery({ queryKey: ['atas-empresa', cnpj, nome, lista], staleTime: 300_000, retry: 1, queryFn: ({ signal }) => atasDaEmpresa(cnpj, nome, lista, signal) })
  const cobertura = 'Marcas indicam propostas registradas, não desclassificações. As importações podem incluir compras fora do período selecionado.'
  const reconsultar = <button className="font-semibold text-primary underline" onClick={() => q.refetch()}>Tentar novamente</button>
  if (q.isLoading) return <Carregando texto="Consultando marcas ofertadas e ocorrências…" />
  if (q.isError) return <Card className="p-5 text-sm">{q.error.message} {reconsultar}</Card>
  return <>
    <Secao icone={<Tag className="h-4 w-4 text-sky-400" />} titulo="Marcas ofertadas em licitações" nota={cobertura}>
      {q.data?.marcas?.length ? <RankingCompleto linhas={q.data.marcas.map((m) => ({ chave: m.marca, nome: m.marca, valor: m.n, texto: `${m.n} ${m.n === 1 ? 'proposta' : 'propostas'}` }))} />
        : <p className="text-sm text-muted-foreground">Nenhuma marca identificada nas propostas disponíveis para este CNPJ.</p>}
      {q.data?.importadasIndisponiveis && <p className="mt-2 text-sm">A consulta às propostas importadas está indisponível. {reconsultar}</p>}
      {q.data?.importadasParciais && <p className="mt-2 text-sm">Só parte dos registros importados pôde ser consultada. {reconsultar}</p>}
      {q.data?.importadasIncompletas && <p className="mt-2 text-xs text-muted-foreground">A lista inclui os registros importados mais recentes.</p>}
    </Secao>
    <Secao icone={<XCircle className="h-4 w-4 text-rose-400" />} titulo="Desclassificações, inabilitações e motivos">
      {q.data && <CoberturaOcorrencias dados={q.data} reconsultar={reconsultar} compraPorControle={compraPorControle} />}
      <AbrirCompraParaImportar />
    </Secao>
  </>
}

const ROTULOS_ATA = {
  lida: 'Ata ou relatório lido',
  indisponivel: 'PNCP não respondeu',
  nao_lida: 'Documento encontrado, mas não foi possível ler',
  sem_documento: 'Nenhuma ata ou relatório de disputa identificado',
} as const

export function MotivosDaEmpresa({ cnpj, ocorrencias }: { cnpj: string; ocorrencias: OcorrenciaAta[] }) {
  const [busca, setBusca] = useState('')
  const normalizar = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const texto = normalizar(busca)
  const daEmpresa = ocorrencias.filter(o => o.cnpj?.replace(/\D/g, '') === cnpj)
  return <div className="space-y-3">
    <label className="block text-sm">
      <span className="mb-1 block font-medium">Buscar nas ocorrências</span>
      <Input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Compra, item ou motivo" />
    </label>
    <div className="grid gap-3 xl:grid-cols-2">
      {([
        { tipo: 'desclassificacao', titulo: 'Desclassificações', cor: 'vermelho' },
        { tipo: 'inabilitacao', titulo: 'Inabilitações', cor: 'amarelo' },
      ] as const).map(({ tipo, titulo, cor }) => {
        const todas = daEmpresa.filter(o => o.tipo === tipo)
        const lista = todas.filter(o => !texto || normalizar([o.idCompra, o.controle, o.itens, o.motivo, o.documento, o.data].join(' ')).includes(texto))
        return <section key={tipo} aria-label={titulo} className="min-w-0 rounded-xl border bg-muted/20 p-3 sm:p-4">
          <h3 className="mb-1 flex flex-wrap items-center gap-2 text-sm font-bold"><span>{titulo}</span><Badge cor={cor}>{texto ? String(lista.length) + '/' + todas.length : todas.length}</Badge></h3>
          {lista.length ? <ListaOcorrencias ocorrencias={lista} mostrarCompra filtrarTipos={false} />
            : <p className="mt-2 text-sm text-muted-foreground">{texto ? 'Sem resultados para esta busca.' : 'Nenhum registro identificado nas fontes consultadas.'}</p>}
        </section>
      })}
    </div>
  </div>
}

export function CoberturaOcorrencias({ dados, reconsultar, compraPorControle }: { dados: AtasEmpresa; reconsultar: ReactNode; compraPorControle?: ReadonlyMap<string, string> }) {
  const { comprasConsultadas, comAta, ocorrencias, coberturaPncp = [], comprasComRegistros = [] } = dados
  const falhas = coberturaPncp.filter(c => c.estado === 'indisponivel').length
  return <>
    <p className="mb-2 text-sm">{comprasConsultadas > 0
      ? <>PNCP: <strong>{comAta} de {comprasConsultadas}</strong> compras com ata ou relatório lido.</>
      : 'PNCP: sem compras homologadas selecionadas para consultar documentos.'}</p>
    <p className="mb-3 text-xs text-muted-foreground">A amostra automática cobre até 15 compras com resultado homologado para o CNPJ. Ela não enumera todas as disputas em que a empresa participou. Registros importados podem incluir compras fora do período selecionado.</p>
    {falhas > 0 && <p className="mb-3 text-sm">{falhas} {falhas === 1 ? 'consulta não respondeu' : 'consultas não responderam'}. {reconsultar}</p>}
    <MotivosDaEmpresa cnpj={dados.cnpj} ocorrencias={ocorrencias} />
    {!ocorrencias.some(o => o.cnpj?.replace(/\D/g, '') === dados.cnpj && ['desclassificacao', 'inabilitacao'].includes(o.tipo)) && <p className="text-sm text-muted-foreground">{comAta
        ? 'Nenhuma ocorrência atribuída a este CNPJ nos documentos lidos e registros disponíveis. A cobertura é parcial.'
        : 'Sem ata lida, faltam dados para saber se houve desclassificação ou inabilitação. Nenhuma ocorrência consta nos registros disponíveis para esta consulta.'}</p>}
    <p className="mt-3 text-sm text-muted-foreground">Para completar uma compra, obtenha a ata da sessão ou o termo de julgamento/habilitação no portal de origem. Em <strong>Ver compra</strong>, importe o PDF com texto em <strong>Importar ata ou termo de julgamento</strong>.</p>
    {(coberturaPncp.length > 0 || comprasComRegistros.length > 0) && <details className="mt-3 rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Ver compras e fontes consultadas</summary>
      {comprasComRegistros.length > 0 && <ul className="mt-2 space-y-1">{comprasComRegistros.map(id =>
        <li key={id}><Link to={`/app/compras/${id}`} className="font-semibold text-primary hover:underline">Ver compra {id}</Link> <span className="text-muted-foreground">· registro importado</span></li>,
      )}</ul>}
      {coberturaPncp.length > 0 && <ul className="mt-2 space-y-1">{coberturaPncp.map(c => {
        const rota = rotaPorControle(c.controle)
        const idCompra = compraPorControle?.get(c.controle)
        return <li key={c.controle}>{rota ? <Link to={rota} className="font-semibold text-primary hover:underline">{c.controle}</Link> : c.controle}
          <span className="text-muted-foreground"> · {ROTULOS_ATA[c.estado]}</span>
          {idCompra && <Link to={`/app/compras/${idCompra}`} className="ml-2 font-semibold text-primary hover:underline">Ver compra</Link>}</li>
      })}</ul>}
    </details>}
  </>
}

function AbrirCompraParaImportar() {
  const [entrada, setEntrada] = useState('')
  const [erro, setErro] = useState(false)
  const navigate = useNavigate()
  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer font-semibold text-primary">Abrir outra compra do Compras.gov.br</summary>
    <form className="mt-2 space-y-2" onSubmit={e => {
      e.preventDefault()
      const idCompra = idCompraParaAta(entrada)
      setErro(!idCompra)
      if (idCompra) navigate(`/app/compras/${idCompra}`)
    }}>
      <label className="block">
        <span className="mb-1 block text-xs text-muted-foreground">Código de 17 dígitos ou link oficial de acompanhamento</span>
        <Input value={entrada} maxLength={600} onChange={e => { setEntrada(e.target.value); setErro(false) }} />
      </label>
      <Button tamanho="sm" variante="contorno" type="submit">Ver compra para importar ata</Button>
      {erro && <p role="alert" className="text-xs text-destructive">Informe um código de 17 dígitos ou o link oficial de acompanhamento da compra.</p>}
    </form>
  </details>
}

/** Cartão de seção em largura total, para as informações ficarem uma embaixo da outra. */
function Secao({ icone, titulo, nota, children }: { icone: ReactNode; titulo: string; nota?: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">{icone}{titulo}</h2>
      {children}
      {nota && <p className="mt-3 text-xs text-muted-foreground">{nota}</p>}
    </Card>
  )
}

/** Lista numerada: nome à esquerda, valor à direita e barra de proporção embaixo. */
function ListaRanking({ linhas, total }: { linhas: { chave: string; nome: string; detalhe?: string; valor: number; texto: string }[]; total?: number }) {
  const max = Math.max(1, ...linhas.map((l) => l.valor))
  return (
    <ol className="divide-y">
      {linhas.map((l, i) => (
        <li key={l.chave} className="py-2.5 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
            <span className="w-5 shrink-0 tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 flex-1 basis-[55%] break-words font-medium">{l.nome}{l.detalhe && ' '}{l.detalhe && <span className="ml-2 text-xs font-normal text-muted-foreground">{l.detalhe}</span>}</span>
            {total ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{Math.round((l.valor / total) * 100)}%</span> : null}
            <span className="ml-auto shrink-0 font-semibold tabular-nums">{l.texto}</span>
          </div>
          <div className="ml-8 mt-1.5 h-1.5 rounded-full bg-muted"><div className="lf-degrade h-1.5 rounded-full" style={{ width: `${(l.valor / max) * 100}%` }} /></div>
        </li>
      ))}
    </ol>
  )
}

/** Mostra as dez primeiras linhas e permite consultar todas as correspondências disponíveis. */
function RankingCompleto({linhas}:{linhas:{chave:string;nome:string;detalhe?:string;valor:number;texto:string}[]}){
 const[todos,setTodos]=useState(false)
 return <><ListaRanking linhas={todos?linhas:linhas.slice(0,10)}/>{linhas.length>10&&<button type="button" aria-expanded={todos} className="mt-3 text-sm font-medium text-primary hover:underline" onClick={()=>setTodos(v=>!v)}>{todos?'Mostrar dez primeiros':`Ver mais ${linhas.length-10} registros`}</button>}</>
}
