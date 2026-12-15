import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight } from 'lucide-react'
import { controleDaCompra, type CompraFederal } from '@/lib/compraFederal'
import { consultarComLimite } from '@/lib/conexao'
import { nomeCurtoPreco, rotaEditalHistorico } from '@/lib/apresentacaoHistoricoPreco'
import { Badge } from '@/components/ui'
import FichaItemPreco from '@/components/FichaItemPreco'
import { identificacaoCompra, type CompraPreco } from '@/lib/precos'
import { formatarData, formatarMoeda } from '@/lib/format'
import { useAcessoFichaEmpresa } from '@/hooks/useAcessoFichaEmpresa'
import { UF_NOME } from '@/lib/mercado'

/** Resultado compacto. O título abre a ficha deste item sem sair da pesquisa. */
export default function CartaoCompraPreco({ compra: c }: { compra: CompraPreco }) {
  const [ficha, setFicha] = useState(false)
  const podeAbrirEmpresa = useAcessoFichaEmpresa()
  const navigate = useNavigate()
  const cache = useQueryClient()
  const [abertura, setAbertura] = useState<'buscando' | 'indisponivel' | null>(null)
  const presente = useRef(false)
  useEffect(() => { presente.current = true; return () => { presente.current = false } }, [])
  const titulo = `${c.numeroItem == null ? 'Item' : `Item ${c.numeroItem}`} · ${nomeCurtoPreco(c)}`
  const identificacao = `${c.orgao ?? 'Órgão não informado'} · ${identificacaoCompra(c.idCompra, c.modalidade)}`
  async function abrirEdital() {
    setAbertura('buscando')
    try {
      const emCache = cache.getQueryData<CompraFederal>(['compra-federal', c.idCompra])
      const direto = emCache?.idCompra === c.idCompra ? rotaEditalHistorico(emCache.controle) : null
      const rota = direto ?? rotaEditalHistorico(await cache.fetchQuery({
        queryKey: ['controle-pncp-compra', c.idCompra],
        queryFn: ({ signal }) => consultarComLimite(abort => controleDaCompra(c.idCompra, abort), signal),
        staleTime: 600_000, retry: false,
      }))
      if (!presente.current) return
      if (!rota) throw new Error('Edital sem identificação oficial')
      setAbertura(null)
      navigate(rota)
    } catch {
      if (presente.current) setAbertura('indisponivel')
    }
  }
  return (
    <article className="lf-cartao min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {/^\d{15,20}$/.test(c.idCompra)
          ? <button type="button" aria-label={`Abrir edital: ${identificacao}`} disabled={abertura === 'buscando'} onClick={() => void abrirEdital()}
            className="inline-flex min-h-9 min-w-0 max-w-full items-center gap-1 rounded-lg border px-2 text-left text-primary focus-visible:outline focus-visible:outline-2 hover:bg-muted disabled:opacity-60">
            <span className="min-w-0 break-words">{abertura === 'buscando' ? 'Identificando o edital…' : identificacao}</span><ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0" />
          </button>
          : <span>{identificacao}</span>}
        {c.uf && <Badge>{UF_NOME[c.uf] ?? c.uf}</Badge>}
      </div>
      <button type="button" onClick={() => setFicha(true)} aria-haspopup="dialog"
        className="mt-2 block break-words text-left font-semibold text-sky-700 hover:underline dark:text-sky-300">{titulo}</button>
      {abertura === 'indisponivel' && <p role="status" className="mt-1 text-sm text-muted-foreground">Não foi possível identificar este edital. Tente novamente ou abra a ficha do item.</p>}
      <dl className="mt-3 grid grid-cols-2 gap-3 rounded-xl bg-muted/50 p-3 text-sm sm:grid-cols-5">
        <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Data do registro</dt><dd className="mt-0.5 font-semibold">{formatarData(c.data ?? c.dataCompra)}</dd></div>
        <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Quantidade</dt><dd className="mt-0.5 font-semibold">{c.quantidade?.toLocaleString('pt-BR') ?? '—'}</dd></div>
        <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Unidade</dt><dd className="mt-0.5 break-words font-semibold">{c.unidade || '—'}</dd></div>
        <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Marca</dt><dd className="mt-0.5 break-words font-semibold">{c.marca?.trim() || 'Não informada pela fonte'}</dd></div>
        <div><dt className="text-[11px] font-semibold uppercase text-muted-foreground">Homologado (unit.)</dt><dd className="mt-0.5 font-bold text-emerald-700 dark:text-emerald-300">{formatarMoeda(c.preco)}</dd></div>
      </dl>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
        <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
          {c.fornecedor && <p className="flex flex-wrap items-center gap-2"><Badge cor="verde">Vencedor</Badge>
            {podeAbrirEmpresa && c.cnpj && /^\d{14}$/.test(c.cnpj)
              ? <Link to={`/app/analise-empresas/${c.cnpj}`} className="font-semibold hover:underline">{c.fornecedor}</Link>
              : <span className="font-semibold">{c.fornecedor}</span>}</p>}
        </div>
        <button type="button" onClick={() => setFicha(true)} aria-haspopup="dialog"
          className="inline-flex min-h-9 shrink-0 items-center rounded-full border px-4 text-xs font-semibold hover:bg-muted">Ver ficha do item</button>
      </div>
      {ficha && <FichaItemPreco compra={c} aoFechar={() => setFicha(false)} />}
    </article>
  )
}
