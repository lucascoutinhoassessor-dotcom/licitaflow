import CodigoComprasnet from '@/components/CodigoComprasnet'
import type { identificacaoRadar } from '@/lib/radar'

export default function IdentificacaoRadar({ dados }: { dados: ReturnType<typeof identificacaoRadar> }) {
  const { numero, processo, portal, pncp, comprasnet } = dados
  if (!numero && !processo && !portal && !pncp) return null
  return (
    <div className="mt-2 space-y-2">
      <dl className="flex flex-wrap gap-x-4 gap-y-1 break-words text-xs text-muted-foreground">
        {portal && <div><dt className="inline">Portal: </dt><dd className="inline font-semibold text-foreground">{portal}</dd></div>}
        {numero && <div><dt className="inline">Nº da compra: </dt><dd className="inline font-semibold tabular-nums text-foreground">{numero}</dd></div>}
        {processo && <div><dt className="inline">Processo: </dt><dd className="inline tabular-nums">{processo}</dd></div>}
        {!numero && pncp && <div className="min-w-0"><dt className="inline">Controle PNCP: </dt><dd className="inline break-all tabular-nums">{pncp}</dd></div>}
      </dl>
      {comprasnet && <CodigoComprasnet compra={comprasnet} />}
    </div>
  )
}
