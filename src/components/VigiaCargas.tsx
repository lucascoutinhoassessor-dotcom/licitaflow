import { useQuery } from '@tanstack/react-query'
import { Badge, Card } from '@/components/ui'
import { formatarDataHora } from '@/lib/format'
import { CHAVE_VIGIA, NOME_CARGA, ROTULO_SITUACAO, lerVigia, problema, vigiaParado, type SituacaoCarga } from '@/lib/vigiaCargas'

const COR: Record<SituacaoCarga, 'verde' | 'amarelo' | 'vermelho' | 'neutro'> = {
  ok: 'verde', aguardando: 'neutro', disparada: 'amarelo', atrasada: 'vermelho', sem_acesso: 'vermelho',
}

/** Integrações do master: situação das cargas que dependem do agendamento do GitHub. */
export default function VigiaCargas() {
  const q = useQuery({ queryKey: CHAVE_VIGIA, queryFn: lerVigia, refetchInterval: 5 * 60_000, retry: false })
  const e = q.data
  return <Card className="mb-6 space-y-3 p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Vigia das cargas do GitHub</h2>
      {e && <Badge cor={vigiaParado(e) ? 'vermelho' : 'verde'}>{vigiaParado(e) ? 'Vigia parado' : 'Vigia ativo'}</Badge>}
    </div>
    <p className="text-sm text-muted-foreground">
      De hora em hora o vigia confere se as cargas agendadas no GitHub rodaram. Se uma passar 1 hora do horário, ele dispara de novo
      (até 2 vezes). Se mesmo assim não sair, avisa no sino e por push, com e-mail de reserva.
    </p>
    {q.isError && <p role="alert" className="text-sm text-destructive">{(q.error as Error).message}</p>}
    {e && !e.cargas.length && <p className="text-sm text-muted-foreground">O vigia ainda não fez a primeira conferência.</p>}
    {e && <ul className="grid gap-3 md:grid-cols-2">
      {e.cargas.map(c => <li key={c.carga} className={`space-y-1 rounded-lg border p-3 text-xs ${problema(c.situacao) ? 'border-destructive/50' : ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{NOME_CARGA[c.carga]}</h3>
          <Badge cor={COR[c.situacao]}>{ROTULO_SITUACAO[c.situacao]}</Badge>
        </div>
        {c.detalhe && <p>{c.detalhe}</p>}
        {c.ultima_ok_em && <p className="text-muted-foreground">Última rodada com sucesso: {formatarDataHora(c.ultima_ok_em)}.</p>}
        {c.disparada_em && <p className="text-muted-foreground">Último disparo do vigia: {formatarDataHora(c.disparada_em)}.</p>}
        <p className="text-muted-foreground">Conferido em {formatarDataHora(c.conferido_em)}.</p>
      </li>)}
    </ul>}
  </Card>
}
