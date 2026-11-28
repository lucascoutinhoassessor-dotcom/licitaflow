import { useMemo } from 'react'
import { raizesBusca, trechosDestaque } from '@/lib/destaque'

/** Texto com as palavras-chave da busca em destaque na cor do app. */
export default function TextoDestacado({ texto, busca }: { texto: string; busca?: string | null }) {
  const trechos = useMemo(() => trechosDestaque(texto ?? '', raizesBusca(busca)), [texto, busca])
  return <>{trechos.map((t, i) => t.destaque ? <mark key={i} className="bg-transparent font-semibold text-primary">{t.texto}</mark> : t.texto)}</>
}
