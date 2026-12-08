import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui'
import { enviarAta, type AtaEnviada } from '@/lib/atas'
import { formatarData } from '@/lib/format'

/**
 * Envio do termo de julgamento / ata da sessão baixado no portal da compra (que pede captcha).
 * A leitura fica guardada para a compra e aparece para todos os usuários.
 */
export default function EnviarAta({ idCompra, controle, enviadas }: { idCompra: string; controle: string | null; enviadas: AtaEnviada[] }) {
  const qc = useQueryClient()
  const entrada = useRef<HTMLInputElement>(null)
  const envio = useMutation({
    mutationFn: (arquivo: File) => enviarAta(idCompra, controle, arquivo),
    onSuccess: (nova) => {
      qc.setQueryData<AtaEnviada[]>(['atas-enviadas', idCompra], (atual = []) => [nova, ...atual.filter((a) => a.hash !== nova.hash)])
      void qc.invalidateQueries({ queryKey: ['precos'] })
      void qc.invalidateQueries({ queryKey: ['atas-empresa'] })
    },
  })
  const ultima = envio.data
  const empresasLidas = (a: AtaEnviada) => new Set([...(a.resultado.itens ?? []).flatMap((i) => i.empresas.map((e) => e.cnpj)), ...(a.resultado.participantes ?? []).map((p) => p.cnpj)]).size
  return (
    <details className="mb-4 rounded-xl border bg-card px-4 py-2.5 text-sm">
      <summary className="cursor-pointer font-semibold">Importar ata ou termo de julgamento (PDF)</summary>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">As propostas identificadas no PDF aparecem nos itens e grupos da compra.</p>
        <input ref={entrada} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) envio.mutate(f) }} />
        <Button tamanho="sm" variante="contorno" disabled={envio.isPending} onClick={() => entrada.current?.click()}><Upload className="h-4 w-4" />{envio.isPending ? 'Lendo o arquivo…' : 'Enviar ata (PDF)'}</Button>
      </div>
      {envio.isError && <p className="mt-2 text-red-600 dark:text-red-400">{(envio.error as Error).message}</p>}
      {ultima && <p className="mt-2 text-emerald-600 dark:text-emerald-300">{empresasLidas(ultima)} empresas registradas em {ultima.resultado.itens?.length ?? 0} itens ou grupos.</p>}
      {enviadas.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Atas já enviadas: {enviadas.map((a, i) => <span key={a.hash}>{i > 0 && ', '}{a.arquivo} ({formatarData(a.created_at)})</span>)}. A leitura é automática: confira no arquivo original.
        </p>
      )}
    </details>
  )
}
