import { useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import type { RelatorioContratual } from '@/lib/relatorioContratualPdf'

export function BaixarRelatorioContratual({ nome, gerar, desabilitado, rotulo = 'Baixar PDF' }: {
  nome: string; gerar: () => RelatorioContratual; desabilitado?: boolean; rotulo?: string
}) {
  const [baixando, setBaixando] = useState(false)
  async function baixar() {
    setBaixando(true)
    try {
      const relatorio = gerar()
      const { baixarRelatorioContratual } = await import('@/lib/relatorioContratualPdf')
      await baixarRelatorioContratual(relatorio, nome)
    } catch {
      toast.error('Não foi possível baixar o relatório PDF. Tente novamente.')
    } finally { setBaixando(false) }
  }
  return <Button variante="contorno" disabled={desabilitado} carregando={baixando} onClick={() => void baixar()}>
    <Download className="h-4 w-4" /> {rotulo}
  </Button>
}
