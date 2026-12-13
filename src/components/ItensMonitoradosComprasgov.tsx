import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ListChecks } from 'lucide-react'
import { Button } from '@/components/ui'
import { abrirCompra } from '@/lib/compraFederal'
import { lerItensMonitorados, MAX_ITENS_MONITORADOS, salvarItensMonitorados } from '@/lib/itensMonitorados'

/** Escolha dos itens que o vigia do programa do Windows acompanha (posição, situação e recursos). */
export function ItensMonitoradosComprasgov({ orgId, idCompra, titulo }: { orgId: string; idCompra: string; titulo: string }) {
  const qc = useQueryClient()
  const [aberto, setAberto] = useState(false)
  const [marcados, setMarcados] = useState<number[] | null>(null)
  const [salvando, setSalvando] = useState(false)
  const escolhidos = useQuery({ queryKey: ['itens-monitorados', orgId, idCompra], queryFn: () => lerItensMonitorados(orgId, idCompra) })
  const compra = useQuery({ queryKey: ['compra-federal', idCompra], enabled: aberto, staleTime: 10 * 60_000, queryFn: ({ signal }) => abrirCompra(idCompra, signal) })
  useEffect(() => { if (escolhidos.data && marcados === null) setMarcados(escolhidos.data) }, [escolhidos.data, marcados])

  const itens = (compra.data?.itens ?? []).map(i => ({ n: i.numeroPortal ?? i.numero, descricao: i.descricao })).filter(i => Number.isInteger(i.n) && i.n > 0)
  const lista = marcados ?? []
  const alternar = (n: number) => setMarcados(lista.includes(n) ? lista.filter(x => x !== n) : lista.length >= MAX_ITENS_MONITORADOS ? lista : [...lista, n])
  const salvar = async () => {
    setSalvando(true)
    try {
      const salvos = await salvarItensMonitorados(orgId, idCompra, lista, titulo)
      qc.setQueryData(['itens-monitorados', orgId, idCompra], salvos)
      toast.success(salvos.length ? `${salvos.length} item(ns) monitorado(s).` : 'Nenhum item monitorado.')
      setAberto(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.')
    } finally { setSalvando(false) }
  }
  const atuais = escolhidos.data ?? []
  return <div className="space-y-2 rounded-md bg-muted/35 p-2.5">
    <p className="flex items-center gap-2 text-xs font-semibold"><ListChecks className="h-4 w-4 text-primary" /> Itens monitorados</p>
    <p className="text-xs text-muted-foreground">{escolhidos.isError ? 'Não foi possível consultar os itens monitorados.'
      : atuais.length ? `Acompanhando ${atuais.length === 1 ? 'o item' : 'os itens'} ${atuais.join(', ')}: posição e situação da proposta da sua empresa, primeiro colocado e intenções de recurso.`
      : 'Escolha os itens que você disputa para receber aviso quando a posição ou a situação da sua proposta mudar, ou quando houver intenção de recurso.'}</p>
    {!aberto ? <Button tamanho="sm" variante="contorno" onClick={() => setAberto(true)}>{atuais.length ? 'Alterar itens' : 'Escolher itens'}</Button>
      : <div className="space-y-2">
        {compra.isLoading ? <p role="status" className="text-xs text-muted-foreground">Carregando os itens da compra…</p>
          : compra.isError ? <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">Não foi possível carregar os itens desta compra agora.</p>
          : !itens.length ? <p className="text-xs text-muted-foreground">Esta compra ainda não tem itens publicados.</p>
          : <ul className="max-h-56 space-y-1 overflow-y-auto rounded border bg-background p-2 text-xs">{itens.map(i => <li key={i.n}>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={lista.includes(i.n)} onChange={() => alternar(i.n)} disabled={!lista.includes(i.n) && lista.length >= MAX_ITENS_MONITORADOS} />
              <span><strong>Item {i.n}</strong> · {i.descricao}</span>
            </label>
          </li>)}</ul>}
        <p className="text-xs text-muted-foreground">{lista.length} de até {MAX_ITENS_MONITORADOS} itens.</p>
        <div className="flex gap-2">
          <Button tamanho="sm" onClick={salvar} disabled={salvando || compra.isLoading}>{salvando ? 'Salvando…' : 'Salvar'}</Button>
          <Button tamanho="sm" variante="contorno" onClick={() => { setMarcados(atuais); setAberto(false) }}>Cancelar</Button>
        </div>
      </div>}
    <p className="text-xs text-muted-foreground">Quem acompanha é o programa do Windows, com a sua sessão do Compras.gov.br, a cada 5 minutos. A primeira leitura de cada item só registra a situação atual.</p>
  </div>
}
