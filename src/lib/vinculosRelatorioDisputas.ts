const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

/** Aceita apenas o número oficial, inclusive representações com zeros à esquerda. */
export function variantesControleRelatorio(controle: string) {
  const m = /^(\d{14})-1-(\d{1,9})\/(20\d{2})$/.exec(controle)
  if (!m) return []
  const seq = String(Number(m[2]))
  if (seq === '0') return []
  return Array.from({length:10-seq.length}, (_,i) => `${m[1]}-1-${seq.padStart(seq.length+i,'0')}/${m[3]}`)
}

type Base = { id: string; org_id: string; empresa_id: string }
export type ProcessoVinculo = Base & { pncp_controle: string | null }
export type ContratoVinculo = Base & { processo_id: string | null; numero: string | null }
type Escopo = { org: string; empresa: string; controle: string }

export function processosDaVitoria(escopo: Escopo, processos: ProcessoVinculo[]) {
  const variantes = new Set(variantesControleRelatorio(escopo.controle))
  return [...new Set(processos.filter(p => p.org_id === escopo.org && p.empresa_id === escopo.empresa &&
    uuid.test(p.id) && p.pncp_controle && variantes.has(p.pncp_controle)).map(p => p.id))]
}

export function contratosDaVitoria(escopo: Escopo, processos: ProcessoVinculo[], contratos: ContratoVinculo[]) {
  const ids = new Set(processosDaVitoria(escopo, processos))
  // Um identificador oficial que colidiu com dois processos internos não permite escolha segura.
  if (ids.size !== 1) return []
  return [...new Map(contratos.filter(c => c.org_id === escopo.org && c.empresa_id === escopo.empresa &&
    uuid.test(c.id) && c.processo_id && ids.has(c.processo_id)).map(c => [c.id, { id:c.id, numero:c.numero }])).values()]
}
