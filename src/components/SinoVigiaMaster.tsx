import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Popover from '@radix-ui/react-popover'
import { Bell } from 'lucide-react'
import { formatarDataHora } from '@/lib/format'
import { CHAVE_VIGIA, NOME_CARGA, ROTULO_SITUACAO, lerVigia, marcarVigiaLido, problema, vigiaParado } from '@/lib/vigiaCargas'

/** Sino do console do master: avisos do vigia das cargas (carga atrasada, GitHub sem acesso, vigia parado). */
export default function SinoVigiaMaster() {
  const qc = useQueryClient()
  const [aberto, setAberto] = useState(false)
  const q = useQuery({ queryKey: CHAVE_VIGIA, queryFn: lerVigia, refetchInterval: 5 * 60_000, retry: false })
  const ler = useMutation({ mutationFn: marcarVigiaLido, onSuccess: () => qc.invalidateQueries({ queryKey: CHAVE_VIGIA }) })
  const e = q.data
  const parado = e ? vigiaParado(e) : false
  const ruins = e?.cargas.filter(c => problema(c.situacao)) ?? []
  const n = (e?.nao_lidos ?? 0) + (parado ? 1 : 0)
  const rotulo = n ? `Avisos do vigia das cargas: ${n} não ${n === 1 ? 'lido' : 'lidos'}` : 'Avisos do vigia das cargas'
  return (
    <Popover.Root open={aberto} onOpenChange={setAberto}>
      <Popover.Trigger aria-label={rotulo} title={rotulo}
        className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-zinc-300 outline-none hover:bg-zinc-900 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-400/50 data-[state=open]:bg-zinc-900">
        <Bell className="h-5 w-5" aria-hidden />
        {n > 0 && <span className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-zinc-950" aria-hidden>{n > 9 ? '9+' : n}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="dark z-50 w-[min(92vw,24rem)] space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm text-zinc-100 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Vigia das cargas</h2>
            {(e?.nao_lidos ?? 0) > 0 && <button type="button" disabled={ler.isPending} onClick={() => ler.mutate()}
              className="rounded-lg border border-zinc-700 px-2 py-1 text-xs hover:bg-zinc-900 disabled:opacity-50">Marcar como lidos</button>}
          </div>
          {q.isError && <p role="alert" className="text-xs text-rose-300">{(q.error as Error).message}</p>}
          {ler.isError && <p role="alert" className="text-xs text-rose-300">{(ler.error as Error).message}</p>}
          {parado && <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-xs text-rose-200">
            O próprio vigia não confere as cargas há mais de 3 horas{e && !e.agenda ? ' (a rotina está desligada no banco)' : ''}. As cargas podem atrasar sem aviso.</p>}
          {ruins.map(c => <p key={c.carga} className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-100">
            <b>{NOME_CARGA[c.carga]}: {ROTULO_SITUACAO[c.situacao]}.</b> {c.detalhe}</p>)}
          {e && !e.avisos.length && !ruins.length && !parado && <p className="text-xs text-zinc-400">Nenhum aviso nos últimos 14 dias. As cargas estão em dia.</p>}
          {!!e?.avisos.length && <ul className="max-h-72 space-y-2 overflow-y-auto">
            {e.avisos.map((a, i) => <li key={`${a.criado_em}-${i}`} className={a.lido ? 'text-zinc-400' : ''}>
              <p className="font-medium">{!a.lido && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-rose-500 align-middle" aria-label="não lido" />}{a.titulo}</p>
              <p className="text-xs">{a.texto}</p>
              <p className="text-[11px] text-zinc-500">{formatarDataHora(a.criado_em)}</p>
            </li>)}
          </ul>}
          <Link to="/master/integracoes" onClick={() => setAberto(false)} className="block text-xs font-semibold text-amber-300 hover:underline">Ver a situação das cargas em Integrações</Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
