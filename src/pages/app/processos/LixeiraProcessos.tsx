import { useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { Aviso, Button, Carregando, Modal, Vazio } from '@/components/ui'
import { useAcoesLixeira, useLixeira } from '@/hooks/useLixeira'
import { DIAS_LIXEIRA, textoPrazoLixeira } from '@/lib/lixeira'
import { ETAPAS, type Etapa } from '@/lib/dominio'
import { formatarDataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'

/** Botão "Lixeira (n)" e a janela com os processos excluídos nos últimos 30 dias. */
export function LixeiraProcessos() {
  const [aberta, setAberta] = useState(false)
  const { podeEditar } = useOrg()
  const q = useLixeira()
  const { restaurar, restaurarVarios, apagarDeVez } = useAcoesLixeira()
  const [ocupado, setOcupado] = useState('')
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const total = q.data?.length ?? 0
  if (!total && !aberta) return null

  async function agir(id: string, fn: (id: string) => Promise<boolean>) {
    setOcupado(id)
    try { await fn(id) } finally { setOcupado('') }
  }

  return (
    <>
      <button type="button" onClick={() => setAberta(true)} className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-foreground hover:bg-muted">
        <Trash2 className="h-4 w-4" /> Lixeira ({total})
      </button>
      <Modal aberto={aberta} aoFechar={() => setAberta(false)} titulo="Lixeira de processos">
        <p className="mb-3 text-sm text-muted-foreground">
          Processos excluídos ficam aqui por {DIAS_LIXEIRA} dias. Restaurar devolve itens, prazos, tarefas, documentos e a linha do tempo.
        </p>
        {q.isLoading ? <Carregando /> : q.isError ? <Aviso>{mensagemErro(q.error)}</Aviso> : !total ? (
          <Vazio titulo="Lixeira vazia" texto="Nenhum processo excluído nos últimos 30 dias." />
        ) : (
          <>
          {podeEditar && total > 1 && (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4" checked={q.data!.every((p) => marcados.has(p.id))} onChange={(e) => setMarcados(e.target.checked ? new Set(q.data!.map((p) => p.id)) : new Set())} aria-label="Selecionar todos da lixeira" />
                {marcados.size ? `${marcados.size} selecionado(s)` : 'Selecionar todos'}
              </label>
              {marcados.size > 0 && (
                <Button tamanho="sm" variante="contorno" className="ml-auto" carregando={ocupado === 'lote'} onClick={async () => { setOcupado('lote'); try { await restaurarVarios([...marcados]); setMarcados(new Set()) } finally { setOcupado('') } }}>
                  <RotateCcw className="h-4 w-4" /> Restaurar {marcados.size}
                </Button>
              )}
            </div>
          )}
          <ul className="divide-y rounded-lg border">
            {q.data!.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                {podeEditar && total > 1 && (
                  <input type="checkbox" className="h-4 w-4 shrink-0" checked={marcados.has(p.id)} aria-label="Selecionar processo"
                    onChange={() => setMarcados((m) => { const n = new Set(m); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-medium">{p.numero ? `${p.numero} · ` : ''}{p.objeto || 'Processo sem objeto'}</p>
                  <p className="text-xs text-muted-foreground">
                    {[p.orgao_nome, p.etapa ? ETAPAS[p.etapa as Etapa] ?? p.etapa : null].filter(Boolean).join(' · ')}
                  </p>
                  <p className="text-xs text-muted-foreground">Excluído em {formatarDataHora(p.excluido_em)} · {textoPrazoLixeira(p.excluido_em)}</p>
                </div>
                {podeEditar && (
                  <div className="flex shrink-0 gap-2">
                    <Button tamanho="sm" variante="contorno" carregando={ocupado === p.id} onClick={() => agir(p.id, restaurar)}>
                      <RotateCcw className="h-4 w-4" /> Restaurar
                    </Button>
                    <Button tamanho="sm" variante="fantasma" className="text-destructive hover:bg-destructive/10" disabled={!!ocupado} onClick={() => agir(p.id, apagarDeVez)} aria-label="Apagar de vez" title="Apagar de vez">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          </>
        )}
      </Modal>
    </>
  )
}
