import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ScanEye } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { formatarDataHora } from '@/lib/format'
import { Badge, Card } from '@/components/ui'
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
  const canais=useQuery({queryKey:['sentinela-canais',org?.id],enabled:!!org,refetchInterval:30000,queryFn:async()=>{const{data,error}=await supabase.rpc('sentinela_canais',{p_org:org!.id});if(error)throw error;return data as Record<string,{publico?:{fonte?:string;estado?:string;ultima_leitura?:string;erro?:string;parcial?:boolean};conector?:{online:boolean;sinal_em:string;ultima_mensagem?:string;vigia?:boolean}}>} })
  const canal=canais.data?.[v.processo_id],publico=canal?.publico,conector=canal?.conector,chatRecente=publico?.estado==='consultado'&&!!publico.ultima_leitura&&Date.parse(publico.ultima_leitura)>Date.now()-5*60000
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
    <div className="mt-3 space-y-2 rounded-lg border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>Chat e convocações</strong><Badge cor={chatRecente?'verde':conector?.online?'azul':'amarelo'}>{canais.isLoading?'Verificando canal':chatRecente?'Chat público consultado':conector?.online?(conector.vigia?'Chat lido pelo vigia':'Conector online'):'Chat sem leitura confirmada'}</Badge></div><p className="text-xs text-muted-foreground">{canais.isError?'Não foi possível confirmar a leitura do chat. Confira o portal até restabelecer a conexão.':chatRecente?`Última leitura: ${formatarDataHora(publico!.ultima_leitura!)}.${publico?.parcial?' A fonte retornou uma lista parcial de mensagens.':''}`:publico?.estado==='falha'?`A leitura do chat falhou: ${publico.erro}. Os dados anteriores foram preservados.`:conector?.online&&conector.vigia?`O vigia do chat do Pregão ao Vivo leu o chat do pregoeiro às ${formatarDataHora(conector.sinal_em)}${conector.ultima_mensagem?`; última mensagem em ${formatarDataHora(conector.ultima_mensagem)}`:''}. Ele relê sozinho, a cada 2 minutos durante a sessão.`:conector?.online?conector.ultima_mensagem?`Última mensagem recebida em ${formatarDataHora(conector.ultima_mensagem)}. Confira se o portal continua autorizado no programa de acompanhamento.`:'Conector conectado, ainda sem mensagens registradas. Confira se a sala da compra está autorizada no programa.':'A leitura das publicações não confirma acompanhamento do chat. No Compras.gov.br, deixe o Pregão ao Vivo aberto com o login do portal feito: o vigia do chat lê sozinho o chat de todas as compras em que sua empresa participa, sem abrir a sala.'}</p>{!chatRecente&&<Link to="/app/pregao-ao-vivo" className="inline-block py-1 text-xs font-semibold text-primary underline">Abrir acompanhamento do portal</Link>}<p className="text-xs text-muted-foreground">Convocações recebidas pelo conector entram no histórico e nos avisos. Um prazo só é criado automaticamente quando a fonte informa uma data de vencimento válida.</p></div>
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
