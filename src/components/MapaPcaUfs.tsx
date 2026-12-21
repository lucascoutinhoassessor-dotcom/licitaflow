import { useState } from 'react'
import { UFS_PCA } from '@/lib/contratacoesFuturas'
import { ESTADOS_MAPA, MAPA_ALTURA, MAPA_LARGURA } from '@/lib/mapaBrasil'
import { Button } from '@/components/ui'

interface Props {
  porUf?: { id: string; itens: number }[]
  semUf?: number
  uf: string
  consultando: boolean
  aoFiltrar: (uf: string) => void
}

const nomeUf = (uf: string) => UFS_PCA[uf as keyof typeof UFS_PCA] ?? uf
const numero = (n: number) => n.toLocaleString('pt-BR')

export default function MapaPcaUfs({ porUf, semUf = 0, uf, consultando, aoFiltrar }: Props) {
  const [hover, setHover] = useState('')
  const [foco, setFoco] = useState('')
  const destaque = hover || foco || uf
  const totais = new Map(porUf?.map(x => [x.id, x.itens]))
  const max = Math.max(1, ...totais.values())
  const rotulo = (estado: string) => {
    if (uf && uf !== estado) return 'Fora do filtro atual'
    if (consultando) return 'Consultando o recorte…'
    const total = totais.get(estado)
    return total ? `${numero(total)} ${total === 1 ? 'item verificado' : 'itens verificados'}` : 'Sem registro no recorte'
  }
  return <div className="min-w-0 space-y-2">
    <h4 className="text-sm font-semibold">Itens por estado da unidade</h4>
    <p className="text-xs text-muted-foreground">Passe o mouse, ou navegue com Tab, para ver o estado. Clique, toque ou pressione Enter para filtrar.</p>
    <svg viewBox={`0 0 ${MAPA_LARGURA} ${MAPA_ALTURA}`} className="mx-auto w-full max-w-sm" role="group" aria-label="Filtrar itens planejados por estado">
      {ESTADOS_MAPA.map(({ uf: estado, d }) => {
        const total = totais.get(estado)
        const selecionado = uf === estado
        const enfatizado = destaque === estado || selecionado
        const titulo = `${nomeUf(estado)} (${estado}): ${rotulo(estado)}`
        return <path key={estado} d={d} role="button" tabIndex={0} aria-label={titulo} aria-pressed={selecionado}
          className={`cursor-pointer transition-colors ${enfatizado ? 'stroke-foreground' : 'stroke-background'}`}
          fill={total ? `hsl(155 62% ${68 - 38 * Math.sqrt(total / max)}%)` : 'hsl(var(--muted))'}
          strokeWidth={enfatizado ? 2.5 : 1}
          onMouseEnter={() => setHover(estado)} onMouseLeave={() => setHover('')}
          onFocus={() => setFoco(estado)} onBlur={() => setFoco('')}
          onClick={() => aoFiltrar(selecionado ? '' : estado)}
          onKeyDown={e => {
            if (e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            if (!e.repeat) aoFiltrar(selecionado ? '' : estado)
          }}>
          <title>{titulo}</title>
        </path>
      })}
    </svg>
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
      <div className="min-w-0">
        {destaque ? <><p className="font-semibold">{nomeUf(destaque)} ({destaque})</p><p className="text-muted-foreground">{rotulo(destaque)}</p></> :
          <p className="text-muted-foreground">Explore um estado no mapa.</p>}
      </div>
      {uf && <Button type="button" tamanho="sm" variante="contorno" onClick={() => aoFiltrar('')}>Limpar estado</Button>}
    </div>
    {semUf > 0 && <p className="text-xs text-muted-foreground">{numero(semUf)} itens sem UF informada não entram no mapa.</p>}
    <p className="text-xs text-muted-foreground">Estados sem registro no recorte não foram contados como zero.</p>
  </div>
}
