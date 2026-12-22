import { useState } from 'react'
import { caminhoCampanha } from '@/lib/campanhas'

const chaves = {
  utm_source: 'Origem', utm_medium: 'Canal', utm_campaign: 'Campanha',
  utm_content: 'Criativo', utm_term: 'Termo', utm_id: 'ID da campanha',
}

export function LinkRastreavel({ slug }: { slug: string }) {
  const [valores, setValores] = useState<Partial<Record<keyof typeof chaves, string>>>({})
  const [copiado, setCopiado] = useState(false)
  const url = new URL(caminhoCampanha(slug), 'https://licitaforce.com.br')
  for (const chave of Object.keys(chaves) as (keyof typeof chaves)[]) {
    const valor = valores[chave]?.trim()
    if (valor) url.searchParams.set(chave, valor)
  }
  return <details className="rounded-lg border p-4">
    <summary className="cursor-pointer font-semibold">Gerar link rastreável</summary>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      {Object.entries(chaves).map(([chave, nome]) => <label key={chave} className="grid gap-1 text-sm">{nome}
        <input maxLength={128} className="rounded-md border border-input bg-background px-3 py-2"
          value={valores[chave as keyof typeof chaves] ?? ''} onChange={e => {
            const valor = e.target.value
            setCopiado(false)
            setValores(atual => ({ ...atual, [chave]: valor }))
          }} />
      </label>)}
    </div>
    <div className="mt-4 flex flex-wrap items-end gap-2">
      <label className="grid min-w-0 flex-1 gap-1 text-sm">Link de divulgação
        <input readOnly value={url.href} onFocus={evento => evento.currentTarget.select()} className="w-full rounded-md border border-input bg-background px-3 py-2" />
      </label>
      <button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => {
        void navigator.clipboard?.writeText(url.href).then(() => setCopiado(true)).catch(() => setCopiado(false))
      }}>Copiar</button>
      {copiado && <span role="status" className="text-sm">Copiado.</span>}
    </div>
  </details>
}
