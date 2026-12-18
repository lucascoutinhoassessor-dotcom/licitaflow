import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, Puzzle } from 'lucide-react'
import { Button } from '@/components/ui'
import { PACOTE_EXTENSAO, VERSAO_EXTENSAO, useBuscaPropostas, type EstadoBusca } from '@/lib/extensao'
import { itensValidos, textoPedido, usePedidoPropostasApp } from '@/lib/pedidoPropostas'

/**
 * Ao abrir a compra, pede ao app Pregão ao Vivo da empresa (se houver um computador ligado) que traga
 * as propostas do Compras.gov.br. Sem o app aberto, a extensão do navegador faz a mesma busca; sem nenhum
 * dos dois, mostra como baixar e instalar a extensão.
 */
export function PedidoConcorrentesApp({ idCompra, itens, temPropostas }: { idCompra: string | null; itens: number[]; temPropostas: boolean }) {
  const pedido = usePedidoPropostasApp(idCompra, itens, temPropostas)
  const { estado, buscar, mostrarPortal } = useBuscaPropostas(idCompra)
  const alvos = itensValidos(itens)
  const appAberto = pedido?.appAberto ?? false

  // Sem o app aberto e sem propostas guardadas: a extensão busca sozinha, uma vez por compra.
  const jaBuscou = useRef<string | null>(null)
  useEffect(() => {
    if (!idCompra || temPropostas || appAberto || !pedido || estado.fase !== 'pronta' || !alvos.length || jaBuscou.current === idCompra) return
    if (buscar(alvos)) jaBuscou.current = idCompra
  }, [idCompra, temPropostas, appAberto, pedido, estado.fase, alvos, buscar])

  const texto = textoPedido(pedido)
  const extensaoAtiva = estado.fase !== 'sem-extensao' && estado.fase !== 'desatualizada' && estado.fase !== 'pronta'
  return (
    <div className="mb-3 space-y-2">
      {texto && !extensaoAtiva && <p role="status" className="text-sm text-muted-foreground">{texto}</p>}
      {idCompra && <LinhaExtensao estado={estado} temPropostas={temPropostas} appAberto={appAberto} podeBuscar={alvos.length > 0} buscar={() => buscar(alvos)} mostrarPortal={mostrarPortal} />}
    </div>
  )
}

function textoExtensao(estado: EstadoBusca, temPropostas: boolean): string | null {
  switch (estado.fase) {
    case 'fila': return `Na fila da extensão (posição ${estado.posicao}).`
    case 'buscando': return `Buscando as propostas no Compras.gov.br pela extensão: ${estado.feitos} de ${estado.total} itens…`
    case 'gravando': return 'Guardando as propostas…'
    case 'concluida': return `Pronto: propostas de ${estado.itens} ${estado.itens === 1 ? 'item guardadas' : 'itens guardadas'}.${estado.faltaram ? ` ${estado.faltaram} sem resposta do portal.` : ''}`
    case 'ajuda': case 'erro': return estado.mensagem
    case 'pronta': return temPropostas ? 'Extensão pronta. Use “Atualizar propostas” para buscar de novo.' : 'Extensão pronta.'
    default: return null
  }
}

function LinhaExtensao({ estado, temPropostas, appAberto, podeBuscar, buscar, mostrarPortal }: {
  estado: EstadoBusca; temPropostas: boolean; appAberto: boolean; podeBuscar: boolean; buscar: () => void; mostrarPortal: () => void
}) {
  const [comoInstalar, setComoInstalar] = useState(false)

  if (estado.fase === 'sem-extensao' || estado.fase === 'desatualizada') {
    // Com o app aberto, a extensão não faz falta; o convite só aparece quando ainda faltam as propostas.
    if (appAberto || (temPropostas && estado.fase === 'sem-extensao')) return null
    return (
      <div className="rounded-xl border bg-muted/40 px-3 py-2 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <Puzzle className="h-4 w-4 shrink-0 text-sky-500" />
          <span className="min-w-0 flex-1">
            {estado.fase === 'desatualizada'
              ? `Atualize a extensão do LicitaForce para a versão ${VERSAO_EXTENSAO} para trazer as propostas.`
              : 'Sem o app aberto? A extensão do LicitaForce para Chrome ou Edge traz todas as propostas desta compra.'}
          </span>
          <a href={PACOTE_EXTENSAO} download className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-2">
            <Download className="h-3.5 w-3.5" />Baixar a extensão
          </a>
          <button type="button" onClick={() => setComoInstalar((v) => !v)} className="font-semibold text-primary underline underline-offset-2">
            {comoInstalar ? 'Fechar' : 'Como instalar'}
          </button>
        </p>
        {comoInstalar && (
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            <li>Baixe a extensão e use “Extrair tudo” para criar uma pasta com o arquivo <code>manifest.json</code>.</li>
            <li>No Chrome, abra <b>chrome://extensions</b> (no Edge, <b>edge://extensions</b>) e ligue o <b>Modo do desenvolvedor</b>.</li>
            <li>Remova a versão anterior, se houver. Clique em <b>Carregar sem compactação</b> e escolha a pasta que contém <code>manifest.json</code>.</li>
            <li>Volte a esta página e recarregue. A busca começa sozinha.</li>
          </ol>
        )}
      </div>
    )
  }

  const ocupado = estado.fase === 'fila' || estado.fase === 'buscando' || estado.fase === 'gravando' || estado.fase === 'ajuda'
  const texto = textoExtensao(estado, temPropostas)
  // Extensão pronta e o app já cuidando do pedido: nada a mostrar além do aviso do app.
  if (estado.fase === 'pronta' && appAberto && !temPropostas) return null
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {ocupado && <Loader2 className="h-4 w-4 animate-spin text-emerald-500" />}
      {texto && <p role="status" className={estado.fase === 'erro' ? 'min-w-0 flex-1 text-red-600 dark:text-red-400' : 'min-w-0 flex-1 text-muted-foreground'}>{texto}</p>}
      {estado.fase === 'ajuda'
        ? <Button tamanho="sm" variante="contorno" onClick={mostrarPortal}>Mostrar aba do Compras.gov.br</Button>
        : <Button tamanho="sm" variante="contorno" disabled={ocupado || !podeBuscar} onClick={buscar}>{estado.fase === 'erro' ? 'Tentar novamente' : temPropostas ? 'Atualizar propostas' : 'Buscar propostas'}</Button>}
    </div>
  )
}
