import { criarRascunhoAssistenteCentral, restaurarPerfilTextualCentral } from '@/lib/centralConfiguracaoPadrao'
import { Link } from 'react-router-dom'
import {CanalCentral} from './CanalCentral'
import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { dimensoesHistorico, dimensoesMonitoramento, janelaMonitoramento, motivoMonitoramento, sinalMonitoramento, versaoMonitoramento, type MonitoramentoCentral } from '@/lib/centralMonitoramento'
import { formatarDataHora } from '@/lib/format'
import { Aviso, Badge, Button, Campo, Card, Input, Select, Textarea } from '@/components/ui'
import {
  disponibilidadeFerramenta, erroCentral, ferramentasCentral, listarAssistentesCentral, listarEmpresasCentral, listarOperacaoAssistente, salvarAssistenteCentral,
  type AssistenteCentral, type ConfigAssistente, type EmpresaCentral, type EstadoAssistente,
} from '@/lib/centralAssistentes'

const rotulos: Record<EstadoAssistente, string> = {
  desativado: 'Desativado', ativo: 'Ativo na configuração', pausado: 'Pausado',
}

export function CentralAssistentesWhatsapp() {
  const [selecao, setSelecao] = useState('')
  const [salvando, setSalvando] = useState(false)
  const empresas = useQuery({ queryKey: ['master-central-empresas'], queryFn: listarEmpresasCentral, retry: false })
  const empresa = empresas.isError ? undefined : empresas.data?.find(e => e.id === selecao)
  const assistentes = useQuery({
    queryKey: ['master-central-assistentes', empresa?.org_id],
    queryFn: () => listarAssistentesCentral(empresa!.org_id),
    enabled: !!empresa, retry: false, refetchInterval: empresa ? 30_000 : false,
  })
  const assistente = assistentes.data?.find(a => a.empresa_id === empresa?.id && a.org_id === empresa?.org_id)

  return <Card className="mt-4 space-y-4 p-4 sm:p-5">
    <h2 className="font-semibold">Central de Assistentes</h2>
    <p className="text-sm text-muted-foreground">Configure o perfil e as ferramentas por empresa. Isso não conecta números, não altera o grupo nem dispara mensagens de teste.</p>
    <p className="text-sm text-muted-foreground">Uma empresa elegível ou um perfil ativo não confirma atendimento no WhatsApp. <Link className="font-semibold text-primary underline" to="/master/whatsapp#central-por-grupo">Consultar grupos cadastrados</Link>.</p>
    {empresas.isError
      ? <><Aviso>{erroCentral(empresas.error, 'leitura')}</Aviso><Button variante="contorno" onClick={() => void empresas.refetch()}>Tentar novamente</Button></>
      : empresas.isPending ? <p role="status">Carregando empresas…</p>
      : !empresas.data?.length ? <p>Nenhuma empresa disponível para configurar.</p>
      : <Campo rotulo="Empresa do assistente" htmlFor="central-empresa">
        <Select id="central-empresa" value={empresa?.id ?? ''} disabled={salvando} onChange={e => setSelecao(e.target.value)}>
          <option value="">Selecione uma empresa</option>
          {empresas.data.map(e => <option value={e.id} key={e.id}>{e.nome}</option>)}
        </Select>
      </Campo>}
    {empresa && (assistentes.isError
      ? <><Aviso>{erroCentral(assistentes.error, 'leitura')}</Aviso><Button variante="contorno" onClick={() => void assistentes.refetch()}>Tentar novamente</Button></>
      : assistentes.isPending ? <p role="status">Carregando a configuração da empresa…</p>
      : <>
        <EditorAssistente key={empresa.id} empresa={empresa} assistente={assistente} onSalvando={setSalvando} recarregar={() => void assistentes.refetch()} />
        <MatrizFerramentas assistente={assistente} />
        {assistente&&<CanalCentral key={'canal'+empresa.id+assistente.versao} empresa={empresa} assistente={assistente}/>}
        <MonitoramentoAssistente key={'monitor'+empresa.id} monitoramento={assistente?.monitoramento} />
      </>)}
    {empresa && !assistentes.isError && !assistentes.isPending && <OperacaoAssistente key={empresa.id} empresa={empresa} />}
  </Card>
}

function EditorAssistente({ empresa, assistente, onSalvando, recarregar }: {
  empresa: EmpresaCentral; assistente?: AssistenteCentral; onSalvando: (valor: boolean) => void; recarregar: () => void
}) {
  const qc = useQueryClient()
  const [rascunho, setRascunho] = useState<ConfigAssistente | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [salva, setSalva] = useState(false)
  const config = rascunho ?? assistente ?? criarRascunhoAssistenteCentral()
  const versaoMudou = !!rascunho && rascunho.versao !== (assistente?.versao ?? 0)
  const alterar = (dados: Partial<ConfigAssistente>) => {
    setRascunho({ ...config, ...dados })
    setSalva(false)
  }
  async function salvar(e: FormEvent) {
    e.preventDefault()
    if ((!rascunho && assistente) || versaoMudou || salvando || !config.nome.trim()
      || !Number.isInteger(config.limite_diario) || config.limite_diario < 1 || config.limite_diario > 60) return
    setSalvando(true); onSalvando(true); setErro(''); setSalva(false)
    try {
      const salvo = await salvarAssistenteCentral(empresa, config)
      qc.setQueryData<AssistenteCentral[]>(['master-central-assistentes', empresa.org_id],
        anterior => [...(anterior ?? []).filter(a => a.empresa_id !== empresa.id), salvo])
      setRascunho(null); setSalva(true)
    } catch (e) {
      setErro(erroCentral(e, 'salvar'))
    } finally {
      setSalvando(false); onSalvando(false)
    }
  }
  return <form className="space-y-4" onSubmit={salvar} aria-label="Configuração do assistente">
    <div className="flex flex-wrap items-center gap-2">
      <Badge>{assistente ? rotulos[assistente.status] : 'Sem configuração salva'}</Badge>
      {assistente && <span className="text-sm text-muted-foreground">Revisão salva: {assistente.versao}</span>}
    </div>
    <fieldset disabled={salvando || versaoMudou} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo rotulo="Nome do assistente" htmlFor="central-nome"><Input id="central-nome" value={config.nome} required maxLength={80} onChange={e => alterar({ nome: e.target.value })} /></Campo>
        <Campo rotulo="Estado configurado" htmlFor="central-status"><Select id="central-status" value={config.status} onChange={e => alterar({ status: e.target.value as EstadoAssistente })}>
          {(Object.keys(rotulos) as EstadoAssistente[]).map(k => <option key={k} value={k}>{rotulos[k]}</option>)}
        </Select></Campo>
      </div>
      <Campo rotulo="Personalidade" htmlFor="central-personalidade"><Textarea id="central-personalidade" rows={2} maxLength={500} value={config.personalidade ?? ''} onChange={e => alterar({ personalidade: e.target.value })} /></Campo>
      <Campo rotulo="Instruções do assistente" htmlFor="central-instrucoes" ajuda="Não inclua senhas, chaves ou outros dados confidenciais."><Textarea id="central-instrucoes" rows={3} maxLength={2000} value={config.instrucoes ?? ''} onChange={e => alterar({ instrucoes: e.target.value })} /></Campo>
      <Campo rotulo="Limite diário configurado" htmlFor="central-limite"><Input id="central-limite" type="number" required min={1} max={60} step={1} value={config.limite_diario || ''} onChange={e => alterar({ limite_diario: Number(e.target.value) })} /></Campo>
      <fieldset className="grid gap-2 rounded-xl border px-3 py-2 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">Ferramentas autorizadas na configuração (não ativa o executor)</legend>
        {ferramentasCentral.map(([id, nome]) => <label key={id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={config.ferramentas.includes(id)} onChange={e => alterar({
            ferramentas: e.target.checked ? [...config.ferramentas, id] : config.ferramentas.filter(x => x !== id),
            ...(id === 'notificacao_proativa' && !e.target.checked ? { proativas: false } : {}),
          })} />{nome}
        </label>)}
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={config.proativas}
        disabled={!config.ferramentas.includes('notificacao_proativa')}
        onChange={e => alterar({ proativas: e.target.checked })} />Permitir notificações proativas na configuração</label>
    </fieldset>
    {config.proativas && <Aviso>Com as notificações proativas ligadas, o assistente não responde no grupo do WhatsApp. Desmarque e salve para ele voltar.</Aviso>}
    {versaoMudou && <Aviso>A configuração da empresa mudou. Recarregue antes de salvar.</Aviso>}
    {erro && <Aviso>{erro}</Aviso>}
    {salva && <p role="status" className="text-sm">Configuração salva. Consulte abaixo o que o backend confirmou para esta empresa.</p>}
    <div className="flex flex-wrap gap-2">
      <Button variante="contorno" type="button" disabled={salvando || versaoMudou}
        onClick={()=>setRascunho(restaurarPerfilTextualCentral(config))}>Restaurar padrão de texto</Button>
      <Button type="submit" carregando={salvando} disabled={(!rascunho && !!assistente) || versaoMudou || !!erro}>Salvar configuração</Button>
      {(rascunho || erro) && <Button type="button" variante="contorno" disabled={salvando} onClick={() => { setRascunho(null); setErro(''); setSalva(false); recarregar() }}>Descartar rascunho e recarregar</Button>}
    </div>
  </form>
}


const modosFerramenta = [['leitura', 'Leitura'], ['sugestao', 'Sugestão'], ['execucao', 'Execução']] as const
const rotulosDisponibilidade = {
  confirmada: 'Confirmada',
  bloqueada: 'Bloqueada na configuração',
  indisponivel: 'Indisponível no backend',
  nao_confirmada: 'Indisponível: sem confirmação',
} as const

export function MatrizFerramentas({ assistente }: { assistente?: AssistenteCentral }) {
  return <details className="rounded-xl border px-3 text-sm">
    <summary className="cursor-pointer py-3 font-medium">Disponibilidade das ferramentas</summary>
    <div className="space-y-3 pb-3">
      <p className="text-muted-foreground">Autorizar uma ferramenta acima não confirma que ela funciona. Leitura consulta dados. Sugestão orienta sem gravar. Execução altera dados ou envia mensagens.</p>
      <p className="text-muted-foreground">Uma confirmação do backend não substitui as permissões do participante e da empresa nem comprova uma resposta no WhatsApp.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs" aria-label="Disponibilidade por ferramenta e operação">
          <thead><tr>
            <th scope="col" className="p-2">Ferramenta</th>
            {modosFerramenta.map(([modo, rotulo]) => <th key={modo} scope="col" className="p-2">{rotulo}</th>)}
          </tr></thead>
          <tbody>{ferramentasCentral.map(([id, nome]) => <tr key={id} className="border-t align-top">
            <th scope="row" className="p-2 font-medium">{nome}</th>
            {modosFerramenta.map(([modo]) => {
              const estado = disponibilidadeFerramenta(assistente, id, modo)
              return <td className="p-2" key={modo}><Badge cor={estado === 'confirmada' ? 'verde' : 'neutro'}>{rotulosDisponibilidade[estado]}</Badge></td>
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
  </details>
}

const marcosOperacao = [
  ['processada', 'Processamento registrado'],
  ['consulta_executada', 'Consulta executada'],
  ['resposta_sem_consulta', 'Resposta sem consulta ao catálogo'],
  ['resposta_gerada', 'Resposta gerada'],
  ['envio_solicitado', 'Envio solicitado'],
  ['envio_aceito', 'Envio aceito pela integração'],
  ['falha_processamento', 'Falha no processamento'],
  ['falha_envio', 'Falha no envio'],
] as const
const dataConfere = (valor: string | null | undefined): valor is string => Number.isFinite(Date.parse(valor ?? ''))

function OperacaoAssistente({ empresa }: { empresa: EmpresaCentral }) {
  const [aberto, setAberto] = useState(false)
  const operacao = useQuery({
    queryKey: ['master-central-operacao', empresa.org_id, empresa.id],
    queryFn: () => listarOperacaoAssistente(empresa.id), enabled: aberto, retry: false,
    refetchInterval: aberto ? 30_000 : false,
  })
  return <details onToggle={e => setAberto(e.currentTarget.open)} className="rounded-xl border px-3 text-sm">
    <summary className="cursor-pointer py-3 font-medium">Atividade verificada desta empresa</summary>
    {aberto && <div className="space-y-3 pb-3">
      <p className="text-muted-foreground">Entrega e leitura se referem somente à pessoa que fez a solicitação. Aceitação pela integração não comprova recebimento no celular.</p>
      {operacao.isError
        ? <><Aviso>{erroCentral(operacao.error, 'leitura')}</Aviso><Button variante="contorno" onClick={() => void operacao.refetch()}>Atualizar atividade</Button></>
        : operacao.isPending ? <p role="status">Consultando a atividade…</p>
        : !operacao.data?.length ? <p>Nenhuma atividade desta empresa foi registrada no histórico.</p>
        : <>
          <Button variante="contorno" carregando={operacao.isFetching} onClick={() => void operacao.refetch()}>Atualizar atividade</Button>
          {operacao.data.map(item => <article key={item.id} className="space-y-1 border-t py-2">
            <h3 className="font-medium">{ferramentasCentral.find(([id]) => id === item.ferramenta)?.[1] ?? 'Solicitação registrada'}</h3>
            <p>Solicitação registrada: {dataConfere(item.criado_em) ? formatarDataHora(item.criado_em) : 'horário não confirmado'}</p>
            {marcosOperacao.map(([id, nome]) => {
              const data = item.marcos?.[id]
              return dataConfere(data) ? <p key={id}>{nome}: {formatarDataHora(data)}</p> : null
            })}
            <p>Entrega ao solicitante: {dataConfere(item.entrega_solicitante_em) ? formatarDataHora(item.entrega_solicitante_em) : 'não confirmada'}</p>
            <p>Leitura pelo solicitante: {dataConfere(item.leitura_solicitante_em) ? formatarDataHora(item.leitura_solicitante_em) : 'não confirmada'}</p>
          </article>)}
        </>}
    </div>}
  </details>
}

export function MonitoramentoAssistente({ monitoramento }: { monitoramento?: MonitoramentoCentral | null }) {
  const [agora, setAgora] = useState(Date.now)
  const temMonitoramento = !!monitoramento
  useEffect(() => {
    if (!temMonitoramento) return
    const timer = window.setInterval(() => setAgora(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [temMonitoramento])
  const instante = Math.max(agora, Date.now())
  const downtime = janelaMonitoramento(monitoramento?.downtime, 'downtime', instante)
  const reconexoes = janelaMonitoramento(monitoramento?.reconexoes, 'reconexoes', instante)
  return <details className="rounded-xl border px-3 text-sm">
    <summary className="cursor-pointer py-3 font-medium">Monitoramento da integração</summary>
    <div className="space-y-3 pb-3">
      <p className="text-muted-foreground">Mostra somente sinais recentes verificados pelo backend para esta empresa. Um sinal não confirma os demais. Falta de informação não significa falha nem funcionamento.</p>
      <h3 className="font-medium">Estado verificado da integração</h3>
      <SinaisMonitoramento monitoramento={monitoramento} agora={instante} />
      <h3 className="font-medium">Registros das últimas 24 horas</h3>
      <SinaisMonitoramento monitoramento={monitoramento} agora={instante} historico />
      <dl className="grid gap-2 sm:grid-cols-2">
        {([['Versão observada da ponte', monitoramento?.versao], ['Versão observada do assistente', monitoramento?.versao_assistente]] as const).map(([nome, evidencia]) => {
          const versao = versaoMonitoramento(evidencia, instante)
          return <div className="rounded-lg border p-2" key={nome}>
            <dt className="font-medium">{nome}</dt>
            <dd>{versao ? <>{versao.valor} <span className="text-xs text-muted-foreground">· {formatarDataHora(versao.observado_em)}</span></> : 'Desconhecida'}</dd>
          </div>
        })}
        {([['Indisponibilidade na janela medida', downtime, ' s'], ['Reconexões na janela medida', reconexoes, '']] as const).map(([nome, janela, unidade]) =>
          <div className="rounded-lg border p-2" key={nome}>
            <dt className="font-medium">{nome}</dt>
            <dd>{janela ? <>{janela.valor}{unidade} <span className="text-xs text-muted-foreground">· {formatarDataHora(janela.inicio)} até {formatarDataHora(janela.fim)}</span></> : 'Desconhecida'}</dd>
          </div>)}
      </dl>
      <p className="text-xs text-muted-foreground">Aceite de envio não confirma entrega ou leitura. Consulte a atividade desta empresa para ver evidências por solicitação.</p>
    </div>
  </details>
}

function SinaisMonitoramento({ monitoramento, agora, historico = false }: {
  monitoramento?: MonitoramentoCentral | null; agora: number; historico?: boolean
}) {
  return <dl className="grid gap-2 sm:grid-cols-2">
    {(historico ? dimensoesHistorico : dimensoesMonitoramento).map(([id, nome]) => {
      const evidencia = monitoramento?.[id]
      const estado = sinalMonitoramento(evidencia, agora, historico)
      const motivo = motivoMonitoramento(evidencia, agora, historico)
      const rotulo = estado === 'ok' ? (historico ? 'Registrado' : 'Confirmado')
        : estado === 'falha' ? (historico ? 'Falha registrada' : 'Falha verificada') : 'Desconhecido'
      return <div className="rounded-lg border p-2" key={id}>
        <dt className="font-medium">{nome}</dt>
        <dd className="mt-1 flex flex-wrap items-center gap-2">
          <Badge cor={estado === 'ok' ? (historico ? 'neutro' : 'verde') : estado === 'falha' ? 'vermelho' : 'neutro'}>{rotulo}</Badge>
          {estado !== 'desconhecido' && evidencia && <span className="text-xs text-muted-foreground">{formatarDataHora(evidencia.observado_em)}</span>}
          {motivo && <span className="text-xs text-muted-foreground">{motivo}</span>}
        </dd>
      </div>
    })}
  </dl>
}
