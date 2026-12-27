import { useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gauge, ScrollText } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, mensagemErro } from '@/lib/supabase'
import { Abas, Aviso, Badge, Button, Campo, Card, Input } from '@/components/ui'

// Master → máquina de lances do Pregão ao Vivo: o ajuste fino (reação e intervalo entre lances), que o
// cliente não edita mais, e o registro de tudo que o programa fez em cada conta.

interface Ajuste { reacao_ms: number; intervalo_ms: number; atualizado_em: string | null }
interface Ajustes { geral: Ajuste | null; conta: Ajuste | null }

const segundos = (ms: number | null | undefined) => (ms ? (ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false }) : '0')
/** "1,5" → 1500 ms. Vazio = 0. undefined = inválido. */
function lerSegundos(v: string): number | undefined {
  const n = Number(v.trim().replace(',', '.') || 0)
  return Number.isFinite(n) && n >= 0 && n <= 600 ? Math.round(n * 1000) : undefined
}
const textoAjuste = (a: Ajuste | null | undefined) =>
  !a ? '—' : `reação ${a.reacao_ms ? `${segundos(a.reacao_ms)} s` : 'na hora'} · intervalo ${a.intervalo_ms ? `${segundos(a.intervalo_ms)} s` : 'o do portal'}`

/** Ajuste fino da máquina de lances. org nulo = padrão geral de todas as contas. */
export function AjusteFinoMaquina({ org }: { org: string | null }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-pav-ajustes', org], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_pav_ajustes', { p_org: org })
    if (error) throw error
    return data as Ajustes
  } })
  const [editando, setEditando] = useState(false)
  const [reacao, setReacao] = useState('')
  const [intervalo, setIntervalo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const valendo = org ? (q.data?.conta ?? q.data?.geral) : q.data?.geral

  function abrir() {
    setReacao(segundos(valendo?.reacao_ms)); setIntervalo(segundos(valendo?.intervalo_ms)); setEditando(true)
  }
  async function gravar(remover = false) {
    const r = lerSegundos(reacao), i = lerSegundos(intervalo)
    if (!remover && (r === undefined || i === undefined)) { toast.error('Use segundos de 0 a 600 (ex.: 0,5).'); return }
    setOcupado(true)
    try {
      const { error } = await supabase.rpc('admin_pav_ajustes_salvar', { p_org: org, p_reacao_ms: r ?? 0, p_intervalo_ms: i ?? 0, p_remover: remover })
      if (error) throw error
      await qc.invalidateQueries({ queryKey: ['admin-pav-ajustes'] })
      if (org) await qc.invalidateQueries({ queryKey: ['admin-pav-registros', org] })
      toast.success(remover ? 'A conta voltou ao padrão geral.' : 'Ajuste salvo. O programa do cliente aplica em até 1 minuto.')
      setEditando(false)
    } catch (e) { toast.error(mensagemErro(e)) } finally { setOcupado(false) }
  }

  if (q.isError) return <Aviso>Ajuste fino indisponível. Verifique se a migração do registro do Pregão ao Vivo foi aplicada.</Aviso>
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium">
            {textoAjuste(valendo)}{' '}
            {org && (q.data?.conta ? <Badge cor="amarelo">Desta conta</Badge> : <Badge>Padrão geral</Badge>)}
          </p>
          <p className="text-xs text-muted-foreground">
            Reação: quanto a máquina espera depois do lance do concorrente para cobrir. Intervalo: tempo mínimo entre dois lances do cliente
            (o mínimo do portal sempre vale). 0 = na hora / só o do portal.
          </p>
        </div>
        {!editando && <Button tamanho="sm" variante="contorno" onClick={abrir} disabled={q.isLoading}>Alterar</Button>}
      </div>
      {editando && (
        <div className="flex flex-wrap items-end gap-3">
          <Campo rotulo="Reação (segundos)" htmlFor={`aj-r-${org ?? 'g'}`}><Input id={`aj-r-${org ?? 'g'}`} className="w-32" inputMode="decimal" value={reacao} onChange={(e) => setReacao(e.target.value)} /></Campo>
          <Campo rotulo="Intervalo entre lances (segundos)" htmlFor={`aj-i-${org ?? 'g'}`}><Input id={`aj-i-${org ?? 'g'}`} className="w-32" inputMode="decimal" value={intervalo} onChange={(e) => setIntervalo(e.target.value)} /></Campo>
          <Button tamanho="sm" carregando={ocupado} onClick={() => gravar()}>Salvar</Button>
          {org && q.data?.conta && <Button tamanho="sm" variante="contorno" disabled={ocupado} onClick={() => gravar(true)}>Voltar ao padrão geral</Button>}
          <Button tamanho="sm" variante="fantasma" disabled={ocupado} onClick={() => setEditando(false)}>Cancelar</Button>
        </div>
      )}
      {org && q.data?.conta && <p className="text-xs text-muted-foreground">Padrão geral: {textoAjuste(q.data.geral)}</p>}
    </div>
  )
}

interface Registro {
  id: number; quando: string; nivel: 'info' | 'lento' | 'erro'; tipo: string; portal: string | null; chave: string | null; item: string | null
  texto: string; duracao_ms: number | null; dados: Record<string, unknown>; versao: string | null; computador: string | null; usuario: string | null
}
interface Pagina {
  registros: Registro[]
  resumo: { lances_24h: number; erros_24h: number; lentos_24h: number; resposta_media_ms: number | null; ultimo: string | null } | null
  computadores: { nome: string; versao: string | null; sinal_em: string; registros?: { pendentes: number; erro: string | null } | null }[]
}

const TIPOS: Record<string, string> = {
  lance_enviado: 'Lance enviado', lance_simulado: 'Simulação', lance_recusado: 'Lance recusado', recusa_intervalo: 'Portal pediu para aguardar',
  lance_incerto: 'Envio incerto', item_ligado: 'Ligou', item_desligado: 'Desligou', estrategia: 'Mudou estratégia', limite: 'Chegou ao mínimo',
  lance_aprendido: 'Aprendeu o lance', parar_tudo: 'Parar tudo', modo_simulacao: 'Modo simulação', sala_atrasada: 'Sala atrasada', sessao_portal: 'Sessão do portal',
  portal_login: 'Login no portal', portal_conexao: 'Conexão com o portal', configuracao: 'Configuração', ajuste_master: 'Ajuste do master', ajuste_recebido: 'Ajuste aplicado',
  erro_programa: 'Erro do programa', vigia_chat: 'Vigia do chat', atualizacao: 'Atualização', programa_aberto: 'Programa aberto',
}
const NIVEL = { info: { cor: 'neutro', rotulo: 'normal' }, lento: { cor: 'amarelo', rotulo: 'lento' }, erro: { cor: 'vermelho', rotulo: 'erro' } } as const
type Filtro = 'tudo' | 'erro' | 'lento' | 'lances'
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Linha do tempo do programa instalado nesta conta: o que o cliente fez, o que deu erro e o que ficou lento. */
export function RegistroMaquinaLances({ org }: { org: string }) {
  const [filtro, setFiltro] = useState<Filtro>('tudo')
  const [aberto, setAberto] = useState<number | null>(null)
  const q = useInfiniteQuery({
    queryKey: ['admin-pav-registros', org, filtro],
    initialPageParam: null as { quando: string; id: number } | null,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc('admin_pav_registros', {
        p_org: org, p_nivel: filtro === 'erro' || filtro === 'lento' ? filtro : null, p_antes: pageParam?.quando ?? null, p_antes_id: pageParam?.id ?? null, p_limite: 100, p_tipo: filtro === 'lances' ? 'lances' : null,
      })
      if (error) throw error
      return data as Pagina
    },
    getNextPageParam: (ult) => { const r = ult.registros[ult.registros.length - 1]; return ult.registros.length === 100 ? { quando: r.quando, id: r.id } : null },
    refetchInterval: 30_000,
  })
  const primeira = q.data?.pages[0]
  const todos = (q.data?.pages ?? []).flatMap((p) => p.registros)
  const linhas = filtro === 'lances' ? todos.filter((r) => r.tipo.startsWith('lance_') || r.tipo === 'recusa_intervalo' || r.tipo === 'limite') : todos
  const r = primeira?.resumo

  if (q.isError) return <Aviso>Registro indisponível. Verifique se a migração do registro do Pregão ao Vivo foi aplicada.</Aviso>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Lances enviados (24 h)', r?.lances_24h ?? 0, ''],
          ['Erros (24 h)', r?.erros_24h ?? 0, (r?.erros_24h ?? 0) > 0 ? 'text-red-500' : ''],
          ['Lentidão (24 h)', r?.lentos_24h ?? 0, (r?.lentos_24h ?? 0) > 0 ? 'text-amber-500' : ''],
          ['Resposta média do portal (7 dias)', r?.resposta_media_ms != null ? `${r.resposta_media_ms} ms` : '—', ''],
        ].map(([rotulo, valor, cor]) => (
          <div key={String(rotulo)} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{rotulo}</p><p className={`mt-1 text-xl font-semibold ${cor}`}>{valor}</p></div>
        ))}
      </div>
      {!!primeira?.computadores.length && (
        <p className="text-xs text-muted-foreground">
          Computadores: {primeira.computadores.map((c) => `${c.nome} (versão ${c.versao ?? '?'})`).join(' · ')}.
          {' '}O registro só existe a partir da versão 0.2.15 do programa.
        </p>
      )}
      {primeira?.computadores.filter((c) => c.registros?.erro || (c.registros?.pendentes ?? 0) > 0).map((c) => <Aviso key={c.nome}>{c.nome}: {c.registros?.pendentes ?? 0} registro(s) aguardando envio. {c.registros?.erro ? `Última falha: ${c.registros.erro}` : 'O programa tentará sincronizar novamente.'}</Aviso>)}
      <Abas<Filtro> abas={[{ id: 'tudo', rotulo: 'Tudo' }, { id: 'erro', rotulo: 'Erros' }, { id: 'lento', rotulo: 'Lentidão' }, { id: 'lances', rotulo: 'Lances' }]} atual={filtro} aoTrocar={(f) => { setFiltro(f); setAberto(null) }} />
      {q.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p> : !linhas.length ? (
        <p className="text-sm text-muted-foreground">Nada registrado{filtro === 'tudo' ? ' nos últimos 90 dias' : ' com este filtro'}.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {linhas.map((l) => (
            <li key={l.id} className="p-3 text-sm">
              <button type="button" className="flex w-full flex-col gap-1 text-left sm:flex-row sm:items-start sm:gap-3" onClick={() => setAberto(aberto === l.id ? null : l.id)}>
                <span className="shrink-0 font-mono text-xs text-muted-foreground sm:w-32">{quando(l.quando)}</span>
                <span className="flex shrink-0 gap-1 sm:w-48"><Badge cor={NIVEL[l.nivel].cor}>{NIVEL[l.nivel].rotulo}</Badge><span className="text-xs font-medium">{TIPOS[l.tipo] ?? l.tipo}</span></span>
                <span className="min-w-0 flex-1 break-words">
                  {l.texto}
                  {(l.chave || l.duracao_ms != null) && (
                    <span className="block text-xs text-muted-foreground">
                      {l.chave && <>Compra {l.chave}{l.item ? ` · item ${l.item}` : ''}</>}
                      {l.duracao_ms != null && <>{l.chave ? ' · ' : ''}{l.duracao_ms} ms</>}
                    </span>
                  )}
                </span>
              </button>
              {aberto === l.id && (
                <div className="mt-2 space-y-1 rounded bg-muted/40 p-2 text-xs">
                  <p>Usuário: {l.usuario ?? '—'} · Computador: {l.computador ?? '—'} · Versão: {l.versao ?? '—'}{l.portal ? ` · Portal: ${l.portal}` : ''}</p>
                  {Object.keys(l.dados ?? {}).length > 0 && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(l.dados, null, 2)}</pre>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && <Button tamanho="sm" variante="contorno" carregando={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Carregar mais antigos</Button>}
    </div>
  )
}

/** Bloco da ficha do cliente no master. */
export function MaquinaLancesCliente({ org }: { org: string }) {
  return (
    <Card className="mb-6 space-y-5 p-5">
      <div>
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><Gauge className="h-5 w-5 text-primary" />Máquina de lances · ajuste fino</h2>
        <AjusteFinoMaquina org={org} />
      </div>
      <div>
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><ScrollText className="h-5 w-5 text-primary" />Registro do Pregão ao Vivo</h2>
        <RegistroMaquinaLances org={org} />
      </div>
    </Card>
  )
}
