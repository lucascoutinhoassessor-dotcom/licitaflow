import type { Processo } from '@/types/db'

type Ordenavel = Pick<Processo, 'id' | 'created_at' | 'data_abertura'>
const instante = (v: string | null) => (v ? Date.parse(v) || 0 : 0)
const desempate = (a: Ordenavel, b: Ordenavel) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

// A lista de processos é compartilhada em cache com telas que pedem outra ordem; por isso a ordem é aplicada aqui.

/** Kanban: o que entrou no funil por último aparece no topo da coluna. */
export const recentesPrimeiro = <T extends Ordenavel>(lista: readonly T[]): T[] =>
  [...lista].sort((a, b) => instante(b.created_at) - instante(a.created_at) || desempate(a, b))

/** Lista: pela data de abertura; sem data, no fim. */
export const porAbertura = <T extends Ordenavel>(lista: readonly T[]): T[] =>
  [...lista].sort((a, b) => (instante(a.data_abertura) || Infinity) === (instante(b.data_abertura) || Infinity)
    ? desempate(a, b) : (instante(a.data_abertura) || Infinity) - (instante(b.data_abertura) || Infinity))
