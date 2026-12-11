import { useState } from 'react'
import { BellRing } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import PushAgentes from '@/components/PushAgentes'
import { lerPausaAssistentes, salvarPausaAssistentes } from '@/lib/preferenciasAssistentes'

export default function PreferenciasAssistentes() {
  const [pausadas, mudarPausadas] = useState(lerPausaAssistentes)
  const [erro, mudarErro] = useState(false)
  const [avisos, mostrarAvisos] = useState(false)

  return <Card className="mt-6 space-y-4 p-5 sm:p-6">
    <h2 className="font-semibold">Preferências dos assistentes</h2>
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={!pausadas} onChange={e => {
        const proxima = !e.target.checked
        const salva = salvarPausaAssistentes(proxima)
        mudarErro(!salva)
        if (salva) mudarPausadas(proxima)
      }} />
      <span><span className="font-medium">Animar ícones da Central</span>
        <span className="mt-0.5 block text-muted-foreground">Vale neste navegador e respeita a preferência do sistema por movimento reduzido.</span>
      </span>
    </label>
    {erro && <p role="alert" className="text-sm text-muted-foreground">Não foi possível salvar a preferência neste navegador.</p>}
    <Button tamanho="sm" variante="contorno" aria-expanded={avisos} onClick={() => mostrarAvisos(!avisos)}>
      <BellRing className="h-4 w-4" aria-hidden="true" />Notificações dos assistentes
    </Button>
    {avisos && <PushAgentes />}
  </Card>
}
