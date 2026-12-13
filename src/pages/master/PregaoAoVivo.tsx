import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, MonitorSmartphone, Radio } from 'lucide-react'
import { semDados, supabase } from '@/lib/supabase'
import { formatarMoeda } from '@/lib/format'
import { Badge, CabecalhoPagina, Card, Carregando } from '@/components/ui'
import { AjusteFinoMaquina } from '@/components/MaquinaLancesMaster'
import { VersoesAppsMaster } from '@/components/VersoesAppsMaster'

interface ItemLigado { chave: string; item: string; minimo?: number | null; titulo?: string; descricao?: string }
interface Computador {
  id: string; org_nome: string; usuario: string | null; nome: string; versao: string | null; sinal_em: string; conectado: boolean
  estado: { simulacao?: boolean; itens_ligados?: ItemLigado[]; demo?: boolean; portais_logados?: string[] }
}
interface Sessao { id: string; org_nome: string; portal: string; chave: string; titulo: string | null; situacao: string; processo: string | null; numero?: string; usuario?: string; data_abertura?: string; conectado?: boolean; sinal_em: string; ultimo: string | null; lances_maquina_hoje: number }
interface DisputaAgendada { id: string; org_nome: string; numero: string | null; objeto: string; portal: string | null; data_abertura: string; usuario: string | null; usuarios: string[]; etapa: string }
interface Painel { agora: string; computadores: Computador[]; sessoes: Sessao[]; agenda?: DisputaAgendada[] }
const formatarDataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
const portalNome = (p: string | null) => ({ comprasgov: 'Compras.gov.br', comprasnet: 'Compras.gov.br', bll: 'BLL Compras', bnc: 'BNC', pcp: 'Portal de Compras Públicas', licitanet: 'Licitanet' })[p ?? ''] ?? p ?? 'Não informado'

const haQuanto = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return min < 1 ? 'agora' : min < 60 ? `há ${min} min` : min < 1440 ? `há ${Math.round(min / 60)} h` : formatarDataHora(iso)
}

/** Master → Pregão ao Vivo: quem está com o programa aberto, dando lances, e em quais pregões. */
export default function MasterPregaoAoVivo() {
  const q = useQuery({
    queryKey: ['master-pregao-ao-vivo'], refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_pregao_ao_vivo')
      if (error) throw error
      if (!data) throw semDados()
      return data as Painel
    },
  })
  if (q.isLoading) return <Carregando />
  if (q.error) return <p className="text-sm text-destructive">{(q.error as Error).message}</p>
  const p = q.data!
  const conectados = p.computadores.filter((c) => c.conectado)
  const dandoLances = conectados.filter((c) => (c.estado.itens_ligados?.length ?? 0) > 0 && c.estado.simulacao === false && !c.estado.demo)
  const ao_vivo = p.sessoes.filter((s) => s.situacao === 'acompanhando')

  return (
    <>
      <CabecalhoPagina titulo="Controle de disputas e Pregão ao Vivo" descricao="Usuários, computadores, processos, portais e agenda dos próximos 30 dias. Horários de Brasília. Atualiza a cada 30 segundos." />

      {dandoLances.length > 0 ? (
        <Card className="mb-6 flex items-start gap-3 border-amber-500/40 bg-amber-500/5 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div className="text-sm"><strong>{dandoLances.length} máquina(s) dando lances de verdade agora.</strong> Segure mudanças no Pregão ao Vivo e na API até as disputas terminarem.</div>
        </Card>
      ) : (
        <Card className="mb-6 flex items-start gap-3 border-emerald-500/40 bg-emerald-500/5 p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
          <div className="text-sm"><strong>Nenhuma máquina informou lances reais ativos no último sinal.</strong> {conectados.length ? `${conectados.length} computador(es) com o programa aberto (acompanhando ou em simulação).` : 'Nenhum computador com sinal recente.'} Confira também as sessões e os horários abaixo antes de atualizar.</div>
        </Card>
      )}

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs text-muted-foreground">Computadores conectados</p><p className="text-2xl font-semibold">{conectados.length}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted-foreground">Dando lances de verdade</p><p className="text-2xl font-semibold">{dandoLances.length}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted-foreground">Sessões acompanhadas agora</p><p className="text-2xl font-semibold">{ao_vivo.length}</p></Card>
      </div>

      <VersoesAppsMaster />

      <Card className="mb-6 p-5">
        <h2 className="mb-1 font-semibold">Máquina de lances · ajuste fino padrão</h2>
        <p className="mb-3 text-xs text-muted-foreground">Vale para todas as contas sem ajuste próprio. O ajuste de uma conta e o registro do que o programa fez ficam na ficha do cliente (Clientes → cliente).</p>
        <AjusteFinoMaquina org={null} />
      </Card>

      <Card className="mb-6 p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><MonitorSmartphone className="h-5 w-5 text-primary" />Computadores com o programa</h2>
        {!p.computadores.length ? <p className="text-sm text-muted-foreground">Nenhum computador nos últimos 30 dias.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="py-2 pr-3">Cliente</th><th className="py-2 pr-3">Usuário</th><th className="py-2 pr-3">Computador</th><th className="py-2 pr-3">Situação</th><th className="py-2 pr-3">Máquina de lances</th></tr>
              </thead>
              <tbody className="divide-y">
                {p.computadores.map((c) => {
                  const itens = c.estado.itens_ligados ?? []
                  return (
                    <tr key={c.id} className="align-top">
                      <td className="py-2 pr-3 font-medium">{c.org_nome}</td>
                      <td className="py-2 pr-3">{c.usuario ?? '—'}</td>
                      <td className="py-2 pr-3">{c.nome}<span className="block text-xs text-muted-foreground">versão {c.versao ?? '?'}</span></td>
                      <td className="py-2 pr-3">{c.conectado ? <Badge cor="verde">conectado</Badge> : <span className="text-xs text-muted-foreground">sem sinal · {haQuanto(c.sinal_em)}</span>}</td>
                      <td className="py-2 pr-3">
                        {!c.conectado || !itens.length ? <span className="text-xs text-muted-foreground">{c.conectado ? 'parada' : '—'}</span> : (
                          <>
                            <Badge cor={c.estado.demo ? 'neutro' : c.estado.simulacao === false ? 'amarelo' : 'azul'}>{c.estado.demo ? 'demonstração' : c.estado.simulacao === false ? `${itens.length} item(ns) dando lances` : `${itens.length} item(ns) em simulação`}</Badge>
                            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                              {itens.slice(0, 6).map((i) => <li key={i.chave + i.item}>{i.titulo ?? i.chave} · item {i.item}{i.minimo != null ? ` · mínimo ${formatarMoeda(i.minimo)}` : ''}</li>)}
                            </ul>
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><Radio className="h-5 w-5 text-primary" />Sessões acompanhadas (agora e nos últimos 2 dias)</h2>
        {!p.sessoes.length ? <p className="text-sm text-muted-foreground">Nenhuma sessão.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="py-2 pr-3">Cliente / usuário</th><th className="py-2 pr-3">Pregão / portal</th><th className="py-2 pr-3">Processo</th><th className="py-2 pr-3">Data e horário</th><th className="py-2 pr-3">Situação</th><th className="py-2 pr-3">Último evento</th><th className="py-2 pr-3">Lances da máquina hoje</th></tr>
              </thead>
              <tbody className="divide-y">
                {p.sessoes.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="py-2 pr-3 font-medium">{s.org_nome}<span className="block text-xs">{s.usuario ?? 'Usuário não identificado'}</span></td>
                    <td className="py-2 pr-3">{s.titulo ?? s.chave}<span className="block text-xs text-muted-foreground">{portalNome(s.portal)}</span></td>
                    <td className="max-w-[16rem] py-2 pr-3 text-xs">{s.processo ?? '—'}</td>
                    <td className="py-2 pr-3 text-xs">{s.data_abertura ? formatarDataHora(s.data_abertura) : 'Não informada'}</td>
                    <td className="py-2 pr-3">{s.situacao === 'acompanhando' ? <Badge cor={s.conectado ? 'verde' : 'amarelo'}>{s.conectado ? 'acompanhando' : 'sem sinal recente'}</Badge> : s.situacao === 'vigia' ? <Badge cor="azul">vigia do chat</Badge> : <span className="text-xs text-muted-foreground">{s.situacao}</span>}</td>
                    <td className="py-2 pr-3 text-xs">{s.ultimo ? formatarDataHora(s.ultimo) : '—'}</td>
                    <td className="py-2 pr-3">{s.lances_maquina_hoje}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card className="mt-6 p-5">
        <h2 className="font-bold">Agenda de disputas · próximos 30 dias</h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">Processos cadastrados pelos clientes, mesmo sem o programa aberto. A equipe mostra quem tem acesso ao processo; o responsável aparece quando foi definido.</p>
        {!(p.agenda?.length) ? <p className="text-sm">Nenhuma disputa agendada com data informada.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead><tr><th className="py-2 pr-4">Data e horário (Brasília)</th><th className="pr-4">Cliente / responsável / equipe</th><th className="pr-4">Processo</th><th>Portal</th></tr></thead>
            <tbody className="divide-y">{p.agenda.map((a) => <tr key={a.id} className="align-top">
              <td className="py-3 pr-4 font-bold text-primary">{formatarDataHora(a.data_abertura)}</td>
              <td className="py-3 pr-4"><p className="font-semibold">{a.org_nome}</p><p>{a.usuario ?? 'Responsável não definido'}</p><p className="mt-1 text-xs text-muted-foreground">Equipe: {a.usuarios?.join(', ') || 'Não informada'}</p></td>
              <td className="max-w-sm py-3 pr-4"><p className="font-semibold">{a.numero ?? 'Sem número'}</p><p>{a.objeto}</p><p className="mt-1 text-xs">{a.etapa}</p></td>
              <td className="py-3">{portalNome(a.portal)}</td>
            </tr>)}</tbody>
          </table></div>
        )}
        <p className="mt-4 text-xs text-muted-foreground">Atualizado em {formatarDataHora(p.agora)}. Processos sem data cadastrada não entram na agenda.</p>
      </Card>
    </>
  )
}
