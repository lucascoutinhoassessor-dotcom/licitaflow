import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ExternalLink, Star, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card } from '@/components/ui'
import { mensagemErro, supabase } from '@/lib/supabase'

interface Vinculo {
  id: string
  item: string
  fornecedores_carteira: { id: string; nome: string; pais: string | null; tipo: string | null; favorito: boolean; dados: { site?: string; email?: string; telefone?: string } } | null
}

/** Fornecedores da carteira vinculados a este processo (ou a um item dele), com atalho para pesquisar mais. */
export default function FornecedoresVinculados({ processoId, podeEditar }: { processoId: string; podeEditar: boolean }) {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['fornecedores-vinculos', processoId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fornecedores_vinculos')
        .select('id,item,fornecedores_carteira(id,nome,pais,tipo,favorito,dados)')
        .eq('processo_id', processoId)
        .order('created_at', { ascending: false })
        .limit(50)
      // Banco sem a migração: o cartão só não aparece.
      if (error) return [] as Vinculo[]
      return (data ?? []) as unknown as Vinculo[]
    },
  })

  async function desvincular(id: string) {
    const { error } = await supabase.from('fornecedores_vinculos').delete().eq('id', id)
    if (error) return toast.error(mensagemErro(error))
    toast.success('Fornecedor desvinculado. Ele continua na carteira.')
    void qc.invalidateQueries({ queryKey: ['fornecedores-vinculos', processoId] })
  }

  const lista = q.data ?? []
  return (
    <Card className="mt-6 p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-primary" />Fornecedores</h2>
        <Link to={`/app/agentes/fornecedores?processo=${processoId}`}><Button tamanho="sm" variante="contorno">Encontrar fornecedores</Button></Link>
      </div>
      {!lista.length ? (
        <p className="mt-3 text-sm text-muted-foreground">Nenhum fornecedor vinculado. Na pesquisa de fornecedores, use "Vincular a processo" para guardar aqui quem vai cotar.</p>
      ) : (
        <ul className="mt-3 divide-y text-sm">
          {lista.map((v) => {
            const f = v.fornecedores_carteira
            if (!f) return null
            return (
              <li key={v.id} className="flex items-start gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 font-medium">{f.favorito && <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />}<span className="truncate">{f.nome}</span></p>
                  <p className="text-xs text-muted-foreground">{[f.tipo, f.pais, v.item ? `item: ${v.item}` : null, f.dados?.email, f.dados?.telefone].filter(Boolean).join(' · ') || 'Sem detalhes'}</p>
                </div>
                {f.dados?.site && /^https?:\/\//.test(f.dados.site) && (
                  <a href={f.dados.site} target="_blank" rel="noopener noreferrer" className="rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Abrir site"><ExternalLink className="h-4 w-4" /></a>
                )}
                {podeEditar && <button type="button" onClick={() => desvincular(v.id)} className="rounded p-1 text-muted-foreground hover:text-destructive" aria-label="Desvincular"><X className="h-4 w-4" /></button>}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
