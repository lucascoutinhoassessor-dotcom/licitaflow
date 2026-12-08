import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { Button, Card } from '@/components/ui'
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
    onSuccess: (nova) => qc.setQueryData<AtaEnviada[]>(['atas-enviadas', idCompra], (atual = []) => [nova, ...atual.filter((a) => a.hash !== nova.hash)]),
  })
  const ultima = envio.data
  const empresasLidas = (a: AtaEnviada) => new Set([...(a.resultado.itens ?? []).flatMap((i) => i.empresas.map((e) => e.cnpj)), ...(a.resultado.participantes ?? []).map((p) => p.cnpj)]).size
  return (
    <Card className="mb-4 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-semibold"><Upload className="h-4 w-4 text-sky-400" />Importar propostas de um documento</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">Envie o termo de julgamento ou a ata da sessão em PDF. As propostas identificadas aparecem nos itens e grupos da compra.</span>
        </span>
        <input ref={entrada} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) envio.mutate(f) }} />
        <Button tamanho="sm" variante="contorno" disabled={envio.isPending} onClick={() => entrada.current?.click()}><Upload className="h-4 w-4" />{envio.isPending ? 'Lendo o arquivo…' : 'Enviar ata (PDF)'}</Button>
      </div>
      {envio.isError && <p className="mt-2 text-red-600 dark:text-red-400">{(envio.error as Error).message}</p>}
      {ultima && <p className="mt-2 text-emerald-600 dark:text-emerald-300">Arquivo lido: {empresasLidas(ultima)} empresas em {ultima.resultado.itens?.length ?? 0} itens/grupos. Abra um item para ver os concorrentes.</p>}
      {enviadas.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Atas já enviadas: {enviadas.map((a, i) => <span key={a.hash}>{i > 0 && ', '}{a.arquivo} ({formatarData(a.created_at)})</span>)}. A leitura é automática: confira no arquivo original.
        </p>
      )}
    </Card>
  )
}
