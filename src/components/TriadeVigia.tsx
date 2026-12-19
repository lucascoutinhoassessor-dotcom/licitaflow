import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BellRing, Monitor, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, semDados, mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { haQuanto } from '@/lib/agentesProcesso'
import { cn } from '@/lib/utils'
import { ativarPush, estadoPush, precisaInstalar, type EstadoPush } from '@/lib/push'
import { LINK_APP_ANDROID, acaoDoEstado, estadoAparelho, textoSituacao, type ResumoVigia } from '@/lib/triadeVigia'
import { Badge, Button } from '@/components/ui'

const ehIphone = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent)

/**
 * Computador, celular e LicitaForce: mostra quem está lendo o Compras.gov.br agora e como completar a tríade.
 * O LicitaForce avisa no sino e por push (inclusive no iPhone) quando o vigia muda ou ninguém está vigiando.
 */
export function TriadeVigia() {
  const { org } = useOrg()
  const [push, setPush] = useState<EstadoPush | null>(null)
  const [ativando, setAtivando] = useState(false)
  const [verAcao, setVerAcao] = useState(false)
  const r = useQuery({ queryKey: ['pav-vigia', org?.id], enabled: !!org, refetchInterval: 60_000, queryFn: async () => {
    const { data, error } = await supabase.rpc('pav_vigia', { p_org: org!.id })
    if (error) throw error
    if (!data) throw semDados()
    return data as ResumoVigia
  } })
  useEffect(() => { void estadoPush().then(setPush).catch(() => setPush('inativo')) }, [])
  if (!r.data) return null
  const s = textoSituacao(r.data)
  const eleito = r.data.eleito?.id
  const acao = r.data.precisa ? acaoDoEstado(r.data.estado) : null

  async function ativar() {
    setAtivando(true)
    try {
      const e = await ativarPush(); setPush(e)
      if (e === 'ativo') toast.success('Avisos ativados neste aparelho.')
      else if (e === 'negado') toast.error('O navegador bloqueou as notificações. Libere nas configurações e volte aqui.')
    } catch (e) { toast.error(mensagemErro(e)) } finally { setAtivando(false) }
  }

  return (
    <div className="mt-4 rounded-xl border p-3 text-sm sm:p-3.5" data-testid="triade-vigia">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <h2 className="font-semibold">Quem está vigiando o Compras.gov.br</h2>
        <Badge cor={s.cor}>{s.titulo}</Badge>
      </div>
      <p className="mt-1 max-w-2xl text-muted-foreground [overflow-wrap:anywhere]">{s.detalhe}</p>
      <p className="mt-1 text-xs text-muted-foreground" data-testid="triade-atualizacao">
        {r.data.situacao === 'nenhum' && r.data.desde ? `Interrompido ${haQuanto(r.data.desde)}. ` : ''}
        {r.data.ultimo_sinal_em ? `Último sinal de um aparelho ${haQuanto(r.data.ultimo_sinal_em)}. ` : ''}
        {r.data.conferido_em ? `Conferido ${haQuanto(r.data.conferido_em)}.` : ''}
      </p>
      {acao && (
        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 dark:border-amber-700 dark:bg-amber-950/40">
          <Button type="button" tamanho="sm" onClick={() => setVerAcao((v) => !v)} aria-expanded={verAcao}>{acao.botao}</Button>
          {verAcao && <p className="mt-2 text-xs">{acao.texto}</p>}
        </div>
      )}
      {r.data.dispositivos.length > 0 && (
        <ul className="mt-3 divide-y rounded-lg border">
          {r.data.dispositivos.map((a) => {
            const e = estadoAparelho(a, eleito)
            const Icone = a.tipo === 'android' ? Smartphone : Monitor
            return (
              <li key={a.id} className="flex items-start gap-2.5 px-3 py-2.5">
                <Icone aria-hidden className={cn('mt-0.5 h-4 w-4 shrink-0', a.id === eleito ? 'text-emerald-600' : 'text-muted-foreground')} />
                <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium [overflow-wrap:anywhere]">{a.nome}</p>
                    <p className="text-xs text-muted-foreground">{a.tipo === 'android' ? 'celular' : 'computador'}{a.versao ? ` · v${a.versao}` : ''} · sinal {haQuanto(a.sinal_em)}</p>
                    {a.tipo === 'android' && !a.vivo && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">O LicitaForce não recebeu um sinal recente deste celular. Abra o Sentinela e confira o estado da conexão. Se o sinal parar ao bloquear a tela, mesmo com as permissões liberadas, a execução em segundo plano precisa ser verificada.</p>}
                  </div>
                  <Badge cor={e.cor} className="self-start sm:self-center sm:shrink-0">{e.texto}</Badge>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="flex items-center gap-1.5 font-medium"><Monitor className="h-4 w-4" />Computador</p>
          <p className="mt-1 text-xs text-muted-foreground">O Pregão ao Vivo lê o portal com preferência. Pode ficar minimizado na bandeja.</p>
          <Link to="/app/pregao-ao-vivo" className="mt-1.5 inline-block text-xs font-semibold text-primary underline">Baixar ou conectar</Link>
        </div>
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="flex items-center gap-1.5 font-medium"><Smartphone className="h-4 w-4" />Celular Android</p>
          <p className="mt-1 text-xs text-muted-foreground">O app LicitaForce Sentinela assume a leitura quando o computador desliga, com o login do Compras.gov.br feito no próprio celular.</p>
          <a href={LINK_APP_ANDROID} className="mt-1.5 inline-block text-xs font-semibold text-primary underline">Baixar o LicitaForce Sentinela</a>
        </div>
        <div className="rounded-lg bg-muted/50 p-3 sm:col-span-2 xl:col-span-1">
          <p className="flex items-center gap-1.5 font-medium"><BellRing className="h-4 w-4" />iPhone e avisos</p>
          <p className="mt-1 text-xs text-muted-foreground">O iPhone recebe os avisos do Sentinela e da tríade: quem assumiu o vigia, quando ninguém está vigiando e quando o login expira.</p>
          {push === 'ativo' ? <p className="mt-1.5 text-xs font-semibold text-emerald-600">Avisos ativos neste aparelho</p>
            : ehIphone() && precisaInstalar() ? <p className="mt-1.5 text-xs font-medium">No Safari, toque em Compartilhar → "Adicionar à Tela de Início", abra o LicitaForce pelo ícone e ative os avisos.</p>
            : push === 'sem-suporte' ? <p className="mt-1.5 text-xs text-muted-foreground">Este navegador não recebe avisos. <Link to="/app/avisos" className="font-semibold text-primary underline">Ver como ativar</Link></p>
            : <Button type="button" tamanho="sm" variante="contorno" className="mt-1.5 w-full sm:w-auto" carregando={ativando} disabled={push === null} onClick={() => void ativar()}>Ativar avisos neste aparelho</Button>}
        </div>
      </div>
    </div>
  )
}
