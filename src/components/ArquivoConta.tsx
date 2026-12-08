import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useOrg } from '@/providers/OrgProvider'
import { useAuth } from '@/providers/AuthProvider'
import { Visor } from './ArquivosEdital'
import { detectarFormato } from '@/lib/arquivosEdital'

type ArquivoAberto = { path: string; nome: string; orgId: string; userId: string }
const statusDoErro = (erro: unknown) => {
  const e = erro as { status?: number | string; statusCode?: number | string } | null
  return Number(e?.statusCode ?? e?.status)
}
function erroNaAbertura(erro: unknown) {
  switch (statusDoErro(erro)) {
    case 401: case 403: return 'Sua sessão pode ter expirado ou você não tem permissão para abrir este documento. Confira o acesso e tente novamente.'
    case 404: return 'O arquivo não foi encontrado. Ele pode ter sido removido.'
    case 413: return 'O arquivo tem mais de 50 MB e não pode ser aberto aqui.'
    default: return 'Não foi possível abrir o documento. Confira a conexão e tente novamente.'
  }
}

export default function ArquivoConta() {
  const { org } = useOrg(), { user } = useAuth()
  const orgId = org?.id, userId = user?.id
  const [arquivo, setArquivo] = useState<ArquivoAberto | null>(null)
  const acionador = useRef<HTMLElement | null>(null)
  const atual = arquivo && arquivo.orgId === orgId && arquivo.userId === userId ? arquivo : null

  useEffect(() => {
    function abrir(e: Event) {
      const detalhe = (e as CustomEvent<{ path: string; nome?: string; acionador?: HTMLElement }>).detail
      if (!orgId || !userId || typeof detalhe?.path !== 'string' || !detalhe.path.startsWith(orgId + '/')) return
      e.preventDefault()
      acionador.current = detalhe.acionador instanceof HTMLElement ? detalhe.acionador
        : document.activeElement instanceof HTMLElement ? document.activeElement : null
      setArquivo({ path: detalhe.path, nome: detalhe.nome?.trim() || 'Documento', orgId, userId })
    }
    window.addEventListener('lf-abrir-arquivo', abrir)
    return () => window.removeEventListener('lf-abrir-arquivo', abrir)
  }, [orgId, userId])

  useEffect(() => setArquivo(null), [orgId, userId])

  const q = useQuery({
    queryKey: ['arquivo-conta', orgId, userId, atual?.path],
    enabled: !!atual,
    gcTime: 0,
    retry: (falhas, erro) => falhas < 1 && ![401, 403, 404, 413].includes(statusDoErro(erro)),
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('arquivos').download(atual!.path)
      if (error) throw error
      if (data.size > 50 * 1024 * 1024) throw Object.assign(new Error('Arquivo acima de 50 MB.'), { status: 413 })
      return new Uint8Array(await data.arrayBuffer())
    },
  })

  return <Dialog.Root open={!!atual} onOpenChange={v => { if (!v) setArquivo(null) }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
      <Dialog.Content aria-describedby={undefined}
        onCloseAutoFocus={e => {
          const alvo = acionador.current
          acionador.current = null
          if (alvo?.isConnected) { e.preventDefault(); alvo.focus({ preventScroll: true }) }
        }}
        className="fixed inset-0 z-50 flex min-h-0 min-w-0 flex-col overflow-hidden bg-card md:inset-4 md:rounded-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <header className="flex shrink-0 items-center gap-2 border-b p-3">
          <Dialog.Title className="min-w-0 flex-1 truncate font-semibold" title={atual?.nome}>{atual?.nome}</Dialog.Title>
          <Dialog.Close aria-label="Fechar documento" className="p-2"><X /></Dialog.Close>
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {q.isLoading ? <p role="status" className="p-4">Abrindo documento…</p>
            : q.isError ? <div className="space-y-2 p-4"><p role="alert">{erroNaAbertura(q.error)}</p><button type="button" className="underline" onClick={() => void q.refetch()}>Tentar novamente</button></div>
            : q.data && atual ? <Visor key={atual.path} bytes={q.data} nome={atual.nome} formato={detectarFormato(q.data, atual.nome)} emModal fonte={`storage:${atual.path}`} /> : null}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
