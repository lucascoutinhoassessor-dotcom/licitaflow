import AuditoriaBase from './AuditoriaBase'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, Clock, Database, MinusCircle, RefreshCw, Radar, XCircle } from 'lucide-react'
import { Aviso, Badge, Button, Card, Carregando } from '@/components/ui'
import { formatarData, formatarDataHora } from '@/lib/format'
import { avaliarData, avaliarRotina, avaliarSentinela, lerBasesPublicadas, lerCargasMercado, lerRotinas, lerSituacaoTurso, saudeEditais, nomeRotina, ROTINAS, textoAgenda, type Rotina, type Situacao } from '@/lib/rotinas'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'

const ICONE: Record<Situacao, typeof CheckCircle2> = { ok: CheckCircle2, atencao: AlertTriangle, falha: XCircle, neutro: MinusCircle }
const COR: Record<Situacao, string> = { ok: 'text-emerald-600 dark:text-emerald-400', atencao: 'text-amber-600 dark:text-amber-400', falha: 'text-rose-600 dark:text-rose-400', neutro: 'text-muted-foreground' }
const SELO: Record<Situacao, { cor: 'verde' | 'amarelo' | 'vermelho' | 'neutro'; texto: string }> = {
  ok: { cor: 'verde', texto: 'Em dia' }, atencao: { cor: 'amarelo', texto: 'Atenção' }, falha: { cor: 'vermelho', texto: 'Parada' }, neutro: { cor: 'neutro', texto: '—' },
}
const PESO: Record<Situacao, number> = { falha: 0, atencao: 1, neutro: 2, ok: 3 }

function Icone({ s, className }: { s: Situacao; className?: string }) {
  const I = ICONE[s]
  return <I aria-hidden className={cn('h-4 w-4 shrink-0', COR[s], className)} />
}

interface Base { id: string; nome: string; data: string | null | undefined; detalhe: string; como: string; situacao: Situacao; aoVivo?: boolean }

/** Master → Saúde do sistema: Sentinela, rotinas agendadas e a idade de cada base de dados. */
export default function RotinasEBases() {
  const q = useQuery({ queryKey: ['master-rotinas'], queryFn: lerRotinas, retry: false, refetchInterval: 5 * 60_000 })
  const turso = useQuery({ queryKey: ['turso-situacao'], queryFn: lerSituacaoTurso, retry: false, refetchInterval: 2 * 60_000 })
  const publicadas = useQuery({ queryKey: ['bases-publicadas'], queryFn: () => lerBasesPublicadas(), retry: false, staleTime: 5 * 60_000 })
  const cargas = useQuery({ queryKey: ['master-cargas-mercado'], queryFn: lerCargasMercado, retry: false, refetchInterval: 2 * 60_000 })
  const atualizando = q.isFetching || turso.isFetching || publicadas.isFetching || cargas.isFetching
  const [todas, setTodas] = useState(false)

  if (q.isLoading) return <Card className="p-5"><Carregando /></Card>
  if (q.isError) {
    const falta = /master_rotinas/.test(mensagemErro(q.error))
    return <Card className="p-5"><h2 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Activity className="h-5 w-5 text-primary" />Rotinas automáticas e bases de dados</h2>
      <Aviso>{falta ? 'O painel das rotinas precisa da atualização do banco "rotinas_status" (arquivo supabase/migrations/20261211130000_rotinas_status.sql). Com a chave do Supabase salva, use "Corrigir agora" em Banco de dados; sem ela, rode esse arquivo no SQL Editor do Supabase.' : mensagemErro(q.error)}</Aviso></Card>
  }
  const s = q.data!
  const rotinas = s.rotinas ?? []
  const rotSentinela = rotinas.find((r) => r.nome === 'licitaflow-sentinela')
  const sentinela = s.sentinela ? avaliarSentinela(s.sentinela, rotSentinela) : null
  const est = publicadas.data ?? __BASES_ESTATICAS__
  const cargaHomologadas = cargas.data?.find((c) => c.base === 'homologadas')
  const cargaPca = cargas.data?.find((c) => c.base === 'pca')
  const mercadoAte = est.mercado?.ate
  const saude = saudeEditais(turso.data)
  const pcaEm = cargaPca?.atualizado_ate ?? est.pca?.coletado_em
  const pcaDinamico = !!cargaPca?.atualizado_ate

  const bases: Base[] = [
    {
      id: 'oportunidades', nome: 'Oportunidades (editais) · '+saude.texto, data: turso.data?.auditoria?.sucesso,
      detalhe: turso.isLoading ? 'Consultando o coletor…' : turso.isError ? mensagemErro(turso.error)
        : turso.data?.erro ? turso.data.erro : !turso.data?.configurado ? 'Coletor de editais (Turso) não configurado: veja Asaas e integrações.'
        : `${(turso.data.editais ?? 0).toLocaleString('pt-BR')} editais na base rápida${turso.data.abertos != null ? `, ${turso.data.abertos.toLocaleString('pt-BR')} abertos` : ''}${turso.data.coletaAgendada ? '' : ' · coleta automática desligada'}`,
      como: 'Automática: coleta do PNCP o dia todo (sete rodadas completas por dia: 1h, 7h, 10h, 13h, 16h, 19h e 22h).',
      situacao: turso.isLoading ? 'neutro' : saude.situacao,
    },
    {
      id: 'precos', nome: 'Histórico de preços', data: null, aoVivo: true,
      detalhe: 'Consulta ao vivo a pesquisa de preços do Compras.gov a cada busca (com cache curto).',
      como: 'A data aparece em cada consulta. A disponibilidade da fonte não foi testada aqui.', situacao: 'neutro',
    },
    {
      id: 'catalogo', nome: 'Catálogo de materiais e serviços', data: s.catalogo?.atualizado_em,
      detalhe: s.catalogo ? `${s.catalogo.itens.toLocaleString('pt-BR')} itens${s.catalogo.erro ? ` · último erro: ${s.catalogo.erro}` : ''}` : 'Sem a tabela do catálogo neste banco.',
      como: 'Agenda do catálogo em Rotinas agendadas.', situacao: s.catalogo ? avaliarData(s.catalogo.atualizado_em, 7) : 'neutro',
    },
    {
      id: 'contratos', nome: 'Contratos e fornecedores (Análise de empresas)', data: s.contratos?.ultima_coleta_em,
      detalhe: s.contratos ? `Contratos até ${formatarData(s.contratos.dia_mais_recente)}${s.fornecedores ? ` · ${s.fornecedores.empresas.toLocaleString('pt-BR')} fornecedores` : ''}${s.contratos.paginas_com_erro ? ` · ${s.contratos.paginas_com_erro} página(s) com erro: ${s.contratos.erro ?? ''}` : ''}` : 'Sem o coletor de contratos neste banco.',
      como: 'Agenda de contratos em Rotinas agendadas.', situacao: s.contratos ? (s.contratos.ativa && !s.contratos.paginas_com_erro ? avaliarData(s.contratos.ultima_coleta_em, 1) : 'atencao') : 'neutro',
    },
    {
      id: 'mercado', nome: 'Análise de mercado (homologações)', data: mercadoAte,
      detalhe: est.mercado ? `${est.mercado.meses.length} meses publicados (${est.mercado.meses[0].split('-').reverse().join('/')} a ${est.mercado.meses.at(-1)!.split('-').reverse().join('/')})` : 'Arquivo não encontrado no build.',
      como: 'Automática: carga diária às 06:23 (GitHub Actions → "Atualizar Análise de mercado"), com os resultados do dia anterior pela API do Compras.gov. Cada carga publica o site de novo.', situacao: avaliarData(mercadoAte, 3),
    },
    {
      id:'seges', nome:'Homologações · recorte SEGES', data:cargaHomologadas?.atualizado_ate,
      detalhe:cargaHomologadas ? `${cargaHomologadas.linhas?.toLocaleString('pt-BR')} resultados. Última confirmação em ${formatarDataHora(cargaHomologadas.ultimo_sucesso)}.` : 'Sem confirmação da carga.',
      como:'Recorte parcial independente do histórico mensal.', situacao:avaliarData(cargaHomologadas?.atualizado_ate,3)==='ok'?'atencao':'falha',
    },
    {
      id: 'pca', nome: 'Contratações futuras (PCA)', data: pcaEm,
      detalhe: pcaDinamico ? `${(cargaPca!.linhas ?? 0).toLocaleString('pt-BR')} itens na última carga confirmada`
        : est.pca ? `${est.pca.planos} planos e ${est.pca.itens.toLocaleString('pt-BR')} itens na amostra publicada` : 'Arquivo não encontrado no build.',
      como: 'Amostra parcial. Veja os horários do PCA na agenda abaixo. A consulta por órgão usa o PNCP.', situacao: avaliarData(pcaEm, 1)==='ok' ? 'atencao':'falha',
    },
    {
      id: 'empresas', nome: 'Participações das empresas (histórico)', data: est.empresas?.ate,
      detalhe: est.empresas ? `Cobertura de ${formatarData(est.empresas.de)} a ${formatarData(est.empresas.ate)} (${est.empresas.meses} meses)` : 'Arquivo não encontrado no build.',
      como: 'Arquivo publicado com o site: muda só com nova carga.', situacao: avaliarData(est.empresas?.ate, 35),
    },
  ]

  const ordenadas = [...rotinas].sort((a, b) => PESO[avaliarRotina(a).situacao] - PESO[avaliarRotina(b).situacao] || nomeRotina(a.nome).localeCompare(nomeRotina(b.nome)))
  const problemas = ordenadas.filter((r) => avaliarRotina(r).situacao === 'falha' || avaliarRotina(r).situacao === 'atencao')
  const visiveis = todas ? ordenadas : ordenadas.filter((r) => avaliarRotina(r).situacao !== 'ok' || ['licitaflow-sentinela', 'licitaflow-turso-coleta', 'licitaflow-catalogo-precos', 'licitaflow-coleta-contratos', 'licitaflow-lembretes'].includes(r.nome))

  return <Card id="rotinas" className="scroll-mt-24 p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Activity className="h-5 w-5 text-primary" />Rotinas automáticas e bases de dados</h2>
      <Button variante="contorno" tamanho="sm" carregando={atualizando} onClick={() => { void q.refetch(); void turso.refetch(); void publicadas.refetch(); void cargas.refetch() }}><RefreshCw className="h-4 w-4" />Atualizar</Button>
    </div>

    {s.sentinela && sentinela && <section aria-labelledby="titulo-sentinela" className={cn('mb-5 rounded-lg border p-4', sentinela.situacao === 'falha' ? 'border-rose-500/40' : sentinela.situacao === 'atencao' ? 'border-amber-500/40' : 'border-emerald-500/30')}>
      <h3 id="titulo-sentinela" className="flex flex-wrap items-center gap-2 font-semibold"><Radar className="h-4 w-4 text-primary" />Sentinela <Badge cor={SELO[sentinela.situacao].cor}>{sentinela.situacao === 'ok' ? 'Funcionando' : sentinela.situacao === 'neutro' ? 'Sem editais' : SELO[sentinela.situacao].texto}</Badge></h3>
      <p className="mt-1 text-sm">{sentinela.texto}</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Numero rotulo="Editais vigiados" valor={s.sentinela.vigiados} />
        <Numero rotulo="Conferidos em 24 h" valor={s.sentinela.verificados_24h} />
        <Numero rotulo="Mudanças em 24 h" valor={s.sentinela.eventos_24h} detalhe={`${s.sentinela.eventos_7d} em 7 dias`} />
        <Numero rotulo="Atrasados / com erro" valor={`${s.sentinela.atrasados} / ${s.sentinela.com_falha}`} />
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        Última conferência: {formatarDataHora(s.sentinela.ultima_verificacao)} · última mudança encontrada: {formatarDataHora(s.sentinela.ultimo_evento)}
        {rotSentinela && <> · rotina {textoAgenda(rotSentinela.agenda)}, última execução {formatarDataHora(rotSentinela.ultima_inicio)}</>}
        {s.sentinela.nunca_verificados > 0 && <> · {s.sentinela.nunca_verificados} ainda não conferido(s) (processo novo entra na próxima rodada)</>}
      </p>
      {s.sentinela.ultimo_erro && <p className="mt-2 break-words rounded bg-muted px-2 py-1 font-mono text-xs">Último erro: {s.sentinela.ultimo_erro}</p>}
    </section>}

    <h3 className="mb-2 flex items-center gap-2 font-semibold"><Database className="h-4 w-4 text-primary" />Bases de dados</h3>
    <ul className="mb-5 divide-y rounded-lg border">{bases.map((b) => <li key={b.id} className="flex gap-3 p-3">
      <Icone s={b.situacao} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">{b.nome}<span className="text-xs font-normal text-muted-foreground">{b.aoVivo ? 'ao vivo' : b.data ? `atualizada em ${b.data.length === 10 ? formatarData(b.data) : formatarDataHora(b.data)}` : 'sem data'}</span></p>
        <p className="break-words text-xs text-muted-foreground">{b.detalhe}</p>
        <p className="text-xs text-muted-foreground">{b.como}</p>
      </div>
    </li>)}</ul>

    {est.mercado?.totais && <details className="mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Resultados por mês e planos por exercício</summary>
      <p className="my-2 text-xs text-muted-foreground">Arquivos publicados com o site. Dias com resultados não medem cobertura nacional. Os arquivos anuais podem coincidir com a carga dinâmica.</p>
      <div className="grid gap-1 sm:grid-cols-2">{est.pca?.anuais?.map(a=><p key={a.ano}>PCA {a.ano} · {a.planos??'—'} planos · {a.itens?.toLocaleString('pt-BR')??'—'} itens</p>)}</div>
      <div className="mt-3 grid gap-1 tabular-nums sm:grid-cols-2">{[...est.mercado.totais].reverse().map(m=><p key={m.mes}>{m.mes} · {m.resultados.toLocaleString('pt-BR')} resultados em {m.dias} dias</p>)}</div>
    </details>}
    <AuditoriaBase dados={s.coleta} turso={turso.data} />
    <h3 className="mb-2 flex items-center gap-2 font-semibold"><Clock className="h-4 w-4 text-primary" />Rotinas agendadas</h3>
    {s.rotinas === null ? <Aviso tipo="info">O agendador (pg_cron) não está disponível neste banco, então não há como conferir as rotinas daqui.</Aviso> : <>
      <p className="mb-2 text-sm text-muted-foreground">{problemas.length ? `${problemas.length} rotina(s) pedem atenção.` : `${rotinas.length} rotinas sem falha de agendamento detectada.`} O banco guarda só as execuções do último dia.</p>
      <ul className="divide-y rounded-lg border">{visiveis.map((r) => <LinhaRotina key={r.nome} r={r} />)}</ul>
      {ordenadas.length > visiveis.length || todas ? <button type="button" className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline" onClick={() => setTodas(!todas)}>
        <ChevronDown className={cn('h-4 w-4 transition-transform', todas && 'rotate-180')} />{todas ? 'Mostrar só as principais' : `Ver todas as ${ordenadas.length} rotinas`}
      </button> : null}
    </>}
    <p className="mt-3 text-xs text-muted-foreground">Conferido em {formatarDataHora(s.gerado_em)}. Atualiza sozinho a cada 5 minutos.</p>
  </Card>
}

function Numero({ rotulo, valor, detalhe }: { rotulo: string; valor: number | string; detalhe?: string }) {
  return <div className="rounded-md bg-muted/50 p-2"><dt className="text-xs text-muted-foreground">{rotulo}</dt><dd className="text-lg font-semibold tabular-nums">{typeof valor === 'number' ? valor.toLocaleString('pt-BR') : valor}</dd>{detalhe && <dd className="text-xs text-muted-foreground">{detalhe}</dd>}</div>
}

function LinhaRotina({ r }: { r: Rotina }) {
  const a = avaliarRotina(r)
  const erro = r.ultimo_status === 'failed' ? r.ultima_mensagem : r.mensagem_falha
  return <li className="flex gap-3 p-3">
    <Icone s={a.situacao} className="mt-0.5" />
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">{nomeRotina(r.nome)}<span className={cn('text-xs font-normal', COR[a.situacao])}>{a.texto}</span></p>
      <p className="text-xs text-muted-foreground">{ROTINAS[r.nome]?.explica ? `${ROTINAS[r.nome].explica} ` : ''}Roda {textoAgenda(r.agenda)} · última: {formatarDataHora(r.ultima_inicio)} · {r.execucoes_24h} execução(ões) e {r.falhas_24h} falha(s) em 24 h</p>
      {erro && a.situacao !== 'ok' && <p className="mt-1 break-words rounded bg-muted px-2 py-1 font-mono text-xs">{erro}</p>}
    </div>
  </li>
}
