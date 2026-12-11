import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'
import { compararVersoesExtensao, observarVersaoExtensao, PACOTE_EXTENSAO, VERSAO_EXTENSAO } from '@/lib/extensao'

const chaveAviso = `lf-avisou-extensao-${VERSAO_EXTENSAO}`

export default function AvisoAtualizacaoExtensao() {
  const [instalada, setInstalada] = useState('')
  const [dispensado, setDispensado] = useState(() => {
    try { return sessionStorage.getItem(chaveAviso) === '1' } catch { return false }
  })

  useEffect(() => observarVersaoExtensao(versao => {
    setInstalada(atual => !atual || compararVersoesExtensao(versao, atual) > 0 ? versao : atual)
  }), [])

  if (dispensado || !instalada || compararVersoesExtensao(instalada, VERSAO_EXTENSAO) >= 0) return null

  function fechar() {
    setDispensado(true)
    try { sessionStorage.setItem(chaveAviso, '1') } catch { /* armazenamento indisponível */ }
  }

  return <div role="status" className="border-b border-sky-500/30 bg-sky-500/10">
    <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-2.5 text-sm lg:px-8">
      <img src="/icons/icone-192.png" alt="" className="h-7 w-7 shrink-0 rounded-md" />
      <div className="min-w-0 flex-1 flex-wrap items-center gap-x-3 sm:flex">
        <p>Nova versão da extensão disponível</p>
        <a href={PACOTE_EXTENSAO} download className="inline-flex items-center gap-1.5 font-semibold text-primary underline underline-offset-2">
          <Download className="h-3.5 w-3.5" />Baixar versão {VERSAO_EXTENSAO}
        </a>
      </div>
      <button type="button" onClick={fechar} className="rounded-md p-2 hover:bg-muted" aria-label="Dispensar aviso de atualização da extensão">
        <X className="h-4 w-4" />
      </button>
    </div>
  </div>
}
