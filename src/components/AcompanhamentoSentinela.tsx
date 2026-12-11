import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { MessageSquareText, ScanEye } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { formatarDataHora } from '@/lib/format'
import { estadoChatSentinela, type CanalChatSentinela } from '@/lib/sentinelaChatEstado'
import { Badge, Button, Card } from '@/components/ui'
import { PACOTE_EXTENSAO, useLeituraChatComprasgov } from '@/lib/extensao'
import { ItensMonitoradosComprasgov } from '@/components/ItensMonitoradosComprasgov'
import type { Processo } from '@/types/db'

export interface Vigiado {
  processo_id: string; objeto: string; numero: string | null; controle: string
  verificado_em: string | null; situacao: string | null; encerramento: string | null; alterado_em: string | null
  proxima_em?: string; falhas?: number; ultimo_erro?: string | null; documentos?: number; existe_resultado?: boolean
  empresa_nome?: string; empresa_cnpj?: string; resultados_consultados_em?: string | null
  resultados_parcial?: boolean; resultados_erro?: string | null
  historico?: { data: string; operacao: string; categoria: string; item?: number | null; documento?: string | null; justificativa?: string }[]
  historico_erro?: string | null; historico_parcial?: boolean
  resultados_cliente?: { item: number; situacao_id: number; situacao: string; valor: number; classificacao?: number | null; reserva?: number | null }[]
}

export function AcompanhamentoSentinela({ v }: { v: Vigiado }) {
  const {org}=useOrg()
  const canais=useQuery({queryKey:['sentinela-canais',org?.id],enabled:!!org,refetchInterval:30000,queryFn:async()=>{const{data,error}=await supabase.rpc('sentinela_canais',{p_org:org!.id});if(error)throw error;return data as Record<string,CanalChatSentinela>} })
  const chat = estadoChatSentinela(canais.data?.[v.processo_id])
  // Histórico ou resultados pendentes não são falha: a situação e os documentos foram lidos e o resto vem na próxima verificação.
  const falha = !!v.falhas
  const atrasado = !!v.proxima_em && Date.parse(v.proxima_em) < Date.now() - 30 * 60e3
  const resultado = v.resultados_cliente ?? []
  const cnpj = v.empresa_cnpj?.replace(/[^a-z0-9]/gi, '').toUpperCase()
  const temCnpj = !!cnpj && /^[A-Z0-9]{12}\d{2}$/.test(cnpj)
  const prazo = v.encerramento ? Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(v.encerramento) ? v.encerramento : `${v.encerramento}-03:00`) : NaN
  const proximoPasso = !v.verificado_em ? 'Aguarde a primeira consulta para conhecer a situação publicada.'
    : /suspens/i.test(v.situacao ?? '') ? 'Acompanhe a publicação da retomada e de uma nova data antes de reorganizar a proposta.'
    : /revoga|anula/i.test(v.situacao ?? '') ? 'Confira o motivo publicado pelo órgão e acompanhe eventual nova contratação.'
    : v.existe_resultado ? 'Confira os resultados dos itens, eventuais cancelamentos e a convocação no portal da disputa.'
    : prazo > Date.now() ? 'Prepare a proposta e os documentos de habilitação e envie a proposta no portal da disputa dentro do prazo.'
    : prazo <= Date.now() ? 'O prazo das propostas passou. Acompanhe julgamento, habilitação e mensagens no portal da disputa enquanto o órgão publica as atualizações na fonte oficial.'
    : 'Confira o cronograma e os documentos no edital e no portal da disputa.'
  return <div className="text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 font-semibold"><ScanEye className="h-4 w-4 text-primary" /> Acompanhamento do Sentinela</p>
      <Badge cor={falha || atrasado ? 'amarelo' : v.verificado_em ? 'verde' : 'azul'}>{falha ? 'Consulta com falha' : atrasado ? 'Verificação atrasada' : v.verificado_em ? 'Publicações consultadas' : 'Na fila'}</Badge>
    </div>
    <ol className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
      <li><strong>1. Empresa do processo</strong><p className="mt-1 text-muted-foreground">{temCnpj ? `${v.empresa_nome} · CNPJ ${v.empresa_cnpj}` : 'Vincule uma empresa com CNPJ válido para conferir seus resultados.'}</p></li>
      <li><strong>2. Situação e documentos</strong><p className="mt-1 text-muted-foreground">{v.verificado_em ? `${v.situacao ?? 'Situação não informada'} · ${v.documentos ?? 0} documento(s). Consultado em ${formatarDataHora(v.verificado_em)}.` : 'Aguardando a primeira consulta à fonte oficial.'}</p></li>
      <li><strong>3. Resultado por CNPJ</strong><p className="mt-1 text-muted-foreground">{!temCnpj ? 'Conferência depende da empresa vinculada.' : v.resultados_erro ? 'Resultados publicados; a conferência dos itens continua na próxima verificação.' : !v.existe_resultado ? 'Aguardando o órgão publicar os resultados.' : !v.resultados_consultados_em ? 'Resultados publicados; conferência dos itens na fila.' : v.resultados_parcial ? 'Conferência parcial dos itens; continua na próxima consulta.' : resultado.length ? `${resultado.length} registro(s) para o CNPJ desta empresa.` : 'CNPJ não encontrado nos resultados consultados. Isso não confirma derrota ou desclassificação.'}</p>
        {resultado.length > 0 && <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-muted-foreground">{resultado.map((r, i) => <li key={`${r.item}-${i}`}>Item {r.item}: {r.situacao ?? (Number(r.situacao_id) === 2 ? 'Cancelado' : 'Informado')}{r.reserva === 3 ? ' · Cadastro de reserva' : ''}{r.classificacao ? ` · Classificação publicada: ${r.classificacao}` : ''}</li>)}</ul>}
      </li>
      <li><strong>4. Próxima verificação</strong><p className="mt-1 text-muted-foreground">{v.proxima_em ? `${formatarDataHora(v.proxima_em)}${atrasado ? ' · aguardando o agendador' : ' · novas publicações entram no histórico e nos avisos'}.` : 'Aguardando o agendador iniciar o acompanhamento.'}</p></li>
    </ol>
    <div className="mt-3 space-y-3 rounded-lg border p-3">
      <strong>Chat e convocações</strong>
      {canais.isLoading ? <p role="status" className="text-xs text-muted-foreground">Verificando os canais…</p>
        : canais.isError ? <p role="alert" className="text-xs text-muted-foreground">Não foi possível confirmar a leitura. Confira o portal enquanto a conexão é restabelecida.</p>
        : <div className="grid gap-2 sm:grid-cols-2">{[chat.publico, chat.computador].map((status) =>
          <div key={status.titulo} className="space-y-1.5 rounded-md bg-muted/35 p-2.5">
            <Badge cor={status.cor}>{status.titulo}</Badge>
            <p className="text-xs text-muted-foreground">{status.descricao}</p>
          </div>)}</div>}
      {canais.data?.[v.processo_id]?.compra && org && <ChatPublicoComprasgov orgId={org.id} idCompra={canais.data[v.processo_id]!.compra!} lidoEm={canais.data[v.processo_id]?.extensao_lida_em ?? null}
        titulo={v.numero ? `${v.numero} · ${v.objeto}` : v.objeto} empresa={v.empresa_nome ? { cnpj: v.empresa_cnpj?.replace(/\D/g, '') ?? null, razao_social: v.empresa_nome } : null} />}
      {canais.data?.[v.processo_id]?.compra && org && <ItensMonitoradosComprasgov orgId={org.id} idCompra={canais.data[v.processo_id]!.compra!} titulo={v.numero ? `${v.numero} · ${v.objeto}` : v.objeto} />}
      <p className="text-xs text-muted-foreground">Para o chat autenticado e o quadro informativo (avisos, esclarecimentos e impugnações) do Compras.gov.br, mantenha o programa do Windows rodando na bandeja e a sessão do portal ativa. A sala do pregão não precisa ficar aberta. Confira o portal se o computador desligar, perder conexão ou pedir novo login.</p>
      <div className="flex flex-wrap gap-3 text-xs">
        <Link to="/app/pregao-ao-vivo" className="font-semibold text-primary underline">Configurar o acompanhamento</Link>
        <Link to="/app/avisos" className="font-semibold text-primary underline">Ativar avisos no celular</Link>
      </div>
      <p className="text-xs text-muted-foreground">Quando uma convocação é recebida, ela aparece no histórico e nos avisos. Um prazo automático depende de a fonte informar o vencimento.</p>
    </div>
    {!!v.historico?.length && <div className="mt-3 border-t pt-3">
      <p className="text-xs font-semibold">Últimas publicações consultadas</p>
      <ol className="mt-2 space-y-2 border-l pl-3 text-xs text-muted-foreground">{v.historico.slice(0, 5).map((h, i) => <li key={`${h.data}-${i}`}>
        <span className="block">{h.data.slice(0, 16).replace(/^(\d{4})-(\d{2})-(\d{2})T/, '$3/$2/$1 ')}</span>
        <span className="text-foreground">{h.operacao} · {h.categoria}{h.item ? ` · Item ${h.item}` : ''}{h.documento ? ` · ${h.documento}` : ''}</span>
        {h.justificativa && <p className="mt-0.5 break-words">{h.justificativa}</p>}
      </li>)}</ol>
      {v.historico_parcial && <p className="mt-2 text-xs text-muted-foreground">Histórico parcial; a consulta continua na próxima verificação.</p>}
    </div>}
    {v.historico_erro && <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">O histórico do órgão não respondeu desta vez; as últimas publicações conhecidas estão acima e a consulta é refeita na próxima verificação.</p>}
    <p className="mt-3 rounded-md bg-muted/50 p-3 text-xs"><strong>Próximo passo: </strong>{proximoPasso}</p>
    {!!v.falhas && <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">{v.ultimo_erro ?? 'A fonte oficial não respondeu à última consulta.'} Nova tentativa agendada. Os dados acima são da última consulta concluída.</p>}
    <p className="mt-3 text-xs text-muted-foreground">Fontes: publicações oficiais e os canais de chat indicados acima. A disponibilidade do chat depende da resposta da fonte e da conexão autorizada. A etapa do Kanban é atualizada pela sua equipe.</p>
  </div>
}

/** Leitura do chat público do Compras.gov.br pela extensão do Chrome (a verificação do portal é feita na própria página). */
function ChatPublicoComprasgov({ orgId, idCompra, titulo, empresa, lidoEm }: { orgId: string; idCompra: string; titulo: string; empresa: { cnpj: string | null; razao_social: string } | null; lidoEm: string | null }) {
  const { estado, ler, mostrarPortal } = useLeituraChatComprasgov({ orgId, idCompra, titulo, empresas: empresa ? [empresa] : [] })
  const ocupado = ['fila', 'lendo', 'ajuda', 'gravando'].includes(estado.fase)
  const texto = estado.fase === 'sem-extensao' ? 'Instale a extensão do LicitaForce no Chrome ou no Edge para ler o chat público desta compra.'
    : estado.fase === 'desatualizada' ? 'Atualize a extensão do LicitaForce para ler o chat público.'
    : estado.fase === 'fila' ? `Na fila da extensão (posição ${estado.posicao}).`
    : estado.fase === 'lendo' ? `Lendo o chat no Compras.gov.br… ${estado.paginas} página(s), ${estado.mensagens} mensagem(ns).`
    : estado.fase === 'ajuda' ? estado.mensagem
    : estado.fase === 'gravando' ? 'Gravando as mensagens…'
    : estado.fase === 'concluida' ? `${estado.mensagens} mensagem(ns) do órgão lidas${estado.gravadas ? `, ${estado.gravadas} nova(s) no histórico` : ', nenhuma nova'}.${estado.parcial ? ' Leitura parcial: o chat é longo e foram lidas as páginas mais recentes.' : ''} Convocações recentes viram aviso e prazo.`
    : estado.fase === 'erro' ? estado.mensagem
    : lidoEm ? `Última leitura pela extensão: ${formatarDataHora(lidoEm)}.` : 'Sem leitura pela extensão até agora.'
  return <div className="space-y-2 rounded-md bg-muted/35 p-2.5">
    <p className="flex items-center gap-2 text-xs font-semibold"><MessageSquareText className="h-4 w-4 text-primary" /> Chat público do Compras.gov.br</p>
    <p role="status" className={`text-xs ${estado.fase === 'erro' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>{texto}</p>
    <div className="flex flex-wrap items-center gap-2">
      {estado.fase === 'sem-extensao' || estado.fase === 'desatualizada'
        ? <a href={PACOTE_EXTENSAO} download className="text-xs font-semibold text-primary underline">Baixar a extensão</a>
        : <Button tamanho="sm" variante="contorno" disabled={ocupado} onClick={() => ler()}>{ocupado ? 'Lendo…' : 'Ler o chat agora'}</Button>}
      {estado.fase === 'ajuda' && <Button tamanho="sm" variante="contorno" onClick={mostrarPortal}>Mostrar a página do portal</Button>}
    </div>
    <p className="text-xs text-muted-foreground">A extensão abre a página pública da compra, a mesma do ícone de carta, e copia as mensagens. Se o portal pedir uma verificação, conclua-a na própria página.</p>
  </div>
}

export function SentinelaNoProcesso({ processo }: { processo: Processo }) {
  const { org } = useOrg()
  const q = useQuery({ queryKey: ['sentinela-resumo', org?.id], enabled: !!org, refetchInterval: 120_000, queryFn: async () => {
    const { data, error } = await supabase.rpc('sentinela_resumo', { p_org: org!.id })
    if (error) throw error
    return data as { vigiados: Vigiado[]; liberado: boolean }
  } })
  const v = q.data?.vigiados.find(x => x.processo_id === processo.id)
  return <Card className="mb-5 p-4">
    {v ? <AcompanhamentoSentinela v={v} /> : <div className="text-sm"><strong>Sentinela</strong><p className="mt-1 text-muted-foreground">{q.isError ? 'Não foi possível consultar o acompanhamento agora.' : q.isLoading ? 'Consultando o acompanhamento…' : !processo.pncp_controle ? 'Vincule o edital de origem para iniciar o acompanhamento.' : !processo.monitorar ? 'Monitoramento desligado neste processo.' : processo.arquivado_em || ['homologado', 'concluido', 'perdido', 'desistencia'].includes(processo.etapa) ? 'Acompanhamento encerrado para este processo.' : !q.data?.liberado ? 'O módulo de agentes não está liberado para esta conta.' : 'Este processo está fora do limite de acompanhamento do plano.'}</p></div>}
    <Link className="mt-3 inline-block text-xs font-medium text-primary hover:underline" to="/app/agentes/sentinela">Ver avisos do Sentinela</Link>
  </Card>
}
