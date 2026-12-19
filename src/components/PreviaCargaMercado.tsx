import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge, Button, Card } from '@/components/ui'

function BaseMercado({ nome, recorte }: { nome: string; recorte: string }) {
  const [teste, setTeste] = useState<'inicio' | 'fila' | 'carga' | 'fim'>('inicio')
  useEffect(() => {
    if (teste !== 'fila' && teste !== 'carga') return
    const timer = window.setTimeout(() => setTeste(teste === 'fila' ? 'carga' : 'fim'), 1000)
    return () => window.clearTimeout(timer)
  }, [teste])

  return <div className="min-w-0 space-y-2 rounded-lg border p-3">
    <h3 className="font-semibold">{nome}</h3>
    <p className="text-sm text-muted-foreground">{recorte}</p>
    <div className="flex flex-wrap gap-2">
      <Button tamanho="sm" type="button" disabled aria-label={`Atualizar base agora: ${nome}`}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> Atualizar base agora
      </Button>
      <Button tamanho="sm" variante="contorno" type="button" disabled={teste === 'fila' || teste === 'carga'}
        aria-label={`Simular atualização: ${nome}`} onClick={() => setTeste('fila')}>
        Simular atualização
      </Button>
    </div>
    <p role="status" className="text-xs text-muted-foreground">
      {teste === 'inicio' ? 'A atualização real está desativada.'
        : teste === 'fila' ? 'Simulação: pedido na fila.'
        : teste === 'carga' ? 'Simulação: carga em andamento.'
        : 'Simulação concluída. Nenhuma base foi alterada.'}
    </p>
  </div>
}

export default function PreviaCargaMercado() {
  return <Card className="mb-6 space-y-3 p-5">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="font-semibold">Base da Análise de mercado</h2>
      <Badge cor="amarelo">Coleta automática desativada</Badge>
    </div>
    <p className="text-sm text-muted-foreground">Base separada de Oportunidades. Horários previstos: 7h, 10h, 13h, 16h, 19h, 22h e 1h, horário de Brasília.</p>
    <p className="text-sm text-muted-foreground">Neste teste, você pode simular uma atualização. A simulação não atualiza dados nem altera o estado real da coleta.</p>
    <div className="grid gap-3 md:grid-cols-2">
      <BaseMercado nome="Compras homologadas" recorte="Recorte verificado na última publicação: 1 a 20/11/2026." />
      <BaseMercado nome="Contratações futuras" recorte="PCA 2027 na última publicação: 19 órgãos em 11 UFs e 15.514 itens. Cobertura parcial." />
    </div>
  </Card>
}
