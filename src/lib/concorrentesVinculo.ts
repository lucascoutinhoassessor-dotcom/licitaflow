import type { AtasCompra } from './atas'
import type { ItemCompra } from './filtrosOportunidades'

type Mapa = { grupos?: Record<string, number>; numerosPortal?: Record<string, number> }
function numeroValido(n: unknown): n is number { return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 }

/** Número PNCP e número do portal são espaços distintos. Só aceita um mapa oficial unívoco. */
export function vincularItensDoPortal(itens: ItemCompra[], mapa?: Mapa): ItemCompra[] {
  const contagem = new Map<number, number>()
  for (const n of Object.values(mapa?.numerosPortal ?? {})) {
    if (numeroValido(n)) contagem.set(n, (contagem.get(n) ?? 0) + 1)
  }
  return itens.map(item => {
    const numero = mapa?.numerosPortal?.[item.numeroItem]
    const grupo = mapa?.grupos?.[item.numeroItem]
    return {
      ...item,
      numeroPortal: numeroValido(numero) && contagem.get(numero) === 1 ? numero : undefined,
      numeroGrupo: numeroValido(grupo) && numeroValido(numero) && contagem.get(numero) === 1 ? grupo : item.numeroGrupo,
    }
  })
}

/** Limita a evidência numerada no portal ao item/grupo comprovado; mantém a ata PNCP. */
export function atasDeEscopoVinculado(atas: AtasCompra | undefined, tipo: 'item' | 'grupo', numero: number | undefined): AtasCompra | undefined {
  if (!atas) return undefined
  const confere = (sec: {tipo:'item'|'grupo';numero:number}) => numeroValido(numero) && sec.tipo === tipo && sec.numero === numero
  return {
    ...atas,
    itens: atas.itens?.filter(sec => !sec.fonte || confere(sec)),
    ocorrencias: atas.ocorrencias.filter(o => !o.numeroItemPortal || (tipo === 'item' && numeroValido(numero) && o.numeroItem === numero)),
    decisoes: atas.decisoes?.filter(confere),
  }
}
