import { useMemo, useState } from 'react'
import { BarChart3, ChevronDown, Download } from 'lucide-react'
import { Badge, Button, Card, Select } from '@/components/ui'
import { BASES_ABC, curvaAbc, LIMITE_A, LIMITE_B, melhorBase, planilhaCurvaAbc, type BaseAbc, type Classe, type ItemAbc } from '@/lib/curvaAbc'
import { formatarMoeda } from '@/lib/format'
import { cn } from '@/lib/utils'
import { solicitarDownloadLocal, revogarUrlLocalDepois } from '@/lib/baixarArquivoLocal'

const COR: Record<Classe, 'verde' | 'amarelo' | 'neutro'> = { A: 'verde', B: 'amarelo', C: 'neutro' }
const TEXTO: Record<Classe, string> = {
  A: 'Concentram o dinheiro: cote com mais de um fornecedor e prepare bem os lances.',
  B: 'Importância média: confira o preço e a margem.',
  C: 'Muitos itens, pouco valor: preço de referência basta.',
}
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`

/** Curva ABC dos itens do processo, com a planilha para baixar (CSV que abre no Excel). */
export function CurvaABC({ itens, processo, orgao, nomeArquivo }: { itens: ItemAbc[]; processo: string; orgao: string | null; nomeArquivo: string }) {
  const [base, setBase] = useState<BaseAbc>(() => melhorBase(itens))
  const [aberta, setAberta] = useState(false)
  const c = useMemo(() => curvaAbc(itens, base), [itens, base])
  if (!itens.length) return null

  function baixar() {
    const url = URL.createObjectURL(new Blob([planilhaCurvaAbc({ processo, orgao }, c)], { type: 'text/csv;charset=utf-8' }))
    try { solicitarDownloadLocal(url, `curva-abc-${nomeArquivo.replace(/[^\w-]+/g, '_')}.csv`) }
    finally { revogarUrlLocalDepois(url) }
  }

  return (
    <Card className="mb-5 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 font-semibold"><BarChart3 className="h-4 w-4 text-primary" />Curva ABC dos itens</h2>
          <p className="text-sm text-muted-foreground">Classe A soma {LIMITE_A}% do valor, B os próximos {LIMITE_B - LIMITE_A}% e C o restante.</p>
        </div>
        <Select className="h-10 sm:w-56" value={base} onChange={(e) => setBase(e.target.value as BaseAbc)} aria-label="Base de valor da curva ABC">
          {(Object.keys(BASES_ABC) as BaseAbc[]).map((b) => <option key={b} value={b}>{BASES_ABC[b]}</option>)}
        </Select>
        <Button variante="contorno" disabled={!c.linhas.length} onClick={baixar}><Download className="h-4 w-4" />Baixar planilha</Button>
      </div>

      {!c.linhas.length ? (
        <p className="mt-4 text-sm text-muted-foreground">Nenhum item tem {BASES_ABC[base].toLowerCase()} com quantidade. Troque a base ou gere o estudo de preços.</p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {c.resumo.map((r) => (
              <div key={r.classe} className="rounded-lg border p-3">
                <div className="flex items-center gap-2"><Badge cor={COR[r.classe]}>Classe {r.classe}</Badge><span className="text-sm font-semibold tabular-nums">{pct(r.pctValor)} do valor</span></div>
                <p className="mt-1 text-sm tabular-nums">{r.itens} {r.itens === 1 ? 'item' : 'itens'} ({pct(r.pctItens)}) · {formatarMoeda(r.valor)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{TEXTO[r.classe]}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            {c.resumo.map((r) => <div key={r.classe} className={cn(r.classe === 'A' ? 'bg-emerald-500' : r.classe === 'B' ? 'bg-amber-400' : 'bg-slate-400')} style={{ width: `${r.pctValor}%` }} />)}
          </div>
          {c.semValor.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{c.semValor.length} {c.semValor.length === 1 ? 'item ficou' : 'itens ficaram'} de fora por não ter {BASES_ABC[base].toLowerCase()}.</p>}
          <button type="button" onClick={() => setAberta((v) => !v)} className="mt-3 flex items-center gap-1 text-sm font-medium text-primary hover:underline" aria-expanded={aberta}>
            <ChevronDown className={cn('h-4 w-4 transition-transform', aberta && 'rotate-180')} />{aberta ? 'Esconder os itens' : `Ver os ${c.linhas.length} itens em ordem de valor`}
          </button>
          {aberta && (
            <div className="mt-3 overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr><th className="p-2">#</th><th className="p-2">Classe</th><th className="p-2">Item</th><th className="p-2 text-right">Qtd.</th><th className="p-2 text-right">Total</th><th className="p-2 text-right">% do total</th><th className="p-2 text-right">% acumulado</th></tr>
                </thead>
                <tbody className="divide-y">
                  {c.linhas.map((l) => (
                    <tr key={l.item.id}>
                      <td className="p-2 tabular-nums text-muted-foreground">{l.posicao}</td>
                      <td className="p-2"><Badge cor={COR[l.classe]}>{l.classe}</Badge></td>
                      <td className="max-w-[22rem] p-2"><span className="line-clamp-2">{l.item.numero_item != null ? `${l.item.numero_item}. ` : ''}{l.item.descricao}</span></td>
                      <td className="p-2 text-right tabular-nums">{Number(l.item.quantidade).toLocaleString('pt-BR')} {l.item.unidade ?? ''}</td>
                      <td className="p-2 text-right tabular-nums">{formatarMoeda(l.total)}</td>
                      <td className="p-2 text-right tabular-nums">{pct(l.pct)}</td>
                      <td className="p-2 text-right tabular-nums">{pct(l.acumulado)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
