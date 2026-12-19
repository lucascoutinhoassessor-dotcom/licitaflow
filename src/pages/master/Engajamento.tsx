// Master → IA de engajamento: a rotina diária que fala com cada cliente conforme o uso dele (sino e push),
// com os botões para ligar, rodar agora, revisar, ver a prévia e ajustar modelos e clientes.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Play, Power, Sparkles } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/format'
import { previaEngajamentoIA } from '@/lib/push'
import { resumoPlanos, type ResumoPlanoCliente } from '@/lib/planoHoje'
import {
  GATILHOS, nomeTela, ORDEM_TURNOS, painelEngajamento, preencher, previaEngajamento, revisarEngajamento, rodarEngajamento, SINAIS_EXEMPLO,
  taxa, TELAS, TONS, TURNOS, URGENTE, variaveisDesconhecidas, VARIAVEIS,
  type ConfigEngajamento, type Gatilho, type MensagemPainel, type ModeloEngajamento, type PreviaEngajamento, type RegraCliente, type Tom, type Turno,
} from '@/lib/iaEngajamento'
import { Aviso, Badge, Button, CabecalhoPagina, Campo, Card, Carregando, Input, Select, Textarea } from '@/components/ui'

interface Org { id: string; nome: string }
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const STATUS: Record<MensagemPainel['status'], [string, 'verde' | 'vermelho' | 'amarelo' | 'neutro' | 'azul']> = {
  rascunho: ['Com a IA', 'azul'], revisao: ['Esperando revisão', 'amarelo'], enviada: ['Enviada', 'verde'], descartada: ['Descartada', 'neutro'],
}
const alternar = <T,>(lista: T[], v: T) => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v])
const hora = (t: string | null) => (t ? t.slice(0, 5) : '')
const SINAIS_ROTULO: [string, string][] = [
  ['dias_sem_abrir', 'Dias sem abrir o app'], ['oportunidades_novas', 'Oportunidades novas (24 h)'], ['oportunidades_pendentes', 'Sem análise no Radar'],
  ['disputas_hoje', 'Disputas hoje'], ['disputas_amanha', 'Disputas amanhã'], ['prazos_hoje', 'Prazos hoje'], ['processos_ativos', 'Processos ativos'],
  ['documentos_vencendo', 'Documentos vencendo'], ['feitos_hoje', 'Avanços hoje'], ['feitos_ontem', 'Avanços ontem'], ['aparelhos_push', 'Aparelhos com push'],
  ['plano_feitas', 'Metas cumpridas hoje'], ['plano_total', 'Metas do plano de hoje'], ['sequencia', 'Dias seguidos com meta'], ['pontos', 'Pontos'], ['nivel', 'Nível'],
]

export default function Engajamento() {
  const qc = useQueryClient()
  const cfgQ = useQuery({ queryKey: ['engajamento-config'], queryFn: async () => {
    const { data, error } = await supabase.from('engajamento_config').select('*').eq('id', true).single()
    if (error) throw error; return data as ConfigEngajamento
  } })
  const orgsQ = useQuery({ queryKey: ['admin-orgs'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_organizacoes'); if (error) throw error
    return ((data ?? []) as Org[]).map((o) => ({ id: o.id, nome: o.nome })).sort((a, b) => a.nome.localeCompare(b.nome))
  } })
  const painelQ = useQuery({ queryKey: ['engajamento-painel'], queryFn: () => painelEngajamento(7), refetchInterval: 60_000 })
  const orgs = orgsQ.data ?? []

  const [cfg, setCfg] = useState<ConfigEngajamento | null>(null)
  useEffect(() => { if (cfgQ.data) setCfg(cfgQ.data) }, [cfgQ.data])
  const [salvando, setSalvando] = useState(false)
  async function gravar(novo: Partial<ConfigEngajamento>, aviso: string) {
    const { error } = await supabase.from('engajamento_config').update(novo).eq('id', true)
    if (error) throw error
    await qc.invalidateQueries({ queryKey: ['engajamento-config'] })
    toast.success(aviso)
  }
  async function salvarCfg() {
    if (!cfg) return
    if (!cfg.dias.length) { toast.error('Escolha pelo menos um dia.'); return }
    if (!ORDEM_TURNOS.some((t) => cfg[t])) { toast.error('Ligue pelo menos um turno.'); return }
    setSalvando(true)
    try {
      const { ia_redige, revisao, tom, max_dia, dias, manha, almoco, tarde, fim, descanso_dias, reserva, orientacao, plano_ativo, rotina_pessoal } = cfg
      await gravar({ ia_redige, revisao, tom, max_dia, dias, manha, almoco, tarde, fim, descanso_dias, reserva, orientacao: orientacao?.trim() || null, plano_ativo, rotina_pessoal }, 'Rotina salva.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  async function ligarDesligar() {
    if (!cfgQ.data) return
    try { await gravar({ ativo: !cfgQ.data.ativo }, cfgQ.data.ativo ? 'Rotina desligada. Nada mais sai sozinho.' : 'Rotina ligada: a cada turno, cada cliente recebe a mensagem mais útil para ele.') }
    catch (e) { toast.error(mensagemErro(e)) }
  }

  const [turnoRodar, setTurnoRodar] = useState<Turno | ''>('')
  const [rodando, setRodando] = useState(false)
  async function rodarAgora() {
    setRodando(true)
    try {
      const n = await rodarEngajamento(turnoRodar || null)
      await qc.invalidateQueries({ queryKey: ['engajamento-painel'] })
      const destino = cfgQ.data?.revisao ? ' Elas esperam a sua revisão abaixo.' : cfgQ.data?.ia_redige ? ' A IA personaliza e o push sai em poucos minutos.' : ' O push sai em até 5 minutos.'
      toast.success(n ? `${n} ${n === 1 ? 'cliente vai receber' : 'clientes vão receber'} a mensagem do turno.${destino}` : 'Nenhum cliente com mensagem para este turno (já receberam, atingiram o limite do dia, estão pausados ou os modelos estão descansando).')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setRodando(false) }
  }

  if (cfgQ.isLoading) return <Carregando />
  if (cfgQ.isError) return (<><CabecalhoPagina titulo="IA de engajamento" /><Aviso>Não foi possível carregar a configuração. A migração 20261212090000_ia_engajamento foi aplicada no banco?</Aviso></>)
  const ativo = !!cfgQ.data?.ativo
  const painel = painelQ.data
  const revisao = painel?.hoje.filter((m) => m.status === 'revisao') ?? []
  const hoje = painel?.hoje.filter((m) => m.status !== 'revisao') ?? []
  const enviadasHoje = hoje.filter((m) => m.status === 'enviada')

  return (
    <>
      <CabecalhoPagina titulo="IA de engajamento" descricao="Ao longo do dia, cada cliente recebe no sino e no celular a mensagem mais útil para o momento dele: o passo que falta configurar, a disputa de hoje, as oportunidades esperando, o que ele fez ontem, quem sumiu do app e dicas dos recursos. Você liga a rotina, escolhe turnos e tom, revisa se quiser e acompanha quem leu." />

      <Card className="mb-6 space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><h2 className="text-lg font-semibold">Rotina diária</h2><Badge cor={ativo ? 'verde' : 'neutro'}>{ativo ? 'Ligada' : 'Desligada'}</Badge></div>
            <p className="text-sm text-muted-foreground">{ativo
              ? `Roda sozinha nos dias e turnos escolhidos (${ORDEM_TURNOS.filter((t) => cfgQ.data?.[t]).map((t) => `${TURNOS[t].toLowerCase()} ${hora(cfgQ.data?.[t] ?? null)}`).join(', ')}).`
              : 'Desligada, nada sai sozinho. Veja a prévia de um cliente abaixo e ligue quando estiver pronto.'}</p>
          </div>
          <Button variante={ativo ? 'contorno' : 'primario'} onClick={ligarDesligar}><Power className="h-4 w-4" />{ativo ? 'Desligar rotina' : 'Ligar rotina diária'}</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
          <Campo rotulo="Rodar agora para todos os clientes" htmlFor="eng-turno">
            <Select id="eng-turno" className="w-52" value={turnoRodar} onChange={(e) => setTurnoRodar(e.target.value as Turno | '')}>
              <option value="">Turno atual</option>
              {ORDEM_TURNOS.map((t) => <option key={t} value={t}>{TURNOS[t]}</option>)}
            </Select>
          </Campo>
          <Button variante="contorno" carregando={rodando} onClick={rodarAgora}><Play className="h-4 w-4" />Rodar agora</Button>
          <p className="basis-full text-xs text-muted-foreground">Funciona mesmo com a rotina desligada. Respeita clientes pausados, o limite do dia e o descanso dos modelos; quem já recebeu neste turno não recebe de novo.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Numero rotulo="Enviadas hoje" valor={enviadasHoje.length} />
          <Numero rotulo="Lidas hoje" valor={`${enviadasHoje.filter((m) => m.lida).length} (${taxa(enviadasHoje.filter((m) => m.lida).length, enviadasHoje.length)})`} />
          <Numero rotulo="Esperando revisão" valor={revisao.length} />
          <Numero rotulo="Turnos rodados hoje" valor={painel?.turnos_hoje.map((t) => TURNOS[t.turno]).join(', ') || 'nenhum'} />
        </div>
      </Card>

      {revisao.length > 0 && <Card className="mb-6 space-y-3 p-5">
        <h2 className="text-lg font-semibold">Revisão ({revisao.length})</h2>
        <p className="text-sm text-muted-foreground">Com a revisão ligada, nada sai sem o seu OK. O que não for revisado hoje expira à meia-noite.</p>
        {revisao.map((m) => <ItemRevisao key={m.id} m={m} aoMudar={() => qc.invalidateQueries({ queryKey: ['engajamento-painel'] })} />)}
      </Card>}

      {cfg && <Card className="mb-6 space-y-5 p-5">
        <h2 className="text-lg font-semibold">Como a rotina fala com os clientes</h2>
        <fieldset><legend className="mb-2 text-sm font-medium">Dias</legend>
          <div className="flex flex-wrap gap-2">{DIAS.map((d, i) => <button key={d} type="button" onClick={() => setCfg({ ...cfg, dias: alternar(cfg.dias, i).sort() })} aria-pressed={cfg.dias.includes(i)}
            className={`h-9 min-w-12 rounded-lg border px-3 text-sm font-medium ${cfg.dias.includes(i) ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground'}`}>{d}</button>)}</div>
        </fieldset>
        <fieldset><legend className="mb-2 text-sm font-medium">Turnos (horário de Brasília, entre 7h e 21h)</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{ORDEM_TURNOS.map((t) => <div key={t} className="flex items-center gap-2 rounded-lg border p-2">
            <label className="flex flex-1 items-center gap-2 text-sm"><input type="checkbox" checked={!!cfg[t]} onChange={(e) => setCfg({ ...cfg, [t]: e.target.checked ? (cfgQ.data?.[t] ?? PADRAO_TURNO[t]) : null })} />{TURNOS[t]}</label>
            <Input type="time" min="07:00" max="21:00" className="w-28" aria-label={`Horário: ${TURNOS[t]}`} disabled={!cfg[t]} value={hora(cfg[t])} onChange={(e) => setCfg({ ...cfg, [t]: e.target.value || null })} />
          </div>)}</div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <Campo rotulo="Mensagens por cliente por dia" htmlFor="eng-max">
            <Select id="eng-max" value={cfg.max_dia} onChange={(e) => setCfg({ ...cfg, max_dia: Number(e.target.value) })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Até {n}</option>)}</Select>
          </Campo>
          <Campo rotulo="Dias até repetir o mesmo modelo" htmlFor="eng-descanso">
            <Input id="eng-descanso" type="number" min={1} max={30} value={cfg.descanso_dias} onChange={(e) => setCfg({ ...cfg, descanso_dias: Math.min(30, Math.max(1, Number(e.target.value) || 1)) })} />
          </Campo>
          <Campo rotulo="Tom" htmlFor="eng-tom">
            <Select id="eng-tom" value={cfg.tom} onChange={(e) => setCfg({ ...cfg, tom: e.target.value as Tom })}>{Object.entries(TONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Campo>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">Mensagens urgentes (disputa hoje, prazo, quem sumiu, o que falta configurar) saem no turno em que aparecem; as dicas se espalham pelos outros turnos até o limite do dia.</p>
        <Opcao marcado={cfg.ia_redige} aoMudar={(v) => setCfg({ ...cfg, ia_redige: v })} titulo="A IA personaliza cada mensagem"
          texto={<>Antes de sair, a IA reescreve a mensagem com os números do cliente, o tom escolhido e as suas orientações, sem inventar fatos. Usa a IA cadastrada em <Link to="/master/ias-agentes" className="text-primary hover:underline">IA dos agentes</Link> (o Gemini só escreve para os clientes liberados lá). Sem IA para o cliente, ou se ela demorar, sai o texto do modelo.</>} />
        <Opcao marcado={cfg.revisao} aoMudar={(v) => setCfg({ ...cfg, revisao: v })} titulo="Revisar antes de enviar"
          texto="As mensagens do turno esperam o seu OK no topo desta página (dá para ajustar o texto). O que não for revisado no dia não sai." />
        <Opcao marcado={cfg.reserva} aoMudar={(v) => setCfg({ ...cfg, reserva: v })} titulo="E-mail ou WhatsApp para quem não tem push"
          texto={<>Desligado, quem não ativou as notificações vê só no sino. Ligado, recebe pelo canal de reserva de <Link to="/master/notificacoes" className="text-primary hover:underline">Notificações e lembretes</Link>.</>} />
        <Opcao marcado={cfg.plano_ativo ?? true} aoMudar={(v) => setCfg({ ...cfg, plano_ativo: v })} titulo="Plano de hoje, metas e pontos no app do cliente"
          texto={<>Toda manhã (6h30) o LicitaForce monta até 3 metas do dia para cada cliente, pelo que ele tem para fazer (prazos, Radar, documentos, Kanban). O cliente também cria metas próprias e vê as da Mentoria, ganha pontos, sobe de nível e mantém uma sequência de dias. As mensagens desta rotina passam a citar o plano. Desligado, o cartão e a página <i>Metas e pontos</i> somem.</>} />
        <Opcao marcado={cfg.rotina_pessoal ?? false} aoMudar={(v) => setCfg({ ...cfg, rotina_pessoal: v })} titulo="Rotina pessoal de cada usuário (planejamento, acompanhamento e revisão)"
          texto={<>Cada pessoa recebe, no fuso dela, o planejamento (8h), o acompanhamento (12h) e a revisão (17h); na segunda, o planejamento da semana; na sexta, o resumo; no último dia do mês, o fechamento. Só números do banco e só o que falta fazer: sem pendência, nada sai. Cada um desliga ou muda os horários em Configurações; quem desliga também deixa de receber os turnos acima. Não depende de "Ligar rotina diária".</>} />
        <Campo rotulo="Orientação para a IA (vale para todos)" htmlFor="eng-orientacao">
          <Textarea id="eng-orientacao" rows={3} maxLength={1000} placeholder='Ex.: "Nesta semana, incentive a Sentinela. Lembre que dezembro tem muitos pregões de fim de exercício."' value={cfg.orientacao ?? ''} onChange={(e) => setCfg({ ...cfg, orientacao: e.target.value })} />
        </Campo>
        <Button carregando={salvando} onClick={salvarCfg}>Salvar</Button>
      </Card>}

      <Previa orgs={orgs} />
      <Hoje mensagens={hoje} />
      <Modelos />
      <Clientes orgs={orgs} resumo={painel?.clientes ?? []} />
      {painel && painel.dias.length > 0 && <Card className="mb-6 space-y-3 p-5">
        <h2 className="text-lg font-semibold">Últimos 7 dias</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-muted-foreground"><th className="py-1">Dia</th><th>Enviadas</th><th>Lidas</th><th>Leitura</th><th>Clientes</th></tr></thead>
          <tbody>{painel.dias.map((d) => <tr key={d.dia} className="border-t"><td className="py-1.5">{new Date(d.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</td>
            <td>{d.enviadas}</td><td>{d.lidas}</td><td>{taxa(d.lidas, d.enviadas)}</td><td>{d.clientes}</td></tr>)}</tbody>
        </table></div>
      </Card>}
    </>
  )
}

const PADRAO_TURNO: Record<Turno, string> = { manha: '09:10', almoco: '12:25', tarde: '15:40', fim: '18:05' }

function Numero({ rotulo, valor }: { rotulo: string; valor: string | number }) {
  return <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{rotulo}</p><p className="mt-1 font-semibold">{valor}</p></div>
}

function Opcao({ marcado, aoMudar, titulo, texto }: { marcado: boolean; aoMudar: (v: boolean) => void; titulo: string; texto: React.ReactNode }) {
  return <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={marcado} onChange={(e) => aoMudar(e.target.checked)} />
    <span><span className="font-medium">{titulo}</span><span className="block text-xs text-muted-foreground">{texto}</span></span></label>
}

function ItemRevisao({ m, aoMudar }: { m: MensagemPainel; aoMudar: () => void }) {
  const [titulo, setTitulo] = useState(m.titulo), [texto, setTexto] = useState(m.texto), [ocupado, setOcupado] = useState(false)
  async function agir(acao: 'aprovar' | 'descartar') {
    setOcupado(true)
    try {
      const mudou = titulo !== m.titulo || texto !== m.texto
      const ok = await revisarEngajamento(m.id, acao, acao === 'aprovar' && mudou ? titulo : undefined, acao === 'aprovar' && mudou ? texto : undefined)
      toast[ok ? 'success' : 'error'](ok ? (acao === 'aprovar' ? `Enviada para ${m.cliente}.` : 'Descartada.') : 'Esta mensagem já saiu, expirou ou foi descartada.')
      aoMudar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">{m.cliente}</span><Badge>{TURNOS[m.turno]}</Badge><Badge cor="azul">{GATILHOS[m.gatilho]?.rotulo ?? m.gatilho}</Badge>{m.ia && <Badge cor="verde">IA</Badge>}</div>
      <Input aria-label="Título" value={titulo} maxLength={120} onChange={(e) => setTitulo(e.target.value)} />
      <Textarea aria-label="Texto" rows={3} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2"><Button tamanho="sm" carregando={ocupado} onClick={() => agir('aprovar')}>Aprovar e enviar</Button>
        <Button tamanho="sm" variante="contorno" disabled={ocupado} onClick={() => agir('descartar')}>Descartar</Button>
        <span className="text-xs text-muted-foreground">Abre em {nomeTela(m.link)}.</span></div>
    </div>
  )
}

function Previa({ orgs }: { orgs: Org[] }) {
  const [org, setOrg] = useState('')
  const q = useQuery({ queryKey: ['engajamento-previa', org], enabled: !!org, queryFn: () => previaEngajamento(org) })
  const [comIA, setComIA] = useState<PreviaEngajamento | null>(null), [gerando, setGerando] = useState(false)
  useEffect(() => setComIA(null), [org])
  async function verComIA() {
    setGerando(true)
    try { setComIA(await previaEngajamentoIA(org)) } catch (e) { toast.error(mensagemErro(e)) } finally { setGerando(false) }
  }
  const p = comIA ?? q.data
  return (
    <Card className="mb-6 space-y-3 p-5">
      <h2 className="text-lg font-semibold">Prévia por cliente</h2>
      <p className="text-sm text-muted-foreground">O que a rotina mandaria hoje, turno a turno, e por quê. Nada é enviado.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Campo rotulo="Cliente" htmlFor="eng-previa"><Select id="eng-previa" className="w-72" value={org} onChange={(e) => setOrg(e.target.value)}>
          <option value="">Escolha um cliente</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}</Select></Campo>
        {org && <Button variante="contorno" carregando={gerando} onClick={verComIA}><Sparkles className="h-4 w-4" />Ver como a IA escreveria</Button>}
      </div>
      {q.isLoading && org && <Carregando />}
      {q.isError && <Aviso>{mensagemErro(q.error)}</Aviso>}
      {p && <>
        {p.pausado && <Aviso tipo="info">Este cliente está pausado: a rotina não manda nada para ele.</Aviso>}
        <div className="flex flex-wrap gap-2 text-xs">{SINAIS_ROTULO.map(([k, r]) => <span key={k} className="rounded-full border px-2.5 py-1">{r}: <b>{p.sinais[k] ?? '—'}</b></span>)}</div>
        <p className="text-xs text-muted-foreground">Situações de hoje: {p.gatilhos.filter((g) => g !== 'sempre').map((g) => GATILHOS[g]?.rotulo ?? g).join(' · ') || 'nenhuma além das dicas'}. Limite: {p.limite} por dia.</p>
        <div className="grid gap-3 md:grid-cols-2">{p.turnos.map((t) => <div key={t.turno} className="rounded-lg border border-dashed p-3 text-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{TURNOS[t.turno]} · {t.hora}{t.prioridade !== undefined && t.prioridade < URGENTE ? ' · dica (sai se couber no limite)' : ''}</p>
          {t.modelo ? <>
            <p className="mt-1 font-medium">{t.ia?.titulo ?? t.titulo}</p><p className="mt-1 whitespace-pre-wrap">{t.ia?.texto ?? t.texto}</p>
            <p className="mt-2 text-xs text-muted-foreground">{GATILHOS[t.gatilho as Gatilho]?.rotulo} · abre em {nomeTela(t.link ?? '/app')}{comIA ? (t.ia ? ' · texto da IA' : ' · a IA não respondeu; sai o modelo') : ''}</p>
          </> : <p className="mt-1 text-muted-foreground">Nenhum modelo vale para este turno.</p>}
        </div>)}</div>
      </>}
    </Card>
  )
}

function Hoje({ mensagens }: { mensagens: MensagemPainel[] }) {
  const [aberta, setAberta] = useState<string | null>(null)
  return (
    <Card className="mb-6 space-y-3 p-5">
      <h2 className="text-lg font-semibold">Mensagens de hoje</h2>
      {!mensagens.length && <p className="text-sm text-muted-foreground">Nenhuma mensagem hoje ainda.</p>}
      <div className="divide-y">{mensagens.map((m) => <button key={m.id} type="button" onClick={() => setAberta(aberta === m.id ? null : m.id)} className="block w-full py-2 text-left text-sm">
        <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{m.cliente}</span><Badge>{TURNOS[m.turno]}</Badge>
          <Badge cor={STATUS[m.status][1]}>{STATUS[m.status][0]}</Badge>{m.ia && <Badge cor="verde">IA</Badge>}{m.status === 'enviada' && <Badge cor={m.lida ? 'verde' : 'neutro'}>{m.lida ? 'Lida' : 'Não lida'}</Badge>}
          <span className="ml-auto text-xs text-muted-foreground">{formatarDataHora(m.enviada_em ?? m.criada_em)}</span></div>
        <p className="mt-0.5 truncate">{m.titulo}</p>
        {aberta === m.id && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{m.texto}{m.detalhe ? ` (${m.detalhe})` : ''}</p>}
      </button>)}</div>
    </Card>
  )
}

const MODELO_VAZIO: Omit<ModeloEngajamento, 'id'> = { turno: 'qualquer', gatilho: 'sempre', titulo: '', texto: '', link: '/app', ativo: true }

function Modelos() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['engajamento-modelos'], queryFn: async () => {
    const { data, error } = await supabase.from('engajamento_modelos').select('*').order('created_at'); if (error) throw error; return data as ModeloEngajamento[]
  } })
  const [editando, setEditando] = useState<(Omit<ModeloEngajamento, 'id'> & { id?: string }) | null>(null), [salvando, setSalvando] = useState(false)
  const grupos = useMemo(() => (['qualquer', ...ORDEM_TURNOS] as const).map((t) => ({ t, lista: (q.data ?? []).filter((m) => m.turno === t) })), [q.data])
  const recarregar = () => qc.invalidateQueries({ queryKey: ['engajamento-modelos'] })
  async function salvar() {
    if (!editando) return
    if (editando.titulo.trim().length < 3 || editando.texto.trim().length < 3) { toast.error('Escreva o título e o texto.'); return }
    setSalvando(true)
    try {
      const { id, ...dados } = editando
      const { error } = id ? await supabase.from('engajamento_modelos').update(dados).eq('id', id) : await supabase.from('engajamento_modelos').insert(dados)
      if (error) throw error
      toast.success('Modelo salvo.'); setEditando(null); await recarregar()
    } catch (e) { toast.error(mensagemErro(e)) } finally { setSalvando(false) }
  }
  async function alternarAtivo(m: ModeloEngajamento) {
    const { error } = await supabase.from('engajamento_modelos').update({ ativo: !m.ativo }).eq('id', m.id)
    if (error) toast.error(mensagemErro(error)); else await recarregar()
  }
  async function excluir(m: ModeloEngajamento) {
    if (!window.confirm(`Excluir o modelo "${m.titulo}"?`)) return
    const { error } = await supabase.from('engajamento_modelos').delete().eq('id', m.id)
    if (error) toast.error(mensagemErro(error)); else { toast.success('Modelo excluído.'); await recarregar() }
  }
  const desconhecidas = editando ? variaveisDesconhecidas(`${editando.titulo} ${editando.texto}`) : []
  return (
    <Card className="mb-6 space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-3"><h2 className="min-w-0 flex-1 text-lg font-semibold">Modelos de mensagem</h2>
        <Button variante="contorno" onClick={() => setEditando({ ...MODELO_VAZIO })}>Novo modelo</Button></div>
      <p className="text-sm text-muted-foreground">Em cada turno, vale o modelo mais urgente cuja situação acontece com o cliente. Variáveis: {VARIAVEIS.map(([v]) => `{${v}}`).join(' ')}.</p>
      {editando && <div className="space-y-3 rounded-lg border p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo rotulo="Turno" htmlFor="mod-turno"><Select id="mod-turno" value={editando.turno} onChange={(e) => setEditando({ ...editando, turno: e.target.value as ModeloEngajamento['turno'] })}>
            <option value="qualquer">Qualquer turno</option>{ORDEM_TURNOS.map((t) => <option key={t} value={t}>{TURNOS[t]}</option>)}</Select></Campo>
          <Campo rotulo="Quando vale" htmlFor="mod-gatilho"><Select id="mod-gatilho" value={editando.gatilho} onChange={(e) => setEditando({ ...editando, gatilho: e.target.value as Gatilho })}>
            {Object.entries(GATILHOS).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}</Select></Campo>
          <Campo rotulo="Abre a tela" htmlFor="mod-link"><Select id="mod-link" value={editando.link} onChange={(e) => setEditando({ ...editando, link: e.target.value })}>
            {TELAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</Select></Campo>
        </div>
        <Campo rotulo="Título" htmlFor="mod-titulo"><Input id="mod-titulo" maxLength={80} value={editando.titulo} onChange={(e) => setEditando({ ...editando, titulo: e.target.value })} /></Campo>
        <Campo rotulo="Texto" htmlFor="mod-texto"><Textarea id="mod-texto" rows={3} maxLength={400} value={editando.texto} onChange={(e) => setEditando({ ...editando, texto: e.target.value })} /></Campo>
        {desconhecidas.length > 0 && <Aviso>Variável desconhecida: {desconhecidas.map((v) => `{${v}}`).join(', ')}. Ela aparecerá assim na mensagem.</Aviso>}
        {(editando.titulo || editando.texto) && <div className="rounded-lg bg-muted/50 p-3 text-sm"><p className="text-xs text-muted-foreground">Exemplo com dados fictícios</p>
          <p className="font-medium">{preencher(editando.titulo, SINAIS_EXEMPLO)}</p><p>{preencher(editando.texto, SINAIS_EXEMPLO)}</p></div>}
        <div className="flex gap-2"><Button carregando={salvando} onClick={salvar}>Salvar modelo</Button><Button variante="contorno" onClick={() => setEditando(null)}>Cancelar</Button></div>
      </div>}
      {q.isLoading && <Carregando />}
      {grupos.filter((g) => g.lista.length).map((g) => <div key={g.t}>
        <h3 className="mb-1 text-sm font-semibold">{g.t === 'qualquer' ? 'Qualquer turno' : TURNOS[g.t]}</h3>
        <div className="divide-y rounded-lg border">{g.lista.map((m) => <div key={m.id} className={`flex flex-wrap items-start gap-3 p-3 text-sm ${m.ativo ? '' : 'opacity-60'}`}>
          <div className="min-w-0 flex-1"><p className="font-medium">{m.titulo}</p><p className="text-muted-foreground">{m.texto}</p>
            <p className="mt-1 text-xs text-muted-foreground">{GATILHOS[m.gatilho]?.rotulo ?? m.gatilho} · abre em {nomeTela(m.link)}</p></div>
          <div className="flex flex-wrap gap-1"><Button tamanho="sm" variante="fantasma" onClick={() => alternarAtivo(m)}>{m.ativo ? 'Pausar' : 'Ativar'}</Button>
            <Button tamanho="sm" variante="fantasma" onClick={() => setEditando(m)}>Editar</Button>
            <Button tamanho="sm" variante="fantasma" onClick={() => excluir(m)}>Excluir</Button></div>
        </div>)}</div>
      </div>)}
    </Card>
  )
}

function Clientes({ orgs, resumo }: { orgs: Org[]; resumo: { org_id: string; enviadas: number; lidas: number; ultima: string | null }[] }) {
  const qc = useQueryClient()
  const planos = useQuery({ queryKey: ['plano-resumo'], queryFn: resumoPlanos, retry: 1 })
  const q = useQuery({ queryKey: ['engajamento-clientes'], queryFn: async () => {
    const { data, error } = await supabase.from('engajamento_clientes').select('*'); if (error) throw error; return data as RegraCliente[]
  } })
  const [busca, setBusca] = useState('')
  async function salvar(org_id: string, novo: Partial<RegraCliente>) {
    const atual = q.data?.find((r) => r.org_id === org_id)
    const { error } = await supabase.from('engajamento_clientes').upsert({ org_id, pausado: atual?.pausado ?? false, max_dia: atual?.max_dia ?? null, orientacao: atual?.orientacao ?? null, ...novo })
    if (error) { toast.error(mensagemErro(error)); return }
    toast.success('Cliente atualizado.')
    await qc.invalidateQueries({ queryKey: ['engajamento-clientes'] })
  }
  const lista = orgs.filter((o) => o.nome.toLowerCase().includes(busca.trim().toLowerCase()))
  return (
    <Card className="mb-6 space-y-3 p-5">
      <h2 className="text-lg font-semibold">Clientes</h2>
      <p className="text-sm text-muted-foreground">Pause um cliente, mude quantas mensagens ele recebe por dia ou diga à IA como falar com ele. Números dos últimos 7 dias, com o nível, os pontos e a sequência do Plano de hoje.</p>
      <Input placeholder="Buscar cliente" value={busca} onChange={(e) => setBusca(e.target.value)} className="max-w-sm" />
      <div className="divide-y">{lista.map((o) => {
        const r = q.data?.find((x) => x.org_id === o.id), n = resumo.find((x) => x.org_id === o.id)
        return <LinhaCliente key={o.id} nome={o.nome} regra={r} enviadas={n?.enviadas ?? 0} lidas={n?.lidas ?? 0} ultima={n?.ultima ?? null} plano={planos.data?.find((x) => x.org_id === o.id)} aoSalvar={(novo) => salvar(o.id, novo)} />
      })}</div>
    </Card>
  )
}

function LinhaCliente({ nome, regra, enviadas, lidas, ultima, plano, aoSalvar }: { nome: string; regra?: RegraCliente; enviadas: number; lidas: number; ultima: string | null; plano?: ResumoPlanoCliente; aoSalvar: (r: Partial<RegraCliente>) => Promise<void> }) {
  const [orientacao, setOrientacao] = useState(regra?.orientacao ?? ''), [aberta, setAberta] = useState(false)
  useEffect(() => setOrientacao(regra?.orientacao ?? ''), [regra?.orientacao])
  return (
    <div className="space-y-2 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 font-medium">{nome}{regra?.pausado && <Badge className="ml-2">Pausado</Badge>}</span>
        <span className="text-xs text-muted-foreground">{enviadas} enviadas · {lidas} lidas ({taxa(lidas, enviadas)}){ultima ? ` · última ${formatarDataHora(ultima)}` : ''}</span>
        {plano && <span className="text-xs text-muted-foreground" title="Plano de hoje">{plano.nivel} · {plano.pontos} pts · {plano.sequencia} dia(s) seguidos{plano.hoje_total !== null ? ` · hoje ${plano.hoje_feitas}/${plano.hoje_total}` : ''}{plano.metas_proprias ? ` · ${plano.metas_proprias} meta(s) própria(s)` : ''}</span>}
        <Select aria-label={`Mensagens por dia para ${nome}`} className="w-36" value={regra?.max_dia ?? ''} onChange={(e) => aoSalvar({ max_dia: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">Padrão</option>{[0, 1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 0 ? 'Nenhuma' : `Até ${n} por dia`}</option>)}</Select>
        <Button tamanho="sm" variante="contorno" onClick={() => aoSalvar({ pausado: !regra?.pausado })}>{regra?.pausado ? 'Retomar' : 'Pausar'}</Button>
        <Button tamanho="sm" variante="fantasma" onClick={() => setAberta(!aberta)}>Orientar a IA</Button>
      </div>
      {aberta && <div className="flex flex-wrap items-end gap-2">
        <Textarea aria-label={`Orientação para a IA sobre ${nome}`} rows={2} maxLength={600} className="min-w-64 flex-1" placeholder='Ex.: "Empresa de obras, foco em prefeituras de MG. Incentive o Histórico de preços."' value={orientacao} onChange={(e) => setOrientacao(e.target.value)} />
        <Button tamanho="sm" onClick={() => aoSalvar({ orientacao: orientacao.trim() || null })}>Salvar orientação</Button>
      </div>}
    </div>
  )
}
